import uuid
from django.db import models
from django.conf import settings
from django.utils import timezone
from apps.courses.models import Course

class ActiveSessionManager(models.Manager):
    """Default manager that excludes soft-deleted attendance sessions."""

    def get_queryset(self):
        return super().get_queryset().filter(deleted_at__isnull=True)


class AttendanceSession(models.Model):
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name="sessions")
    start_time = models.DateTimeField(default=timezone.now, db_index=True)
    expiry_time = models.DateTimeField(db_index=True)
    topic = models.CharField(max_length=255, blank=True, default="")
    is_paused = models.BooleanField(default=False)
    deleted_at = models.DateTimeField(null=True, blank=True, db_index=True)
    # Replication audit fields
    is_replicated = models.BooleanField(default=False)
    replicated_from = models.ForeignKey(
        "self", on_delete=models.SET_NULL,
        null=True, blank=True, related_name="replications"
    )

    objects = ActiveSessionManager()
    all_objects = models.Manager()

    class Meta:
        indexes = [
            models.Index(fields=["course", "deleted_at", "start_time"], name="att_sess_course_del_start_idx"),
            models.Index(fields=["deleted_at", "is_replicated", "expiry_time"], name="att_sess_live_lookup_idx"),
        ]

    def __str__(self):
        return f"Session for {self.course.name} ({self.id})"

class QRToken(models.Model):
    session = models.ForeignKey(AttendanceSession, on_delete=models.CASCADE, related_name="qr_tokens")
    token_uuid = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    expiry_time = models.DateTimeField(db_index=True)

    class Meta:
        indexes = [
            models.Index(fields=["session", "expiry_time"], name="att_qrtoken_sess_exp_idx"),
        ]

    def __str__(self):
        return f"Token {self.token_uuid} for Session {self.session.id}"

from apps.courses.models import Enrollment

class AttendanceRecord(models.Model):
    STATUS_CHOICES = (
        ("pending", "Pending"),
        ("synced", "Synced"),
    )
    enrollment = models.ForeignKey(
        Enrollment,
        on_delete=models.CASCADE,
        related_name="attendance_records"
    )
    session = models.ForeignKey(AttendanceSession, on_delete=models.CASCADE, related_name="records")
    timestamp = models.DateTimeField()
    sync_status = models.CharField(max_length=10, choices=STATUS_CHOICES, default="synced")

    class Meta:
        unique_together = ("enrollment", "session")

    def clean(self):
        from django.core.exceptions import ValidationError
        if self.enrollment.course_id != self.session.course_id:
            raise ValidationError("Student enrollment course must match the session course.")

    def save(self, *args, **kwargs):
        # Validate course-matching invariant in Python without full_clean()'s 3 redundant DB lookups
        # (FK existence and unique_together are enforced natively by database constraints).
        self.clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.enrollment.student.email} - Session {self.session.id} ({self.sync_status})"


class AttendanceClearance(models.Model):
    """
    Grace clearance override for a borderline student enrollment.
    Preserves raw AttendanceRecord logs while treating the student as Cleared (75%)
    across reports, alerts, student portal, admin metrics, and exports.
    """

    enrollment = models.OneToOneField(
        Enrollment,
        on_delete=models.CASCADE,
        related_name="attendance_clearance",
    )
    cleared_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="attendance_clearances_granted",
    )
    cleared_at = models.DateTimeField(auto_now_add=True)
    original_percentage = models.FloatField()
    target_percentage = models.FloatField(default=75.0)
    margin_applied = models.FloatField(default=5.0)
    reason = models.CharField(max_length=255, blank=True, default="")

    class Meta:
        ordering = ["-cleared_at", "-id"]

    def __str__(self):
        return (
            f"Clearance({self.enrollment.student.email} · {self.enrollment.course.name} "
            f"{self.original_percentage:.1f}% -> {self.target_percentage:.1f}%)"
        )

