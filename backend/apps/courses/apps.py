from django.apps import AppConfig


class CoursesConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.courses"

    def ready(self):
        from django.db.models.signals import post_delete, post_save
        from apps.courses.models import Course, CourseInstructor, Enrollment
        from shared.cache_utils import (
            invalidate_course_caches,
            invalidate_course_enrolled_count,
        )

        def _on_course_change(sender, instance, **kwargs):
            invalidate_course_caches(instance.id, institution_id=instance.institution_id)

        def _on_enrollment_change(sender, instance, **kwargs):
            invalidate_course_enrolled_count(instance.course_id)
            cached_course = instance._state.fields_cache.get("course")
            inst_id = cached_course.institution_id if cached_course is not None else None
            invalidate_course_caches(instance.course_id, institution_id=inst_id)

        def _on_instructor_change(sender, instance, **kwargs):
            cached_course = instance._state.fields_cache.get("course")
            inst_id = cached_course.institution_id if cached_course is not None else None
            invalidate_course_caches(instance.course_id, institution_id=inst_id)

        post_save.connect(_on_course_change, sender=Course, dispatch_uid="cache_inv_course_save")
        post_delete.connect(_on_course_change, sender=Course, dispatch_uid="cache_inv_course_del")
        post_save.connect(_on_enrollment_change, sender=Enrollment, dispatch_uid="cache_inv_enroll_save")
        post_delete.connect(_on_enrollment_change, sender=Enrollment, dispatch_uid="cache_inv_enroll_del")
        post_save.connect(_on_instructor_change, sender=CourseInstructor, dispatch_uid="cache_inv_instr_save")
        post_delete.connect(_on_instructor_change, sender=CourseInstructor, dispatch_uid="cache_inv_instr_del")
