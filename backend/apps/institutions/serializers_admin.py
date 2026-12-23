from rest_framework import serializers
from apps.institutions.models import Institution, Department, Semester, Section
from shared.admin_scoping import assert_same_admin_scope


class InstitutionAdminSerializer(serializers.ModelSerializer):
    user_count = serializers.IntegerField(read_only=True, default=0)
    course_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = Institution
        fields = ("id", "name", "slug", "domain", "created_at", "user_count", "course_count")
        read_only_fields = ("id", "created_at")


class DepartmentAdminSerializer(serializers.ModelSerializer):
    class Meta:
        model = Department
        fields = ("id", "name", "institution", "created_at")
        read_only_fields = ("id", "created_at")

    def validate(self, attrs):
        request = self.context.get("request")
        actor = getattr(request, "user", None)
        institution = attrs.get("institution", getattr(self.instance, "institution", None))
        if actor and actor.is_authenticated and not getattr(actor, "is_superuser", False):
            assert_same_admin_scope(actor, institution_id=institution.id if institution else None)
        return attrs


class SemesterAdminSerializer(serializers.ModelSerializer):
    department_name = serializers.CharField(source="department.name", read_only=True)

    class Meta:
        model = Semester
        fields = ("id", "number", "department", "department_name", "created_at")
        read_only_fields = ("id", "created_at")

    def validate(self, attrs):
        request = self.context.get("request")
        actor = getattr(request, "user", None)
        department = attrs.get("department", getattr(self.instance, "department", None))
        if actor and actor.is_authenticated and not getattr(actor, "is_superuser", False) and department:
            assert_same_admin_scope(
                actor,
                institution_id=department.institution_id,
                department_id=department.id,
            )
        return attrs


class SectionAdminSerializer(serializers.ModelSerializer):
    semester_number = serializers.CharField(source="semester.number", read_only=True)
    department_name = serializers.CharField(source="semester.department.name", read_only=True)

    class Meta:
        model = Section
        fields = ("id", "name", "semester", "semester_number", "department_name", "created_at")
        read_only_fields = ("id", "created_at")

    def validate(self, attrs):
        request = self.context.get("request")
        actor = getattr(request, "user", None)
        semester = attrs.get("semester", getattr(self.instance, "semester", None))
        if actor and actor.is_authenticated and not getattr(actor, "is_superuser", False) and semester:
            dept = semester.department
            assert_same_admin_scope(
                actor,
                institution_id=dept.institution_id if dept else None,
                department_id=dept.id if dept else None,
            )
        return attrs
