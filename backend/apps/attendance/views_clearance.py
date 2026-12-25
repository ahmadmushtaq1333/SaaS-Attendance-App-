"""
AttendanceClearance API endpoints.

Allows course instructors (or scoped admins) to grant or revoke grace clearance
for borderline students within an adjustable 0.5%–5.0% margin below 75% (70.0%–74.99%).
All writes are atomic, cache-invalidated, and recorded in AdminAuditLog.
"""
from django.db import transaction
from rest_framework import status, views
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.accounts.services.audit_service import AuditLogService
from apps.attendance.models import AttendanceClearance, AttendanceRecord, AttendanceSession
from apps.courses.models import Course, CourseInstructor, Enrollment
from shared.admin_scoping import scope_for_admin
from shared.attendance_utils import (
    DEFAULT_ATTENDANCE_THRESHOLD,
    MAX_CLEARANCE_MARGIN_PCT,
    MIN_CLEARANCE_MARGIN_PCT,
    calculate_attendance_percentage,
    is_borderline_eligible,
)
from shared.cache_utils import invalidate_course_caches


def _get_authorized_course(user, course_id):
    try:
        parsed_id = int(course_id)
    except (TypeError, ValueError):
        return None
    base_qs = Course.objects.select_related("institution", "department")
    if user.is_staff or user.role == "admin":
        return scope_for_admin(user, base_qs).filter(id=parsed_id).first()
    if user.role == "teacher":
        if not CourseInstructor.objects.filter(course_id=parsed_id, instructor=user).exists():
            return None
        return base_qs.filter(id=parsed_id).first()
    return None


def _parse_student_ids(raw_single, raw_multiple):
    if raw_multiple is not None:
        if not isinstance(raw_multiple, list) or len(raw_multiple) == 0:
            return None, "student_ids must be a non-empty list."
        raw_list = raw_multiple
    elif raw_single is not None:
        raw_list = [raw_single]
    else:
        return None, "student_id, student_ids, or clear_all_eligible is required."

    seen = set()
    parsed = []
    for sid in raw_list:
        try:
            val = int(sid)
        except (TypeError, ValueError):
            return None, f"Invalid student id: {sid}"
        if val not in seen:
            seen.add(val)
            parsed.append(val)
    return parsed, None


class AttendanceClearanceGrantView(views.APIView):
    """
    POST /api/attendance/clearance/
    Payload:
      {
        "course_id": 12,
        "student_id": 45,            // OR "student_ids": [45, 46] OR "clear_all_eligible": true
        "margin": 4,                 // optional, 0.5 <= margin <= 5.0 (default 5.0)
        "reason": "Borderline grace" // optional, max 255 chars
      }
    """

    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = request.user
        if user.role not in ("teacher", "admin") and not user.is_staff:
            return Response(
                {"error": "Only instructors and administrators can grant attendance clearance."},
                status=status.HTTP_403_FORBIDDEN,
            )

        course_id = request.data.get("course_id")
        if not course_id:
            return Response({"error": "course_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        course = _get_authorized_course(user, course_id)
        if not course:
            return Response(
                {"error": "Course not found or you do not have access to it."},
                status=status.HTTP_404_NOT_FOUND,
            )

        raw_margin = request.data.get("margin", MAX_CLEARANCE_MARGIN_PCT)
        try:
            margin = float(raw_margin)
        except (TypeError, ValueError):
            return Response({"error": "margin must be a number between 0.5 and 5."}, status=status.HTTP_400_BAD_REQUEST)

        if margin < MIN_CLEARANCE_MARGIN_PCT or margin > MAX_CLEARANCE_MARGIN_PCT:
            return Response(
                {"error": f"margin must be between {MIN_CLEARANCE_MARGIN_PCT}% and {MAX_CLEARANCE_MARGIN_PCT}%."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        clear_all_eligible = bool(request.data.get("clear_all_eligible", False))
        single_id = request.data.get("student_id")
        multiple_ids = request.data.get("student_ids")
        reason = str(request.data.get("reason") or "").strip()[:255]

        target_ids = None
        if not clear_all_eligible:
            target_ids, err = _parse_student_ids(single_id, multiple_ids)
            if err:
                return Response({"error": err}, status=status.HTTP_400_BAD_REQUEST)

        # Load active sessions and student records in O(1) flat queries
        session_ids = list(AttendanceSession.objects.filter(course=course).values_list("id", flat=True))
        total_sessions = len(session_ids)
        if total_sessions == 0:
            return Response(
                {"error": "Cannot clear attendance before at least one session has been held."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        enrollments_qs = Enrollment.objects.filter(course=course, is_active=True).select_related(
            "student", "attendance_clearance"
        )
        if target_ids is not None:
            enrollments_qs = enrollments_qs.filter(student_id__in=target_ids)
        enrollments = list(enrollments_qs)

        if target_ids is not None and len(target_ids) == 1 and not enrollments:
            return Response(
                {"error": "Student is not enrolled in this course."},
                status=status.HTTP_404_NOT_FOUND,
            )

        enrollment_ids = [enr.id for enr in enrollments]
        attended_counts = {}
        if enrollment_ids:
            for enr_id in AttendanceRecord.objects.filter(
                enrollment_id__in=enrollment_ids,
                session_id__in=session_ids,
            ).values_list("enrollment_id", flat=True):
                attended_counts[enr_id] = attended_counts.get(enr_id, 0) + 1

        to_create = []
        cleared_student_ids = []
        skipped = []
        is_single_request = target_ids is not None and len(target_ids) == 1 and not clear_all_eligible

        for enr in enrollments:
            attended = attended_counts.get(enr.id, 0)
            raw_pct = calculate_attendance_percentage(attended, total_sessions)
            existing_clearance = getattr(enr, "attendance_clearance", None)

            if raw_pct >= DEFAULT_ATTENDANCE_THRESHOLD:
                if is_single_request:
                    return Response(
                        {"error": f"Student already meets the {int(DEFAULT_ATTENDANCE_THRESHOLD)}% threshold ({raw_pct:.1f}%)."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                skipped.append({"student_id": enr.student_id, "reason": "already_at_or_above_threshold"})
                continue

            if existing_clearance is not None:
                if is_single_request:
                    return Response(
                        {"error": "Student is already cleared to 75%."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                skipped.append({"student_id": enr.student_id, "reason": "already_cleared"})
                continue

            if not is_borderline_eligible(
                raw_pct, total_sessions, margin=margin, target_pct=DEFAULT_ATTENDANCE_THRESHOLD
            ):
                if is_single_request:
                    min_allowed = DEFAULT_ATTENDANCE_THRESHOLD - margin
                    return Response(
                        {
                            "error": (
                                f"Student's attendance ({raw_pct:.1f}%) is below the {min_allowed:.1f}% "
                                f"cutoff for a {margin:g}% clearance margin."
                            )
                        },
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                skipped.append({"student_id": enr.student_id, "reason": "outside_margin"})
                continue

            to_create.append(
                AttendanceClearance(
                    enrollment=enr,
                    cleared_by=user,
                    original_percentage=raw_pct,
                    target_percentage=DEFAULT_ATTENDANCE_THRESHOLD,
                    margin_applied=margin,
                    reason=reason,
                )
            )
            cleared_student_ids.append(enr.student_id)

        if to_create:
            with transaction.atomic():
                AttendanceClearance.objects.bulk_create(to_create, ignore_conflicts=True)

            invalidate_course_caches(course.id, institution_id=course.institution_id)
            AuditLogService.log(
                actor=user,
                action="attendance_cleared",
                target_type="Course",
                target_id=course.id,
                target_label=f"{course.name} ({len(cleared_student_ids)} student(s) cleared to 75%)",
                institution=course.institution,
                metadata={
                    "course_id": course.id,
                    "margin": margin,
                    "reason": reason,
                    "student_ids": cleared_student_ids[:50],
                    "cleared_count": len(cleared_student_ids),
                },
            )

        return Response(
            {
                "message": (
                    f"Cleared {len(cleared_student_ids)} student(s) to 75%."
                    if cleared_student_ids
                    else "No eligible borderline students were cleared."
                ),
                "cleared_count": len(cleared_student_ids),
                "cleared_student_ids": cleared_student_ids,
                "skipped": skipped,
                "margin": margin,
            },
            status=status.HTTP_200_OK,
        )


class AttendanceClearanceRevokeView(views.APIView):
    """
    POST /api/attendance/clearance/revoke/
    Payload: { "course_id": 12, "student_id": 45 } (or "student_ids": [...])
    """

    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = request.user
        if user.role not in ("teacher", "admin") and not user.is_staff:
            return Response(
                {"error": "Only instructors and administrators can revoke attendance clearance."},
                status=status.HTTP_403_FORBIDDEN,
            )

        course_id = request.data.get("course_id")
        if not course_id:
            return Response({"error": "course_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        course = _get_authorized_course(user, course_id)
        if not course:
            return Response(
                {"error": "Course not found or you do not have access to it."},
                status=status.HTTP_404_NOT_FOUND,
            )

        target_ids, err = _parse_student_ids(
            request.data.get("student_id"),
            request.data.get("student_ids"),
        )
        if err:
            return Response({"error": err}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            matching_qs = AttendanceClearance.objects.filter(
                enrollment__course=course,
                enrollment__student_id__in=target_ids,
            )
            revoked_student_ids = list(
                matching_qs.values_list("enrollment__student_id", flat=True)
            )
            deleted_count = matching_qs.delete()[0]

        if deleted_count > 0:
            invalidate_course_caches(course.id, institution_id=course.institution_id)
            AuditLogService.log(
                actor=user,
                action="attendance_clearance_revoked",
                target_type="Course",
                target_id=course.id,
                target_label=f"{course.name} ({len(revoked_student_ids)} clearance(s) revoked)",
                institution=course.institution,
                metadata={
                    "course_id": course.id,
                    "student_ids": revoked_student_ids[:50],
                    "revoked_count": len(revoked_student_ids),
                },
            )

        return Response(
            {
                "message": (
                    f"Revoked clearance for {len(revoked_student_ids)} student(s)."
                    if revoked_student_ids
                    else "No active clearances found for the selected student(s)."
                ),
                "revoked_count": len(revoked_student_ids),
                "revoked_student_ids": revoked_student_ids,
            },
            status=status.HTTP_200_OK,
        )
