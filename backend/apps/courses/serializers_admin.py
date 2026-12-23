from django.db import transaction
from rest_framework import serializers
from apps.courses.models import Course, Enrollment, CourseInstructor
from shared.admin_scoping import assert_same_admin_scope, build_user_institution_q
from apps.institutions.serializers_admin import (
    InstitutionAdminSerializer,
    DepartmentAdminSerializer,
    SectionAdminSerializer
)

class NestedInstructorSerializer(serializers.Serializer):
    id = serializers.IntegerField(source="instructor.id", read_only=True)
    email = serializers.EmailField(source="instructor.email", read_only=True)
    full_name = serializers.CharField(source="instructor.full_name", read_only=True)
    is_primary = serializers.BooleanField(read_only=True)

class NestedStudentSerializer(serializers.ModelSerializer):
    enrollment_id = serializers.IntegerField(source="id", read_only=True)
    student_id = serializers.IntegerField(source="student.id", read_only=True)
    email = serializers.EmailField(source="student.email", read_only=True)

    class Meta:
        model = Enrollment
        fields = ("enrollment_id", "student_id", "email")

class CourseAdminListSerializer(serializers.ModelSerializer):
    institution = InstitutionAdminSerializer(read_only=True)
    department = DepartmentAdminSerializer(read_only=True)
    section = SectionAdminSerializer(read_only=True)
    instructors = NestedInstructorSerializer(source="course_instructors", many=True, read_only=True)
    enrollment_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = Course
        fields = (
            "id", "name", "institution", "department",
            "section", "instructors", "enrollment_count", "created_at"
        )
        read_only_fields = ("id", "created_at")


class CourseAdminReadSerializer(serializers.ModelSerializer):
    institution = InstitutionAdminSerializer(read_only=True)
    department = DepartmentAdminSerializer(read_only=True)
    section = SectionAdminSerializer(read_only=True)
    instructors = NestedInstructorSerializer(source="course_instructors", many=True, read_only=True)
    enrollment_count = serializers.IntegerField(read_only=True, default=0)
    enrolled_students = NestedStudentSerializer(source="enrollments", many=True, read_only=True)

    class Meta:
        model = Course
        fields = (
            "id", "name", "institution", "department",
            "section", "instructors", "enrollment_count", "enrolled_students", "created_at"
        )
        read_only_fields = ("id", "created_at")


class CourseAdminWriteSerializer(serializers.ModelSerializer):
    teacher_ids = serializers.ListField(
        child=serializers.IntegerField(), write_only=True, required=False
    )

    class Meta:
        model = Course
        fields = (
            "id", "name", "institution", "department",
            "section", "teacher_ids"
        )

    def validate(self, attrs):
        request = self.context.get("request")
        actor = getattr(request, "user", None)
        institution = attrs.get("institution", getattr(self.instance, "institution", None))
        department = attrs.get("department", getattr(self.instance, "department", None))
        section = attrs.get("section", getattr(self.instance, "section", None))
        teacher_ids = attrs.get("teacher_ids")

        if department and institution and department.institution_id != institution.id:
            raise serializers.ValidationError(
                {"department": "Selected department does not belong to the selected institution."}
            )
        if section and institution and section.get_institution().id != institution.id:
            raise serializers.ValidationError(
                {"section": "Selected section does not belong to the selected institution."}
            )

        if actor and actor.is_authenticated and not getattr(actor, "is_superuser", False):
            assert_same_admin_scope(
                actor,
                institution_id=institution.id if institution else None,
                department_id=department.id if department else None,
            )

        if teacher_ids is not None and institution is not None:
            from django.contrib.auth import get_user_model
            User = get_user_model()
            unique_ids = list(dict.fromkeys(teacher_ids))
            if unique_ids:
                valid_count = User.objects.filter(
                    build_user_institution_q(institution.id),
                    id__in=unique_ids,
                    role="teacher",
                ).count()
                if valid_count != len(unique_ids):
                    raise serializers.ValidationError(
                        {"teacher_ids": "All assigned instructors must be valid teachers in this institution."}
                    )

        return attrs

    def _sync_instructors(self, course, teacher_ids):
        """Single helper used by both create() and update(). Deduplicates IDs preserving primary order."""
        from django.contrib.auth import get_user_model
        User = get_user_model()
        unique_ids = list(dict.fromkeys(teacher_ids))
        valid_teachers = {
            t.id: t for t in User.objects.filter(id__in=unique_ids, role="teacher")
        }
        primary_assigned = False
        for t_id in unique_ids:
            teacher = valid_teachers.get(t_id)
            if not teacher:
                continue
            CourseInstructor.objects.get_or_create(
                course=course,
                instructor=teacher,
                defaults={"is_primary": not primary_assigned},
            )
            primary_assigned = True

    @transaction.atomic
    def create(self, validated_data):
        teacher_ids = validated_data.pop("teacher_ids", [])
        course = Course.objects.create(**validated_data)
        self._sync_instructors(course, teacher_ids)
        return course

    @transaction.atomic
    def update(self, instance, validated_data):
        teacher_ids = validated_data.pop("teacher_ids", None)
        instance = super().update(instance, validated_data)
        if teacher_ids is not None:
            instance.course_instructors.all().delete()
            self._sync_instructors(instance, teacher_ids)
        return instance


class EnrollmentAdminSerializer(serializers.ModelSerializer):
    student_email = serializers.EmailField(source="student.email", read_only=True)
    course_name = serializers.CharField(source="course.name", read_only=True)

    class Meta:
        model = Enrollment
        fields = ("id", "student", "student_email", "course", "course_name", "enrolled_at")
        read_only_fields = ("id", "student_email", "course_name", "enrolled_at")

    def validate(self, attrs):
        request = self.context.get("request")
        actor = getattr(request, "user", None)
        course = attrs.get("course", getattr(self.instance, "course", None))
        student = attrs.get("student", getattr(self.instance, "student", None))

        if course and student:
            student_inst = student.get_institution
            if student_inst is None or student_inst.id != course.institution_id:
                raise serializers.ValidationError(
                    {"student": "Student must belong to the same institution as the course."}
                )

        if actor and actor.is_authenticated and not getattr(actor, "is_superuser", False) and course:
            assert_same_admin_scope(
                actor,
                institution_id=course.institution_id,
                department_id=course.department_id,
            )

        return attrs

class CourseLinkAdminSerializer(serializers.ModelSerializer):
    source_course_name = serializers.CharField(source="source_course.name", read_only=True)
    target_course_name = serializers.CharField(source="target_course.name", read_only=True)
    created_by_email = serializers.EmailField(source="created_by.email", read_only=True)

    class Meta:
        from apps.courses.models import CourseLink
        model = CourseLink
        fields = (
            "id", "source_course", "source_course_name",
            "target_course", "target_course_name",
            "link_type", "created_by", "created_by_email", "created_at"
        )
        read_only_fields = ("created_by", "created_at")

    def validate(self, attrs):
        request = self.context.get("request")
        actor = getattr(request, "user", None)
        src = attrs.get("source_course", getattr(self.instance, "source_course", None))
        tgt = attrs.get("target_course", getattr(self.instance, "target_course", None))

        if src and tgt and src.institution_id != tgt.institution_id:
            raise serializers.ValidationError(
                {"target_course": "Linked courses must belong to the same institution."}
            )

        if actor and actor.is_authenticated and not getattr(actor, "is_superuser", False):
            if src:
                assert_same_admin_scope(actor, institution_id=src.institution_id, department_id=src.department_id)
            if tgt:
                assert_same_admin_scope(actor, institution_id=tgt.institution_id, department_id=tgt.department_id)

        return attrs
