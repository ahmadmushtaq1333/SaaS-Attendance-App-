from django.conf import settings
from django.db import models
from apps.institutions.models import Institution


class AdminAuditLog(models.Model):
    ACTION_CHOICES = (
        ("user_created", "User Created"),
        ("user_updated", "User Updated"),
        ("user_deleted", "User Deleted"),
        ("bulk_user_action", "Bulk User Action"),
        ("reset_device", "Device Binding Reset"),
        ("reset_passkey", "Passkey Reset"),
        ("reset_daily_lock", "Daily Device Lock Reset"),
        ("course_created", "Course Created"),
        ("course_updated", "Course Updated"),
        ("course_deleted", "Course Deleted"),
        ("session_force_reset", "Session Force Reset"),
        ("session_deleted", "Session Soft Deleted"),
        ("session_restored", "Session Restored"),
        ("session_stopped", "Session Ended"),
        ("session_extended", "Session Extended"),
        ("tier_notified", "Attendance Warning Sent"),
        ("attendance_override", "Attendance Override"),
        ("attendance_cleared", "Attendance Cleared to 75%"),
        ("attendance_clearance_revoked", "Attendance Clearance Revoked"),
        ("batch_promoted", "Batch Semester Promoted"),
        ("batch_promotion_rolled_back", "Batch Promotion Rolled Back"),
    )

    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="admin_audit_logs",
    )
    institution = models.ForeignKey(
        Institution,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="audit_logs",
    )
    action = models.CharField(max_length=40, choices=ACTION_CHOICES, db_index=True)
    target_type = models.CharField(max_length=50)
    target_id = models.IntegerField(null=True, blank=True)
    target_label = models.CharField(max_length=255, blank=True, default="")
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self):
        actor_email = self.actor.email if self.actor else "System"
        return f"[{self.created_at:%Y-%m-%d %H:%M}] {actor_email} -> {self.action} ({self.target_label})"
