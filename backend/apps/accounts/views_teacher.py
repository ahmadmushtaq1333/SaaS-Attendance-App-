import re

from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models.audit import AdminAuditLog
from apps.accounts.permissions import IsTeacher
from apps.attendance.models import AttendanceSession
from apps.attendance.session_numbers import build_course_session_number_map_including_deleted

LEGACY_SESSION_REF_RE = re.compile(r"Session #(\d+)")


class TeacherActivityView(APIView):
    """Returns recent audit activity performed by the authenticated teacher with subject-POV session numbers."""

    permission_classes = [IsAuthenticated, IsTeacher]

    def get(self, request):
        try:
            limit = max(1, min(100, int(request.query_params.get("limit", 40))))
        except (TypeError, ValueError):
            limit = 40

        logs = list(
            AdminAuditLog.objects.filter(actor=request.user)
            .order_by("-created_at", "-id")[:limit]
        )

        # Collect session IDs referenced by deleted or legacy "Session #<id>" audit labels
        deleted_session_ids = [
            log.target_id
            for log in logs
            if log.action == "session_deleted" and log.target_id is not None
        ]
        legacy_session_ids = set()
        for log in logs:
            if log.target_type == "AttendanceSession" and log.target_id is not None:
                legacy_session_ids.add(log.target_id)
            if log.target_label:
                for m in LEGACY_SESSION_REF_RE.finditer(log.target_label):
                    legacy_session_ids.add(int(m.group(1)))

        restorable_ids = set()
        if deleted_session_ids:
            restorable_ids = set(
                AttendanceSession.all_objects.filter(
                    id__in=deleted_session_ids,
                    deleted_at__isnull=False,
                    course__course_instructors__instructor=request.user,
                ).values_list("id", flat=True)
            )

        # Resolve subject-POV session numbers for any legacy "Session #<global_id>" entries (2 flat queries)
        session_number_map = {}
        if legacy_session_ids:
            ref_course_ids = list(
                AttendanceSession.all_objects.filter(id__in=legacy_session_ids)
                .values_list("course_id", flat=True)
                .distinct()
            )
            if ref_course_ids:
                session_number_map = build_course_session_number_map_including_deleted(ref_course_ids)

        def _format_target_label(log):
            label = log.target_label or ""
            if not label:
                return label

            # Replace legacy "Session #<global_id>" with subject-POV "Session <N>" without altering DB
            def _repl(match):
                global_id = int(match.group(1))
                subj_num = session_number_map.get(global_id)
                return f"Session {subj_num}" if subj_num else match.group(0)

            return LEGACY_SESSION_REF_RE.sub(_repl, label)

        items = [
            {
                "id": log.id,
                "action": log.action,
                "action_label": log.get_action_display(),
                "target_type": log.target_type,
                "target_id": log.target_id,
                "target_label": _format_target_label(log),
                "metadata": log.metadata,
                "created_at": log.created_at.isoformat(),
                "can_restore": log.action == "session_deleted" and log.target_id in restorable_ids,
            }
            for log in logs
        ]

        return Response({"items": items})
