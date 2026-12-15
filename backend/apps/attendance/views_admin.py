from rest_framework import viewsets, status, views
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from django.utils import timezone
from apps.accounts.permissions import IsAdminUser
from apps.attendance.models import AttendanceSession
from django_filters.rest_framework import DjangoFilterBackend
from .serializers_admin import SessionAdminSerializer
from shared.admin_scoping import scope_for_admin

class AdminSessionResetView(views.APIView):
    permission_classes = [IsAuthenticated, IsAdminUser]

    def post(self, request):
        session_id = request.data.get("session_id")
        if not session_id:
            return Response({"error": "session_id is required"}, status=status.HTTP_400_BAD_REQUEST)
        
        try:
            session = AttendanceSession.objects.get(id=session_id)
            if not request.user.is_superuser:
                if request.user.institution and session.course.institution != request.user.institution:
                    return Response({"error": "Permission denied"}, status=status.HTTP_403_FORBIDDEN)
                if request.user.department and session.course.department != request.user.department:
                    return Response({"error": "Permission denied"}, status=status.HTTP_403_FORBIDDEN)
            
            session.expiry_time = timezone.now()
            session.save()
            session.qr_tokens.all().update(expiry_time=timezone.now())
            # Clean up all attendance records associated with this session to fully reset it
            deleted_count, _ = session.records.all().delete()
            from apps.accounts.services.audit_service import AuditLogService
            AuditLogService.log(
                actor=request.user,
                action="session_force_reset",
                target_type="AttendanceSession",
                target_id=session.id,
                target_label=f"Session #{session.id} · {session.course.name}",
                institution=session.course.institution,
                metadata={"cleared_records": deleted_count},
            )
            return Response({"message": f"Session {session_id} has been reset successfully. All {deleted_count} marked records have been cleared."})
        except AttendanceSession.DoesNotExist:
            return Response({"error": "Session not found"}, status=status.HTTP_404_NOT_FOUND)

class AdminSessionViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated, IsAdminUser]
    serializer_class = SessionAdminSerializer
    filter_backends = [DjangoFilterBackend]
    filterset_fields = ["course"]

    def get_queryset(self):
        from django.db.models import Count
        queryset = AttendanceSession.objects.select_related("course").annotate(
            present_count=Count("records", distinct=True),
            enrolled_count=Count("course__enrollments", distinct=True),
        ).all().order_by("-start_time", "-id")
        queryset = scope_for_admin(
            self.request.user, 
            queryset,
            institution_field="course__institution",
            department_field="course__department"
        )
        return queryset

    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())
        page = self.paginate_queryset(queryset)
        items = list(page) if page is not None else list(queryset)

        # Batch-compute deterministic session numbers for all courses present on this page (eliminates N+1)
        course_ids = list({s.course_id for s in items})
        session_number_map = {}
        if course_ids:
            per_course_counter = {}
            for s_id, c_id in (
                AttendanceSession.objects.filter(course_id__in=course_ids)
                .order_by("course_id", "start_time", "id")
                .values_list("id", "course_id")
            ):
                next_num = per_course_counter.get(c_id, 0) + 1
                per_course_counter[c_id] = next_num
                session_number_map[s_id] = next_num

        ctx = self.get_serializer_context()
        ctx["session_number_map"] = session_number_map
        serializer = self.get_serializer(items, many=True, context=ctx)
        if page is not None:
            return self.get_paginated_response(serializer.data)
        return Response(serializer.data)
