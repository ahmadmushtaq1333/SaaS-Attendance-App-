from django.conf import settings
from django.db import models
from apps.courses.models import Course


class NotificationLog(models.Model):
    """Tracks attendance warning notices dispatched to students for cooldowns and delivery status."""

    STATUS_CHOICES = (
        ("queued", "Queued"),
        ("sent", "Sent"),
        ("failed", "Failed"),
    )
    TIER_CHOICES = (
        ("CRITICAL", "Critical"),
        ("SEVERE", "Severe"),
        ("WARNING", "Warning"),
    )

    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name="notification_logs")
    student = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="attendance_notifications_received",
    )
    sent_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="attendance_notifications_sent",
    )
    tier = models.CharField(max_length=16, choices=TIER_CHOICES, db_index=True)
    custom_note = models.TextField(blank=True, default="")
    task_id = models.CharField(max_length=128, blank=True, default="")
    status = models.CharField(max_length=16, choices=STATUS_CHOICES, default="queued", db_index=True)
    sent_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-sent_at", "-id"]
        indexes = [
            models.Index(fields=["course", "student", "-sent_at"]),
        ]

    def __str__(self):
        return f"{self.tier} notice -> {self.student.email} ({self.course.name})"


class TeacherNotificationPreference(models.Model):
    """Per-teacher notification preferences (e.g., weekly at-risk digest opt-in)."""

    teacher = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="teacher_notification_preference",
    )
    weekly_digest_enabled = models.BooleanField(default=True)
    last_digest_sent_at = models.DateTimeField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"Prefs({self.teacher.email}, digest={self.weekly_digest_enabled})"
