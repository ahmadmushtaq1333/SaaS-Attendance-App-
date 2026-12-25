import secrets
from rest_framework import serializers
from django.contrib.auth import get_user_model
from shared.admin_scoping import assert_same_admin_scope, is_global_admin
from .registration_number import derive_registration_number

User = get_user_model()

class UserAdminSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, required=False)
    institution_name = serializers.SerializerMethodField()
    department_name = serializers.SerializerMethodField()
    semester_number = serializers.SerializerMethodField()
    section_name = serializers.CharField(source="section.name", read_only=True)
    
    # Computed ID fields for clean frontend cascade population
    computed_institution = serializers.SerializerMethodField()
    computed_department = serializers.SerializerMethodField()
    computed_semester = serializers.SerializerMethodField()
    assigned_courses = serializers.SerializerMethodField()
    enrolled_courses_count = serializers.SerializerMethodField()
    has_bound_device = serializers.SerializerMethodField()
    has_passkey = serializers.SerializerMethodField()
    bound_since = serializers.SerializerMethodField()
    device_last_seen = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = (
            "id", "email", "full_name", "role", "institution", "institution_name",
            "department", "department_name", "semester_number",
            "section", "section_name", "is_active", "is_graduated", "date_joined", "password",
            "registration_number", "is_email_verified",
            "has_bound_device", "has_passkey", "bound_since", "device_last_seen", "assigned_courses", "enrolled_courses_count",
            "computed_institution", "computed_department", "computed_semester"
        )
        read_only_fields = ("id", "date_joined", "is_graduated", "has_bound_device", "has_passkey", "bound_since", "device_last_seen", "assigned_courses", "enrolled_courses_count")

    def get_computed_institution(self, obj):
        inst = obj.get_institution
        return inst.id if inst else None

    def get_computed_department(self, obj):
        dept = obj.get_department
        return dept.id if dept else None

    def get_computed_semester(self, obj):
        sem = obj.get_semester
        return sem.id if sem else None

    def get_institution_name(self, obj):
        inst = obj.get_institution
        return inst.name if inst else None

    def get_department_name(self, obj):
        dept = obj.get_department
        return dept.name if dept else None

    def get_semester_number(self, obj):
        sem = obj.get_semester
        return sem.number if sem else None

    def get_assigned_courses(self, obj):
        if obj.role == "teacher":
            return [
                {
                    "id": c.id,
                    "name": c.name,
                    "department_name": c.department.name if c.department else None,
                    "section_name": c.section.name if c.section else None,
                }
                for c in obj.courses_taught.all()
            ]
        return []

    def get_enrolled_courses_count(self, obj):
        if obj.role == "student":
            annotated = getattr(obj, "_active_enrollments_count", None)
            if annotated is not None:
                return annotated
            if hasattr(obj, '_prefetched_objects_cache') and 'enrollments' in obj._prefetched_objects_cache:
                return sum(1 for e in obj.enrollments.all() if getattr(e, "is_active", True))
            return obj.enrollments.filter(is_active=True).count()
        return 0

    def get_has_bound_device(self, obj):
        try:
            return obj.device_binding is not None
        except Exception:
            return False

    def get_has_passkey(self, obj):
        annotated = getattr(obj, "_has_passkey", None)
        if annotated is not None:
            return bool(annotated)
        if hasattr(obj, '_prefetched_objects_cache') and 'webauthn_credentials' in obj._prefetched_objects_cache:
            return len(obj.webauthn_credentials.all()) > 0
        return obj.webauthn_credentials.exists()

    def get_bound_since(self, obj):
        try:
            return obj.device_binding.created_at
        except Exception:
            return None

    def get_device_last_seen(self, obj):
        try:
            return obj.device_binding.last_seen
        except Exception:
            return None

    def validate(self, attrs):
        request = self.context.get("request")
        actor = getattr(request, "user", None)
        role = attrs.get("role", getattr(self.instance, 'role', 'student'))
        institution = attrs.get("institution", getattr(self.instance, 'institution', None))
        department = attrs.get("department", getattr(self.instance, 'department', None))
        section = attrs.get("section", getattr(self.instance, 'section', None))

        # Prevent privilege escalation: only global admins can create or promote admin accounts
        if actor and actor.is_authenticated and not is_global_admin(actor):
            if role == "admin" and (self.instance is None or attrs.get("role") == "admin"):
                raise serializers.ValidationError(
                    {"role": "Only global administrators can create or assign admin accounts."}
                )

        if role == "student" and section:
            institution = section.get_institution()
            department = section.get_department()
            attrs["institution"] = None
            attrs["department"] = None
        elif department and not institution:
            institution = department.institution

        # Enforce multi-tenant isolation on write operations
        if actor and actor.is_authenticated and not getattr(actor, "is_superuser", False):
            target_inst_id = institution.id if institution else None
            target_dept_id = department.id if department else None
            if getattr(actor, "institution_id", None) is not None and target_inst_id is not None:
                assert_same_admin_scope(
                    actor,
                    institution_id=target_inst_id,
                    department_id=target_dept_id if getattr(actor, "department_id", None) is not None else None,
                )
            elif getattr(actor, "institution_id", None) is not None and (section or department or institution):
                assert_same_admin_scope(actor, institution_id=target_inst_id, department_id=target_dept_id)
            elif getattr(actor, "institution_id", None) is not None and self.instance is None:
                # Scoped admin creating a user without specifying an institution -> bind automatically
                attrs["institution"] = actor.institution
                institution = actor.institution
                if getattr(actor, "department_id", None) is not None and role == "teacher":
                    attrs["department"] = actor.department
                    department = actor.department

        # Only validate email domain if the email field is actually being changed
        # (skip during updates where email is unchanged to avoid false rejections)
        incoming_email = attrs.get("email")
        email_is_changing = (
            "email" in attrs
            and (
                self.instance is None
                or (incoming_email or "").strip().lower() != (self.instance.email or "").strip().lower()
            )
        )
        email = incoming_email if email_is_changing else None

        if role == "student" and email_is_changing and email:
            if not institution:
                raise serializers.ValidationError({"email": "Students must be assigned to a section or institution to validate domain."})

            domain_suffix = institution.domain
            if not domain_suffix:
                domain_suffix = f"{institution.slug}.edu"

            domain_suffix = domain_suffix.strip().lower()
            email_val = email.strip().lower()

            if not email_val.endswith(f"@{domain_suffix}") and not email_val.endswith(f".{domain_suffix}"):
                raise serializers.ValidationError({
                    "email": f"Personal emails are not permitted. Students must use their institutional email address ending with '@{domain_suffix}'."
                })

        # Validate registration number for students (auto-deriving if not explicitly provided)
        if role == "student":
            effective_reg = attrs.get("registration_number")
            if not effective_reg and not self.instance:
                email = attrs.get("email")
                if email:
                    effective_reg = derive_registration_number(email)
                    if effective_reg:
                        attrs["registration_number"] = effective_reg

            if effective_reg:
                conflict_qs = User.objects.filter(registration_number__iexact=effective_reg)
                if self.instance:
                    conflict_qs = conflict_qs.exclude(pk=self.instance.pk)
                if conflict_qs.exists():
                    raise serializers.ValidationError({
                        "registration_number": f"Registration number '{effective_reg}' is already in use by another student."
                    })

        return attrs

    def create(self, validated_data):
        password = validated_data.pop("password", None)
        if "is_email_verified" not in validated_data:
            validated_data["is_email_verified"] = True

        # Auto-derive registration_number from email for students if not provided
        role = validated_data.get("role", "student")
        if role == "student" and not validated_data.get("registration_number"):
            validated_data["registration_number"] = derive_registration_number(
                validated_data.get("email", "")
            )

        user = User.objects.create(**validated_data)
        if password:
            user.set_password(password)
        else:
            user.set_password(secrets.token_urlsafe(12))
        user.save()
        return user

    def update(self, instance, validated_data):
        password = validated_data.pop("password", None)

        # Re-derive registration_number when email changes, IF:
        #   - This is a student account
        #   - No explicit registration_number was provided in the request
        #   - The current reg number still matches the old auto-derived value
        #     (i.e. the admin never manually overrode it)
        new_email = validated_data.get("email")
        if (
            new_email
            and instance.role == "student"
            and "registration_number" not in validated_data
            and instance.registration_number == derive_registration_number(instance.email)
        ):
            validated_data["registration_number"] = derive_registration_number(new_email)

        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        if password:
            instance.set_password(password)
        instance.save()
        return instance
