from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models.audit import AdminAuditLog
from apps.accounts.permissions import IsTeacher
from apps.attendance.models import AttendanceSession


class TeacherActivityView(APIView):
    """Returns recent audit activity performed by the authenticated teacher."""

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

        # Check which deleted sessions are still soft-deleted and restorable
        deleted_session_ids = [
            log.target_id
            for log in logs
            if log.action == "session_deleted" and log.target_id is not None
        ]
        restorable_ids = set(
            AttendanceSession.all_objects.filter(
                id__in=deleted_session_ids,
                deleted_at__isnull=False,
                course__course_instructors__instructor=request.user,
            ).values_list("id", flat=True)
        )

        items = [
            {
                "id": log.id,
                "action": log.action,
                "action_label": log.get_action_display(),
                "target_type": log.target_type,
                "target_id": log.target_id,
                "target_label": log.target_label,
                "metadata": log.metadata,
                "created_at": log.created_at.isoformat(),
                "can_restore": log.action == "session_deleted" and log.target_id in restorable_ids,
            }
            for log in logs
        ]

        return Response({"items": items})
