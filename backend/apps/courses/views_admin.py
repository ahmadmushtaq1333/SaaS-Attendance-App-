from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from apps.accounts.permissions import IsAdminUser
from apps.courses.models import Course, Enrollment
from django.db.models import Count, Prefetch, Q
from django.contrib.auth import get_user_model
from .serializers_admin import (
    CourseAdminListSerializer,
    CourseAdminReadSerializer,
    CourseAdminWriteSerializer,
    EnrollmentAdminSerializer,
)
from shared.admin_scoping import assert_same_admin_scope, build_user_institution_q, scope_for_admin

User = get_user_model()

class AdminCourseViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated, IsAdminUser]
    serializer_class = CourseAdminReadSerializer

    def get_serializer_class(self):
        if self.action in ["create", "update", "partial_update"]:
            return CourseAdminWriteSerializer
        if self.action == "list" and self.request.query_params.get("compact") == "true":
            return CourseAdminListSerializer
        return CourseAdminReadSerializer

    def get_queryset(self):
        is_compact = self.action == "list" and self.request.query_params.get("compact") == "true"
        queryset = Course.objects.select_related(
            "institution", "department", "section", "section__semester"
        )
        if is_compact:
            queryset = queryset.prefetch_related("course_instructors__instructor")
        else:
            queryset = queryset.prefetch_related(
                "course_instructors__instructor",
                Prefetch(
                    "enrollments",
                    queryset=Enrollment.objects.filter(is_active=True).select_related("student"),
                ),
            )
        queryset = queryset.annotate(
            enrollment_count=Count("enrollments", filter=Q(enrollments__is_active=True), distinct=True)
        ).order_by("name")
        queryset = scope_for_admin(self.request.user, queryset)

        inst_id = self.request.query_params.get("institution")
        if inst_id:
            queryset = queryset.filter(institution_id=inst_id)
        dept_id = self.request.query_params.get("department")
        if dept_id:
            queryset = queryset.filter(department_id=dept_id)
        search = self.request.query_params.get("search")
        if search:
            queryset = queryset.filter(
                Q(name__icontains=search)
                | Q(department__name__icontains=search)
                | Q(course_instructors__instructor__email__icontains=search)
                | Q(course_instructors__instructor__full_name__icontains=search)
            ).distinct()
        return queryset

    def perform_create(self, serializer):
        from apps.accounts.services.audit_service import AuditLogService
        course = serializer.save()
        AuditLogService.log(
            actor=self.request.user,
            action="course_created",
            target_type="Course",
            target_id=course.id,
            target_label=course.name,
            institution=course.institution,
        )

    def perform_update(self, serializer):
        from apps.accounts.services.audit_service import AuditLogService
        course = serializer.save()
        AuditLogService.log(
            actor=self.request.user,
            action="course_updated",
            target_type="Course",
            target_id=course.id,
            target_label=course.name,
            institution=course.institution,
        )

    def perform_destroy(self, instance):
        from apps.accounts.services.audit_service import AuditLogService
        c_id, c_name, c_inst = instance.id, instance.name, instance.institution
        super().perform_destroy(instance)
        AuditLogService.log(
            actor=self.request.user,
            action="course_deleted",
            target_type="Course",
            target_id=c_id,
            target_label=c_name,
            institution=c_inst,
        )

class AdminEnrollmentViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated, IsAdminUser]
    serializer_class = EnrollmentAdminSerializer
    
    def get_queryset(self):
        queryset = Enrollment.objects.select_related("student", "course").all()
        if self.request.query_params.get("include_archived") != "true":
            queryset = queryset.filter(is_active=True)
        queryset = scope_for_admin(
            self.request.user, 
            queryset,
            institution_field="course__institution",
            department_field="course__department"
        )
        return queryset

    @action(detail=False, methods=["post"], url_path="bulk")
    def bulk_assign(self, request):
        course_id = request.data.get("course") or request.data.get("course_id")
        student_ids = request.data.get("student_ids")

        if not course_id:
            return Response({"error": "course is required."}, status=status.HTTP_400_BAD_REQUEST)
        if not isinstance(student_ids, list) or len(student_ids) == 0:
            return Response({"error": "student_ids must be a non-empty list of IDs."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            course = Course.objects.get(id=course_id)
        except Course.DoesNotExist:
            return Response({"error": "Course not found."}, status=status.HTTP_404_NOT_FOUND)

        assert_same_admin_scope(
            request.user,
            institution_id=course.institution_id,
            department_id=course.department_id,
            detail="Permission denied: Course belongs to another institution or department.",
        )

        # Match students attached directly OR via department OR via section -> semester -> department
        students_qs = User.objects.filter(
            build_user_institution_q(course.institution_id),
            id__in=student_ids,
            role="student",
        )

        valid_students = list(students_qs)
        if not valid_students:
            return Response({"error": "No valid eligible students found for this assignment."}, status=status.HTTP_400_BAD_REQUEST)

        valid_student_ids = [s.id for s in valid_students]
        existing_enrollments = {
            e.student_id: e
            for e in Enrollment.objects.filter(course=course, student_id__in=valid_student_ids)
        }

        to_create = []
        to_reactivate = []
        already_active_count = 0
        for student in valid_students:
            existing_e = existing_enrollments.get(student.id)
            if existing_e is None:
                to_create.append(Enrollment(course=course, student=student, is_active=True))
            elif not existing_e.is_active:
                existing_e.is_active = True
                existing_e.archived_at = None
                existing_e.archived_by_promotion = None
                to_reactivate.append(existing_e)
            else:
                already_active_count += 1

        if to_create:
            Enrollment.objects.bulk_create(to_create)
        if to_reactivate:
            Enrollment.objects.bulk_update(
                to_reactivate, ["is_active", "archived_at", "archived_by_promotion"]
            )

        enrolled_total = len(to_create) + len(to_reactivate)
        return Response({
            "success": True,
            "enrolled_count": enrolled_total,
            "already_enrolled_count": already_active_count,
            "total_requested": len(student_ids),
            "course_id": course.id,
            "course_name": course.name,
            "message": f"Successfully assigned {enrolled_total} student(s) to {course.name}. ({already_active_count} already assigned)."
        }, status=status.HTTP_201_CREATED if enrolled_total else status.HTTP_200_OK)


class AdminCourseLinkViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated, IsAdminUser]
    
    def get_serializer_class(self):
        from .serializers_admin import CourseLinkAdminSerializer
        return CourseLinkAdminSerializer

    def get_queryset(self):
        from apps.courses.models import CourseLink
        queryset = CourseLink.objects.select_related("source_course", "target_course", "created_by")
        # Reuse existing scope logic targeting the source_course's institution
        queryset = scope_for_admin(
            self.request.user, 
            queryset,
            institution_field="source_course__institution",
            department_field="source_course__department"
        )
        return queryset

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)
