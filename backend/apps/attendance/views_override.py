from rest_framework import status, views
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from django.db import transaction
from django.contrib.auth import get_user_model
from django.utils import timezone

from apps.accounts.permissions import IsTeacher
from apps.attendance.models import AttendanceSession, AttendanceRecord
from apps.courses.models import Enrollment
from shared.cache_utils import invalidate_course_caches, invalidate_session_present_count

User = get_user_model()


class AttendanceOverrideView(views.APIView):
    permission_classes = [IsAuthenticated, IsTeacher]

    def post(self, request):
        single_id = request.data.get("student_id")
        multiple_ids = request.data.get("student_ids")
        session_id = request.data.get("session_id")
        action = request.data.get("action")  # "present" or "absent"

        if not (single_id or multiple_ids) or not session_id or not action:
            return Response(
                {"error": "student_id (or student_ids list), session_id, and action are required"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if action not in ("present", "absent"):
            return Response({"error": "Invalid action choice"}, status=status.HTTP_400_BAD_REQUEST)

        raw_ids = multiple_ids if multiple_ids is not None else [single_id]
        if not isinstance(raw_ids, list) or len(raw_ids) == 0:
            return Response({"error": "student_ids must be a non-empty list"}, status=status.HTTP_400_BAD_REQUEST)

        # Deduplicate while preserving order
        seen = set()
        student_ids = []
        for s_id in raw_ids:
            try:
                parsed = int(s_id)
            except (TypeError, ValueError):
                return Response({"error": f"Invalid student id: {s_id}"}, status=status.HTTP_400_BAD_REQUEST)
            if parsed not in seen:
                seen.add(parsed)
                student_ids.append(parsed)

        try:
            session = AttendanceSession.objects.select_related("course", "course__institution").get(id=session_id)
        except AttendanceSession.DoesNotExist:
            return Response({"error": "Session not found"}, status=status.HTTP_404_NOT_FOUND)

        if not session.course.course_instructors.filter(instructor=request.user).exists():
            return Response(
                {"error": "You do not have permission to manage this session's course"},
                status=status.HTTP_403_FORBIDDEN,
            )

        # Bulk-load valid students and their enrollments in 2 queries
        valid_student_ids = set(
            User.objects.filter(id__in=student_ids, role="student").values_list("id", flat=True)
        )
        enrollments_by_student = {
            e.student_id: e
            for e in Enrollment.objects.filter(
                course=session.course, student_id__in=valid_student_ids, is_active=True
            )
        }

        results = {"success": [], "errors": []}
        target_enrollments = []
        for s_id in student_ids:
            if s_id not in valid_student_ids:
                results["errors"].append({"id": s_id, "error": "Student account not found"})
                continue
            enrollment = enrollments_by_student.get(s_id)
            if not enrollment:
                results["errors"].append({"id": s_id, "error": "Student is not enrolled in this course"})
                continue
            target_enrollments.append(enrollment)
            results["success"].append(s_id)

        if target_enrollments:
            now = timezone.now()
            with transaction.atomic():
                if action == "present":
                    existing_enrollment_ids = set(
                        AttendanceRecord.objects.filter(
                            session=session,
                            enrollment__in=target_enrollments,
                        ).values_list("enrollment_id", flat=True)
                    )
                    to_create = [
                        AttendanceRecord(
                            enrollment=enr,
                            session=session,
                            timestamp=now,
                            sync_status="synced",
                        )
                        for enr in target_enrollments
                        if enr.id not in existing_enrollment_ids
                    ]
                    if to_create:
                        AttendanceRecord.objects.bulk_create(to_create, ignore_conflicts=True)
                else:
                    AttendanceRecord.objects.filter(
                        session=session,
                        enrollment__in=target_enrollments,
                    ).delete()

        if results["success"]:
            invalidate_session_present_count(session.id)
            invalidate_course_caches(session.course_id, institution_id=session.course.institution_id)
            from apps.accounts.services.audit_service import AuditLogService
            from apps.attendance.session_numbers import get_course_session_number
            sess_num = get_course_session_number(session)
            AuditLogService.log(
                actor=request.user,
                action="attendance_override",
                target_type="AttendanceSession",
                target_id=session.id,
                target_label=f"{session.course.name} · Session {sess_num} ({action} x{len(results['success'])})",
                institution=session.course.institution,
                metadata={
                    "action": action,
                    "student_ids": results["success"][:50],
                    "session_number": sess_num,
                    "global_session_id": session.id,
                },
            )
            try:
                from .services.websocket_service import broadcast_roster_override
                present_count = AttendanceRecord.objects.filter(session=session).count()
                broadcast_roster_override(session.id, results["success"], action, present_count)
            except Exception:
                pass

        return Response(
            {
                "message": f"Processed override for {len(results['success'])} student(s).",
                "details": results,
            }
        )
