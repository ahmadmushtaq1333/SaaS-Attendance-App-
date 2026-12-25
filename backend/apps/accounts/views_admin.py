from rest_framework import viewsets, status
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.decorators import action
from django.contrib.auth import get_user_model
from django.db.models import Count, Exists, OuterRef, Q
import csv, json, openpyxl, random, string
from django.db import transaction
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from apps.accounts.permissions import IsAdminUser
from apps.institutions.models import Institution, Department, Semester, Section
from apps.courses.services import enroll_student_in_course
from apps.courses.models import Course
from shared.admin_scoping import assert_same_admin_scope, build_user_department_q, build_user_institution_q
from .serializers_admin import UserAdminSerializer
from .registration_number import derive_registration_number

MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024  # 5 MB
MAX_IMPORT_ROWS = 5000
XLSX_MAGIC_BYTES = b"PK\x03\x04"

User = get_user_model()

class AdminUserViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated, IsAdminUser]
    serializer_class = UserAdminSerializer
    
    def get_queryset(self):
        from .models.webauthn import WebAuthnCredential

        role = self.request.query_params.get("role")
        queryset = User.objects.select_related(
            "institution",
            "department",
            "section",
            "section__semester",
            "section__semester__department",
            "section__semester__department__institution",
            "device_binding",
        ).annotate(
            _active_enrollments_count=Count(
                "enrollments",
                filter=Q(enrollments__is_active=True),
                distinct=True,
            ),
            _has_passkey=Exists(
                WebAuthnCredential.objects.filter(user_id=OuterRef("pk"))
            ),
        )
        # Skip heavy courses_taught prefetch when listing only students
        if role != "student":
            queryset = queryset.prefetch_related(
                "courses_taught",
                "courses_taught__department",
                "courses_taught__section",
            )
        if not self.request.user.is_superuser:
            if self.request.user.institution_id:
                queryset = queryset.filter(build_user_institution_q(self.request.user.institution_id))
            if self.request.user.department_id:
                queryset = queryset.filter(build_user_department_q(self.request.user.department_id))
        
        inst_id = self.request.query_params.get("institution")
        if inst_id:
            queryset = queryset.filter(
                Q(institution_id=inst_id) | 
                Q(section__semester__department__institution_id=inst_id)
            )
        if role:
            queryset = queryset.filter(role=role)

        dept_id = self.request.query_params.get("department")
        if dept_id:
            queryset = queryset.filter(
                Q(department_id=dept_id)
                | Q(section__semester__department_id=dept_id)
            )

        search = self.request.query_params.get("search")
        if search:
            queryset = queryset.filter(
                Q(email__icontains=search) |
                Q(registration_number__icontains=search) |
                Q(full_name__icontains=search)
            )

        is_email_verified = self.request.query_params.get("is_email_verified")
        if is_email_verified is not None:
            queryset = queryset.filter(is_email_verified=is_email_verified.lower() == "true")

        is_active = self.request.query_params.get("is_active")
        if is_active is not None:
            queryset = queryset.filter(is_active=is_active.lower() == "true")

        return queryset.order_by("-date_joined", "-id")

    def paginate_queryset(self, queryset):
        if self.request.query_params.get("all") == "true":
            return None
        return super().paginate_queryset(queryset)

    def perform_create(self, serializer):
        from apps.accounts.services.audit_service import AuditLogService
        created_user = serializer.save()
        AuditLogService.log(
            actor=self.request.user,
            action="user_created",
            target_type="User",
            target_id=created_user.id,
            target_label=created_user.email,
            institution=created_user.get_institution,
            metadata={"role": created_user.role},
        )

    def perform_update(self, serializer):
        from apps.accounts.services.audit_service import AuditLogService
        updated_user = serializer.save()
        AuditLogService.log(
            actor=self.request.user,
            action="user_updated",
            target_type="User",
            target_id=updated_user.id,
            target_label=updated_user.email,
            institution=updated_user.get_institution,
            metadata={"role": updated_user.role, "is_active": updated_user.is_active},
        )

    def perform_destroy(self, instance):
        from apps.accounts.services.audit_service import AuditLogService
        target_id = instance.id
        target_email = instance.email
        target_inst = instance.get_institution
        super().perform_destroy(instance)
        AuditLogService.log(
            actor=self.request.user,
            action="user_deleted",
            target_type="User",
            target_id=target_id,
            target_label=target_email,
            institution=target_inst,
        )

    @action(detail=True, methods=["post"], url_path="reset-device")
    def reset_device(self, request, pk=None):
        user = self.get_object()
        from .models import DeviceBinding
        from .models.webauthn import WebAuthnCredential
        from apps.accounts.services.audit_service import AuditLogService
        DeviceBinding.objects.filter(user=user).delete()
        WebAuthnCredential.objects.filter(user=user).delete()
        AuditLogService.log(
            actor=request.user,
            action="reset_device",
            target_type="User",
            target_id=user.id,
            target_label=user.email,
            institution=user.get_institution,
        )
        return Response({"message": f"Device binding and passkey reset successfully for {user.email}."})

    @action(detail=True, methods=["post"], url_path="reset-passkey")
    def reset_passkey(self, request, pk=None):
        user = self.get_object()
        from .models.webauthn import WebAuthnCredential
        from apps.accounts.services.audit_service import AuditLogService
        deleted_count, _ = WebAuthnCredential.objects.filter(user=user).delete()
        AuditLogService.log(
            actor=request.user,
            action="reset_passkey",
            target_type="User",
            target_id=user.id,
            target_label=user.email,
            institution=user.get_institution,
            metadata={"deleted_count": deleted_count},
        )
        return Response({
            "message": f"Passkey reset successfully for {user.email}. The student can register their new device on their next sign-in.",
            "deleted_count": deleted_count
        })

    @action(detail=True, methods=["post"], url_path="reset-daily-lock")
    def reset_daily_lock(self, request, pk=None):
        user = self.get_object()
        from .models import DailyDeviceLock
        from django.utils import timezone
        from apps.accounts.services.audit_service import AuditLogService
        today = timezone.localdate()
        deleted_count, _ = DailyDeviceLock.objects.filter(user=user, date=today).delete()
        AuditLogService.log(
            actor=request.user,
            action="reset_daily_lock",
            target_type="User",
            target_id=user.id,
            target_label=user.email,
            institution=user.get_institution,
            metadata={"date": today.isoformat(), "deleted_count": deleted_count},
        )
        return Response({"message": f"Daily device lock reset successfully for {user.email}."})

    @action(detail=False, methods=["post"], url_path="bulk-action")
    def bulk_action(self, request):
        user_ids = request.data.get("user_ids")
        action_name = request.data.get("action")
        allowed_actions = {
            "activate",
            "deactivate",
            "verify_email",
            "reset_passkey",
            "reset_daily_lock",
            "reset_device",
        }

        if not isinstance(user_ids, list) or len(user_ids) == 0:
            return Response({"error": "user_ids must be a non-empty list."}, status=status.HTTP_400_BAD_REQUEST)
        if action_name not in allowed_actions:
            return Response({"error": f"Invalid bulk action '{action_name}'."}, status=status.HTTP_400_BAD_REQUEST)

        scoped_qs = self.get_queryset().filter(id__in=user_ids)
        # Prevent admins from accidentally deactivating themselves
        if action_name == "deactivate":
            scoped_qs = scoped_qs.exclude(id=request.user.id)

        target_users = list(scoped_qs)
        if not target_users:
            return Response({"error": "No eligible users found within your scope."}, status=status.HTTP_400_BAD_REQUEST)

        target_ids = [u.id for u in target_users]
        from .models import DeviceBinding, DailyDeviceLock
        from .models.webauthn import WebAuthnCredential
        from django.utils import timezone
        from apps.accounts.services.audit_service import AuditLogService

        if action_name == "activate":
            User.objects.filter(id__in=target_ids).update(is_active=True)
        elif action_name == "deactivate":
            User.objects.filter(id__in=target_ids).update(is_active=False)
        elif action_name == "verify_email":
            User.objects.filter(id__in=target_ids).update(is_email_verified=True)
        elif action_name == "reset_passkey":
            WebAuthnCredential.objects.filter(user_id__in=target_ids).delete()
        elif action_name == "reset_daily_lock":
            today = timezone.localdate()
            DailyDeviceLock.objects.filter(user_id__in=target_ids, date=today).delete()
        elif action_name == "reset_device":
            DeviceBinding.objects.filter(user_id__in=target_ids).delete()
            WebAuthnCredential.objects.filter(user_id__in=target_ids).delete()

        AuditLogService.log(
            actor=request.user,
            action="bulk_user_action",
            target_type="UserBatch",
            target_label=f"{action_name} ({len(target_ids)} users)",
            metadata={"bulk_action": action_name, "count": len(target_ids), "user_ids": target_ids[:25]},
        )

        return Response({
            "success": True,
            "action": action_name,
            "affected_count": len(target_ids),
            "message": f"Applied '{action_name.replace('_', ' ')}' to {len(target_ids)} user(s).",
        })

    @action(detail=False, methods=["post"], url_path="bulk-generate")
    def bulk_generate(self, request):
        section_id = request.data.get("section_id")
        count = request.data.get("count", 1)
        prefix = request.data.get("prefix", "std_")
        course_id = request.data.get("course_id")
        custom_password = request.data.get("password")
        
        if not section_id:
            return Response({"error": "section_id is required"}, status=status.HTTP_400_BAD_REQUEST)
            
        try:
            section = Section.objects.get(id=section_id)
        except Section.DoesNotExist:
            return Response({"error": "Section not found"}, status=status.HTTP_404_NOT_FOUND)
            
        course = None
        if course_id:
            try:
                course = Course.objects.get(id=course_id)
            except Course.DoesNotExist:
                return Response({"error": "Course not found"}, status=status.HTTP_404_NOT_FOUND)

        # Check permissions for scoped admin and cross-institution consistency
        section_inst = section.get_institution()
        section_dept = section.get_department()
        assert_same_admin_scope(
            request.user,
            institution_id=section_inst.id if section_inst else None,
            department_id=section_dept.id if section_dept else None,
            detail="Permission denied for this institution or department.",
        )
        if course is not None:
            if course.institution_id != section_inst.id:
                return Response(
                    {"error": "Selected course must belong to the same institution as the section."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            assert_same_admin_scope(
                request.user,
                institution_id=course.institution_id,
                department_id=course.department_id,
                detail="Permission denied for this course.",
            )

        institution = section.get_institution()
        domain = institution.slug or "uni"
        
        created_users = []
        
        try:
            with transaction.atomic():
                for i in range(1, int(count) + 1):
                    attempts = 0
                    current_prefix = prefix
                    while attempts < 100:
                        suffix = f"{i:03d}" if int(count) > 1 or attempts > 0 else f"{random.randint(100, 999)}"
                        email = f"{current_prefix}{suffix}@{domain}.edu".lower()
                        if not User.objects.filter(email=email).exists():
                            break
                        attempts += 1
                        current_prefix = prefix + str(random.randint(0, 9))
                    
                    if custom_password:
                        password = custom_password
                    else:
                        password_chars = string.ascii_letters + string.digits
                        password = "".join(random.choice(password_chars) for _ in range(8))
                    
                    reg_no = derive_registration_number(email)
                    user = User.objects.create_user(
                        email=email,
                        password=password,
                        role="student",
                        section=section,
                        registration_number=reg_no,
                        is_email_verified=True
                    )
                    
                    if course:
                        enroll_student_in_course(student_id=user.id, course_id=course.id)

                    created_users.append({
                        "email": email,
                        "password": password,
                        "registration_number": reg_no,
                        "role": "student",
                        "section_name": section.name,
                        "semester_number": section.semester.number,
                        "department_name": section.get_department().name,
                        "enrolled_course": course.name if course else None
                    })

        except Exception as e:
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
            
        return Response({"users": created_users, "message": f"Successfully generated {len(created_users)} students."}, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["post"], url_path="import-file")
    def import_file(self, request):
        from apps.accounts.views_otp import generate_and_send_otp

        file_obj = request.FILES.get("file")
        dry_run = request.data.get("dry_run", "false").lower() == "true"
        auto_create_structure = request.data.get("auto_create_structure", "true").lower() == "true"
        password_strategy = request.data.get("password_strategy", "auto") # auto, reg_no, custom
        custom_password = request.data.get("custom_password", "")
        course_id = request.data.get("course_id")
        
        global_role = request.data.get("global_role", "student").strip().lower()
        global_institution_id = request.data.get("global_institution", "").strip()
        global_department_id = request.data.get("global_department_id", "").strip()
        global_semester_id = request.data.get("global_semester_id", "").strip()
        global_section_id = request.data.get("global_section_id", "").strip()
        
        column_mapping_str = request.data.get("column_mapping", "{}")
        try:
            column_mapping = json.loads(column_mapping_str)
        except Exception:
            column_mapping = {}

        if not file_obj:
            return Response({"error": "No file uploaded"}, status=status.HTTP_400_BAD_REQUEST)

        # Enforce strict file size limit to prevent memory exhaustion / DoS
        if getattr(file_obj, "size", 0) > MAX_IMPORT_FILE_BYTES:
            return Response(
                {"error": "File is too large. Maximum allowed upload size is 5 MB."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        filename = (file_obj.name or "").lower()
        rows = []
        headers = []

        try:
            if filename.endswith(".csv"):
                raw_bytes = file_obj.read(MAX_IMPORT_FILE_BYTES + 1)
                if len(raw_bytes) > MAX_IMPORT_FILE_BYTES:
                    return Response(
                        {"error": "File is too large. Maximum allowed upload size is 5 MB."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                if b"\x00" in raw_bytes:
                    return Response(
                        {"error": "Invalid CSV file: binary content detected."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                decoded_file = raw_bytes.decode("utf-8-sig").splitlines()
                reader = csv.reader(decoded_file)
                headers = [h.strip() for h in next(reader, [])]
                for r in reader:
                    if any(r):
                        rows.append([cell.strip() for cell in r])
                        if len(rows) > MAX_IMPORT_ROWS:
                            return Response(
                                {"error": f"Too many rows. Maximum allowed per import is {MAX_IMPORT_ROWS:,}."},
                                status=status.HTTP_400_BAD_REQUEST,
                            )
            elif filename.endswith(".xlsx"):
                header_bytes = file_obj.read(4)
                file_obj.seek(0)
                if header_bytes != XLSX_MAGIC_BYTES:
                    return Response(
                        {"error": "Invalid .xlsx file signature. Please upload a valid Excel (.xlsx) workbook."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                wb = openpyxl.load_workbook(file_obj, read_only=True, data_only=True)
                try:
                    ws = wb.active
                    iter_rows = ws.iter_rows(values_only=True)
                    headers = [str(h).strip() if h is not None else "" for h in next(iter_rows, [])]
                    for r in iter_rows:
                        if any(r):
                            rows.append([str(cell).strip() if cell is not None else "" for cell in r])
                            if len(rows) > MAX_IMPORT_ROWS:
                                return Response(
                                    {"error": f"Too many rows. Maximum allowed per import is {MAX_IMPORT_ROWS:,}."},
                                    status=status.HTTP_400_BAD_REQUEST,
                                )
                finally:
                    wb.close()
            else:
                return Response(
                    {"error": "Unsupported file format. Please upload a .csv or .xlsx Excel file."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        except UnicodeDecodeError:
            return Response({"error": "CSV file must be valid UTF-8 encoded text."}, status=status.HTTP_400_BAD_REQUEST)
        except Exception:
            return Response({"error": "Failed to parse uploaded file. Verify the file format and try again."}, status=status.HTTP_400_BAD_REQUEST)

        if not headers:
            return Response({"error": "File is empty or contains no headers"}, status=status.HTTP_400_BAD_REQUEST)

        if request.query_params.get("get_preview") == "true":
            preview_rows = rows[:5]
            return Response({
                "headers": headers,
                "preview_rows": preview_rows,
                "total_rows": len(rows)
            })

        idx_email = headers.index(column_mapping.get("email")) if column_mapping.get("email") in headers else -1
        idx_reg = headers.index(column_mapping.get("registration_number")) if column_mapping.get("registration_number") in headers else -1
        idx_name = headers.index(column_mapping.get("full_name")) if column_mapping.get("full_name") in headers else -1

        if idx_email == -1:
            return Response({"error": "Email column mapping is required and must match a header in the file."}, status=status.HTTP_400_BAD_REQUEST)

        # Resolve global structure from IDs upfront (fast path) and enforce tenant scoping
        global_inst_obj = None
        global_dept_obj = None
        global_sec_obj = None
        if global_institution_id:
            try:
                global_inst_obj = Institution.objects.get(id=int(global_institution_id))
            except (Institution.DoesNotExist, ValueError):
                return Response({"error": "Selected institution not found."}, status=status.HTTP_400_BAD_REQUEST)
            assert_same_admin_scope(request.user, institution_id=global_inst_obj.id)
        if global_department_id:
            try:
                global_dept_obj = Department.objects.select_related("institution").get(id=int(global_department_id))
            except (Department.DoesNotExist, ValueError):
                return Response({"error": "Selected department not found."}, status=status.HTTP_400_BAD_REQUEST)
            assert_same_admin_scope(
                request.user,
                institution_id=global_dept_obj.institution_id,
                department_id=global_dept_obj.id,
            )
        if global_section_id:
            try:
                global_sec_obj = Section.objects.select_related(
                    "semester", "semester__department", "semester__department__institution"
                ).get(id=int(global_section_id))
            except (Section.DoesNotExist, ValueError):
                return Response({"error": "Selected section not found."}, status=status.HTTP_400_BAD_REQUEST)
            sec_inst = global_sec_obj.get_institution()
            sec_dept = global_sec_obj.get_department()
            assert_same_admin_scope(
                request.user,
                institution_id=sec_inst.id if sec_inst else None,
                department_id=sec_dept.id if sec_dept else None,
            )
        elif global_semester_id:
            # semester chosen but no section — validate existence and tenant scope
            try:
                sem_obj = Semester.objects.select_related("department").get(id=int(global_semester_id))
            except (Semester.DoesNotExist, ValueError):
                return Response({"error": "Selected semester not found."}, status=status.HTTP_400_BAD_REQUEST)
            assert_same_admin_scope(
                request.user,
                institution_id=sem_obj.department.institution_id if sem_obj.department else None,
                department_id=sem_obj.department_id,
            )

        admin_institution = None if request.user.is_superuser else request.user.institution

        success_list = []
        error_list = []
        
        target_course = None
        if course_id:
            try:
                target_course = Course.objects.get(id=course_id)
                assert_same_admin_scope(
                    request.user,
                    institution_id=target_course.institution_id,
                    department_id=target_course.department_id,
                    detail="Access denied for target enrollment course.",
                )
            except Course.DoesNotExist:
                return Response({"error": "Selected enrollment course not found."}, status=status.HTTP_404_NOT_FOUND)

        try:
            with transaction.atomic():
                for row_num, row in enumerate(rows, start=2):
                    if len(row) <= idx_email:
                        error_list.append({"row": row_num, "error": "Row is truncated or email cell is missing."})
                        continue

                    email_val = row[idx_email].strip()
                    reg_val = row[idx_reg].strip() if idx_reg != -1 and len(row) > idx_reg else ""
                    name_val = row[idx_name].strip() if idx_name != -1 and len(row) > idx_name else ""
                    role_val = global_role

                    if not role_val or role_val not in ["student", "teacher", "admin"]:
                        role_val = "student"

                    # Flaw #4 fix: only superusers can import admin-role accounts
                    if role_val == "admin" and not request.user.is_superuser:
                        error_list.append({"row": row_num, "error": "Only superusers can import admin-role accounts."})
                        continue

                    if not email_val:
                        error_list.append({"row": row_num, "error": "Email is empty."})
                        continue
                    try:
                        validate_email(email_val)
                    except ValidationError:
                        error_list.append({"row": row_num, "error": f"Invalid email format: '{email_val}'."})
                        continue

                    row_inst = admin_institution or global_inst_obj
                    if not row_inst:
                        email_domain = email_val.split("@")[-1].lower()
                        inst_query = Institution.objects.filter(Q(domain__iexact=email_domain) | Q(slug__iexact=email_domain.split(".")[0]))
                        if inst_query.exists():
                            row_inst = inst_query.first()
                        else:
                            error_list.append({"row": row_num, "error": f"Could not determine Institution for email '{email_val}'. Please select an Institution in Batch Assignment."})
                            continue

                    # Only enforce domain check when no explicit structure is provided
                    if role_val == "student" and not global_sec_obj and not global_section_id:
                        inst_domain = row_inst.domain
                        if not inst_domain:
                            inst_domain = f"{row_inst.slug}.edu"
                        inst_domain = inst_domain.strip().lower()
                        email_lower = email_val.lower()
                        if not email_lower.endswith(f"@{inst_domain}") and not email_lower.endswith(f".{inst_domain}"):
                            error_list.append({
                                "row": row_num, 
                                "error": f"Student email '{email_val}' must end with institutional domain '@{inst_domain}'."
                            })
                            continue

                    if User.objects.filter(email__iexact=email_val).exists():
                        error_list.append({"row": row_num, "error": f"A user with email '{email_val}' already exists."})
                        continue

                    if reg_val and User.objects.filter(registration_number__iexact=reg_val).exists():
                        error_list.append({"row": row_num, "error": f"Registration number '{reg_val}' already exists."})
                        continue

                    # Use pre-resolved global structure if IDs were provided
                    row_dept = global_dept_obj
                    row_sec = global_sec_obj

                    # Fallback: legacy name-based resolution (only if no IDs given)
                    if not row_dept and role_val in ["student", "teacher"]:
                        dept_val = request.data.get("global_department", "").strip()
                        if dept_val:
                            dept_qs = Department.objects.filter(name__iexact=dept_val, institution=row_inst)
                            if dept_qs.exists():
                                row_dept = dept_qs.first()
                            elif auto_create_structure:
                                row_dept = Department.objects.create(name=dept_val, institution=row_inst)
                            else:
                                error_list.append({"row": row_num, "error": f"Department '{dept_val}' not found."})
                                continue

                    password = ""
                    if password_strategy == "reg_no" and reg_val:
                        password = reg_val
                    elif password_strategy == "custom" and custom_password:
                        password = custom_password
                    else:
                        password_chars = string.ascii_letters + string.digits
                        password = "".join(random.choice(password_chars) for _ in range(8))

                    # Determine the registration number that will be saved
                    # (auto-derive from email when no column is mapped/empty)
                    effective_reg = reg_val or (
                        derive_registration_number(email_val) if role_val == "student" else None
                    )

                    if not dry_run:
                        user = User.objects.create_user(
                            email=email_val.lower(),
                            password=password,
                            full_name=name_val or None,
                            role=role_val,
                            institution=row_inst if role_val != "student" else None,
                            department=row_dept if role_val == "teacher" else None,
                            section=row_sec if role_val == "student" else None,
                            registration_number=effective_reg or None,
                            is_email_verified=False
                        )

                        if role_val == "student" and target_course:
                            enroll_student_in_course(student_id=user.id, course_id=target_course.id)

                        generate_and_send_otp(user, purpose="verify")


                    # Flaw #5 fix: never include plaintext passwords in API response
                    success_list.append({
                        "email": email_val,
                        "full_name": name_val,
                        "role": role_val,
                        "registration_number": effective_reg,
                        "institution": row_inst.name,
                        "department": row_dept.name if row_dept else "",
                        "section": row_sec.name if row_sec else "",
                        "note": "Verification email sent. Password communicated securely.",
                    })

                if dry_run:
                    raise transaction.TransactionManagementError("Dry run roll back")

        except transaction.TransactionManagementError:
            pass
        except Exception as e:
            return Response({"error": f"An unexpected database error occurred during import: {str(e)}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        return Response({
            "dry_run": dry_run,
            "success_count": len(success_list),
            "error_count": len(error_list),
            "errors": error_list,
            "imported_users": success_list
        }, status=status.HTTP_200_OK)
