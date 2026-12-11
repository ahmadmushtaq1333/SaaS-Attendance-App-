"""
Celery Background Tasks for Attendance Reports and Notifications.

Decouples long-running operations (email dispatch, weekly digests)
from the HTTP request/response loop.
"""
import logging
from celery import shared_task
from django.contrib.auth import get_user_model
from django.utils import timezone

from apps.courses.models import Course
from .models import NotificationLog, TeacherNotificationPreference
from .services import notify_student_attendance, send_teacher_digest_email, send_tier_notification

logger = logging.getLogger(__name__)


@shared_task(bind=True, max_retries=3, default_retry_delay=30)
def send_tier_notification_async(
    self,
    course_id: int,
    tier: str,
    target_student_emails: list,
    custom_note: str = "",
    instructor_name: str | None = None,
    log_ids: list | None = None,
):
    """
    Asynchronously sends attendance warning notices in the background.
    Backwards compatible with 3-arg positional invocations.
    """
    try:
        course = Course.objects.select_related("institution").get(id=course_id)
        count = send_tier_notification(
            course,
            tier,
            target_student_emails,
            custom_note=custom_note,
            instructor_name=instructor_name,
        )
        if log_ids:
            NotificationLog.objects.filter(id__in=log_ids).update(status="sent")
        logger.info(
            "Async email task completed: %d notifications sent for %s (%s tier)",
            count, course.name, tier,
        )
        return {
            "success": True,
            "course_id": course_id,
            "tier": tier,
            "sent_count": count,
            "recipients": target_student_emails,
        }
    except Exception as exc:
        if log_ids:
            NotificationLog.objects.filter(id__in=log_ids).update(status="failed")
        logger.error("Async email dispatch failed for course %s: %s", course_id, exc)
        raise self.retry(exc=exc)


@shared_task(bind=True, max_retries=3, default_retry_delay=30)
def notify_student_attendance_async(
    self,
    course_id: int,
    student_id: int,
    custom_note: str = "",
    instructor_name: str | None = None,
    log_id: int | None = None,
):
    """
    Asynchronously calculates attendance tier and dispatches a warning notice to a single student.
    """
    User = get_user_model()
    try:
        course = Course.objects.select_related("institution").get(id=course_id)
        student = User.objects.get(id=student_id, role="student")
        tier = notify_student_attendance(
            course,
            student,
            custom_note=custom_note,
            instructor_name=instructor_name,
        )
        if log_id:
            NotificationLog.objects.filter(id=log_id).update(status="sent")
        logger.info(
            "Async single student email task completed for %s in %s (tier: %s)",
            student.email, course.name, tier,
        )
        return {
            "success": True,
            "course_id": course_id,
            "student_id": student_id,
            "tier": tier,
        }
    except Exception as exc:
        if log_id:
            NotificationLog.objects.filter(id=log_id).update(status="failed")
        logger.error("Async single student email dispatch failed for student %s: %s", student_id, exc)
        raise self.retry(exc=exc)


@shared_task(bind=True)
def send_weekly_teacher_digests(self, teacher_id: int | None = None):
    """Sends weekly at-risk attendance summaries to opted-in teachers."""
    User = get_user_model()
    qs = User.objects.filter(role="teacher", is_active=True)
    if teacher_id is not None:
        qs = qs.filter(id=teacher_id)

    sent_teachers = 0
    for teacher in qs.select_related("institution"):
        pref, _ = TeacherNotificationPreference.objects.get_or_create(teacher=teacher)
        if teacher_id is None and not pref.weekly_digest_enabled:
            continue
        courses_count = send_teacher_digest_email(teacher)
        if courses_count > 0:
            pref.last_digest_sent_at = timezone.now()
            pref.save(update_fields=["last_digest_sent_at"])
            sent_teachers += 1
    return {"success": True, "teachers_notified": sent_teachers}
