"""
Centralized multi-tenant authorization helpers for institution/department-scoped admins.
"""
from django.db.models import Q
from rest_framework.exceptions import PermissionDenied


def is_global_admin(user) -> bool:
    """Returns True for superusers or admins not restricted to a single institution."""
    if not user or not getattr(user, "is_authenticated", False):
        return False
    return bool(
        getattr(user, "is_superuser", False)
        or (getattr(user, "role", None) == "admin" and not getattr(user, "institution_id", None))
    )


def scope_for_admin(user, queryset, institution_field="institution", department_field="department"):
    """
    Narrows a queryset to the admin's institution/department scope.
    Superusers get the full queryset unchanged.
    """
    if getattr(user, "is_superuser", False):
        return queryset
    if getattr(user, "institution_id", None):
        queryset = queryset.filter(**{institution_field: user.institution_id})
    if getattr(user, "department_id", None):
        queryset = queryset.filter(**{department_field: user.department_id})
    return queryset


def build_user_institution_q(institution_id: int) -> Q:
    """
    Matches users belonging to `institution_id` whether attached directly (teachers/admins),
    via department, or via section -> semester -> department (students).
    """
    return (
        Q(institution_id=institution_id)
        | Q(department__institution_id=institution_id)
        | Q(section__semester__department__institution_id=institution_id)
    )


def build_user_department_q(department_id: int) -> Q:
    """Matches users belonging to `department_id` directly or via section -> semester."""
    return (
        Q(department_id=department_id)
        | Q(section__semester__department_id=department_id)
    )


def assert_same_admin_scope(
    actor,
    *,
    institution_id=None,
    department_id=None,
    detail: str = "Permission denied: resource belongs to another institution or department.",
) -> None:
    """
    Raises DRF PermissionDenied if a scoped admin attempts to access or mutate a resource
    outside their assigned institution or department.
    """
    if not actor or not getattr(actor, "is_authenticated", False):
        raise PermissionDenied(detail)
    if getattr(actor, "is_superuser", False):
        return

    actor_inst_id = getattr(actor, "institution_id", None)
    actor_dept_id = getattr(actor, "department_id", None)

    if actor_inst_id is not None:
        if institution_id is None or int(institution_id) != int(actor_inst_id):
            raise PermissionDenied(detail)

    if actor_dept_id is not None:
        if department_id is None or int(department_id) != int(actor_dept_id):
            raise PermissionDenied(detail)
