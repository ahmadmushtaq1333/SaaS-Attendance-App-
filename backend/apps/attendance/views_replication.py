"""Thin view — all business logic lives in AttendanceReplicationService."""
from dateutil import parser as date_parser
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import IsTeacher
from apps.attendance.services.replication_service import (
    AttendanceReplicationService,
    ReplicationError,
)
from shared.cache_utils import invalidate_course_caches, invalidate_session_present_count


class ReplicateAttendanceView(APIView):
    permission_classes = [IsAuthenticated, IsTeacher]

    def post(self, request):
        source_session_id = request.data.get("source_session_id")
        target_course_id = request.data.get("target_course_id")
        conflict_strategy = request.data.get("conflict_strategy", "ask")
        raw_target_start_time = request.data.get("target_start_time")
        raw_target_session_id = request.data.get("target_session_id")

        if not source_session_id or not target_course_id:
            return Response(
                {"error": "source_session_id and target_course_id are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            parsed_source_id = int(source_session_id)
            parsed_course_id = int(target_course_id)
            parsed_target_session_id = (
                int(raw_target_session_id)
                if raw_target_session_id not in (None, "")
                else None
            )
        except (TypeError, ValueError):
            return Response(
                {"error": "source_session_id, target_course_id, and target_session_id must be integers."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        parsed_start_time = None
        if raw_target_start_time:
            try:
                parsed_start_time = date_parser.isoparse(str(raw_target_start_time))
            except (TypeError, ValueError):
                return Response(
                    {"error": "target_start_time must be a valid ISO-8601 datetime."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        try:
            result = AttendanceReplicationService.replicate(
                source_session_id=parsed_source_id,
                target_course_id=parsed_course_id,
                requesting_teacher=request.user,
                conflict_strategy=conflict_strategy,
                target_start_time=parsed_start_time,
                target_session_id=parsed_target_session_id,
            )
            if result.get("status") in ("conflict", "skipped"):
                http_status = status.HTTP_200_OK
            elif result.get("action_taken") == "merged":
                http_status = status.HTTP_200_OK
                invalidate_course_caches(parsed_course_id)
                if result.get("target_session_id"):
                    invalidate_session_present_count(result["target_session_id"])
            else:
                http_status = status.HTTP_201_CREATED
                invalidate_course_caches(parsed_course_id)
            return Response(result, status=http_status)

        except ReplicationError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception:
            return Response(
                {"error": "An unexpected error occurred. Please try again."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
