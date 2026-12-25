from django.conf import settings
from django.db import models

class Institution(models.Model):
    name = models.CharField(max_length=255)
    slug = models.SlugField(max_length=255, unique=True)
    domain = models.CharField(max_length=100, blank=True, null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name

class Department(models.Model):
    name = models.CharField(max_length=255)
    institution = models.ForeignKey(Institution, on_delete=models.CASCADE, related_name="departments")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ("name", "institution")
        ordering = ["name"]

    def __str__(self):
        return f"{self.name} ({self.institution.name})"

class Semester(models.Model):
    number = models.CharField(max_length=50) # e.g. "Semester 1", "Fall 2026"
    department = models.ForeignKey(Department, on_delete=models.CASCADE, related_name="semesters")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ("number", "department")
        ordering = ["number"]

    def __str__(self):
        return f"{self.number} - {self.department.name}"

class Section(models.Model):
    name = models.CharField(max_length=50) # e.g. "Section A", "Section B"
    semester = models.ForeignKey(Semester, on_delete=models.CASCADE, related_name="sections")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ("name", "semester")
        ordering = ["name"]

    def __str__(self):
        return f"{self.name} ({self.semester.number})"

    def get_institution(self):
        """Encapsulates the section->semester->department->institution traversal."""
        return self.semester.department.institution

    def get_department(self):
        """Encapsulates the section->semester->department traversal."""
        return self.semester.department


class BatchPromotion(models.Model):
    STATUS_CHOICES = (
        ("completed", "Completed"),
        ("rolled_back", "Rolled Back"),
    )

    institution = models.ForeignKey(
        Institution, on_delete=models.CASCADE, related_name="batch_promotions"
    )
    department = models.ForeignKey(
        Department, on_delete=models.CASCADE, related_name="batch_promotions"
    )
    source_semester = models.ForeignKey(
        Semester,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="promotions_from",
    )
    source_semester_label = models.CharField(max_length=100, blank=True, default="")
    target_semester = models.ForeignKey(
        Semester,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="promotions_to",
    )
    target_semester_label = models.CharField(max_length=100, blank=True, default="")
    is_graduation = models.BooleanField(default=False)

    promoted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="batch_promotions_executed",
    )
    status = models.CharField(
        max_length=20, choices=STATUS_CHOICES, default="completed", db_index=True
    )
    rolled_back_at = models.DateTimeField(null=True, blank=True)
    rolled_back_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="batch_promotions_rolled_back",
    )

    student_count = models.PositiveIntegerField(default=0)
    archived_enrollments_count = models.PositiveIntegerField(default=0)
    created_enrollments_count = models.PositiveIntegerField(default=0)
    unassigned_instructors_count = models.PositiveIntegerField(default=0)

    section_mapping = models.JSONField(default=list, blank=True)
    student_snapshots = models.JSONField(default=list, blank=True)
    unassigned_instructors = models.JSONField(default=list, blank=True)

    student_message = models.CharField(max_length=300, blank=True, default="")
    notes = models.CharField(max_length=500, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self):
        target = "Graduated" if self.is_graduation else (self.target_semester_label or "Next")
        return f"{self.department.name}: {self.source_semester_label} -> {target} ({self.status})"


class StudentPromotionNotice(models.Model):
    NOTICE_TYPE_CHOICES = (
        ("promoted", "Promoted"),
        ("graduated", "Graduated"),
    )

    promotion = models.ForeignKey(
        BatchPromotion, on_delete=models.CASCADE, related_name="student_notices"
    )
    student = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="promotion_notices",
    )
    notice_type = models.CharField(
        max_length=20, choices=NOTICE_TYPE_CHOICES, default="promoted"
    )
    title = models.CharField(max_length=120)
    message = models.CharField(max_length=300)
    is_dismissed = models.BooleanField(default=False, db_index=True)
    dismissed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [
            models.Index(fields=["student", "is_dismissed"]),
        ]

    def __str__(self):
        return f"Notice({self.notice_type}) for {self.student_id}"
