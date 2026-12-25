from apps.courses.models import Enrollment, Course
from django.contrib.auth import get_user_model

User = get_user_model()

def enroll_student_in_course(student_id: int, course_id: int) -> Enrollment:
    """Service to handle enrolling (or reactivating) a student in a course."""
    student = User.objects.get(id=student_id)
    course = Course.objects.get(id=course_id)
    enrollment, created = Enrollment.objects.get_or_create(
        student=student,
        course=course,
        defaults={"is_active": True},
    )
    if not created and not enrollment.is_active:
        enrollment.is_active = True
        enrollment.archived_at = None
        enrollment.archived_by_promotion = None
        enrollment.save(update_fields=["is_active", "archived_at", "archived_by_promotion"])
    return enrollment
