from datetime import datetime, time, timedelta
import math

from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import IsTeacher
from apps.accounts.registration_number import derive_registration_number
from apps.accounts.services.audit_service import AuditLogService
from apps.courses.models import Course, CourseInstructor, Enrollment
from shared.cache_utils import (
    attach_etag_headers,
    build_not_modified_response,
    build_weak_etag,
    get_epoch,
    invalidate_course_caches,
    invalidate_session_present_count,
    request_matches_etag,
)
from .models import AttendanceRecord, AttendanceSession, QRToken
from .session_numbers import build_course_session_number_map, get_course_session_number
from .qr_service import (
    FORCE_EXPIRE_OFFSET_SECONDS,
    build_qr_scan_url,
    cache_qr_token,
    invalidate_session_qr_cache,
)
from .serializers import AttendanceSessionListSerializer, AttendanceSessionSerializer


class AttendanceSessionDetailView(APIView):
    permission_classes = [IsAuthenticated, IsTeacher]

    def _get_session(self, request, pk):
        return AttendanceSession.objects.select_related("course", "course__institution").filter(
            id=pk,
            course__course_instructors__instructor=request.user,
        ).first()

    def patch(self, request, pk):
        session = self._get_session(request, pk)
        if not session:
            return Response({"error": "Session not found or permission denied"}, status=status.HTTP_404_NOT_FOUND)

        now = timezone.now()
        updated_fields = []
        ws_updates = {}

        if "topic" in request.data:
            session.topic = str(request.data.get("topic") or "").strip()[:255]
            updated_fields.append("topic")
            ws_updates["topic"] = session.topic

        if "is_paused" in request.data:
            paused = bool(request.data.get("is_paused"))
            if paused != session.is_paused:
                session.is_paused = paused
                updated_fields.append("is_paused")
                ws_updates["is_paused"] = paused
                if paused:
                    session.qr_tokens.filter(expiry_time__gt=now).update(
                        expiry_time=now - timedelta(seconds=FORCE_EXPIRE_OFFSET_SECONDS)
                    )

        extend_minutes = request.data.get("extend_minutes")
        if extend_minutes is not None:
            if session.is_replicated:
                return Response({"error": "Replicated sessions cannot be extended."}, status=status.HTTP_400_BAD_REQUEST)
            try:
                mins = int(extend_minutes)
            except (TypeError, ValueError):
                return Response({"error": "extend_minutes must be an integer."}, status=status.HTTP_400_BAD_REQUEST)
            mins = max(1, min(mins, 120))
            base_time = max(now, session.expiry_time)
            session.expiry_time = base_time + timedelta(minutes=mins)
            updated_fields.append("expiry_time")
            ws_updates["expiry_time"] = session.expiry_time.isoformat()

            sess_num = get_course_session_number(session)
            AuditLogService.log(
                actor=request.user,
                action="session_extended",
                target_type="AttendanceSession",
                target_id=session.id,
                target_label=f"{session.course.name} · Session {sess_num} (+{mins}m)",
                institution=session.course.institution,
                metadata={
                    "extend_minutes": mins,
                    "new_expiry": session.expiry_time.isoformat(),
                    "session_number": sess_num,
                    "global_session_id": session.id,
                },
            )

        if updated_fields:
            session.save(update_fields=updated_fields)
            invalidate_session_qr_cache(session.id)
            invalidate_course_caches(session.course_id, institution_id=session.course.institution_id)
            try:
                from .services.websocket_service import broadcast_session_updated
                broadcast_session_updated(session.id, ws_updates)
            except Exception:
                pass

        skip_image = request.query_params.get("lightweight", "0").lower() in ("1", "true")
        return Response(AttendanceSessionSerializer(session, context={"lightweight": skip_image}).data)

    def delete(self, request, pk):
        session = self._get_session(request, pk)
        if not session:
            return Response({"error": "Session not found or permission denied"}, status=status.HTTP_404_NOT_FOUND)

        now = timezone.now()
        was_live = not session.is_replicated and session.expiry_time and session.expiry_time > now
        # Compute subject-POV session number BEFORE soft-deleting so it matches active chronological order
        sess_num = get_course_session_number(session)
        session.deleted_at = now
        if session.expiry_time and session.expiry_time > now:
            session.expiry_time = now - timedelta(seconds=FORCE_EXPIRE_OFFSET_SECONDS)
        session.save(update_fields=["deleted_at", "expiry_time"])
        session.qr_tokens.filter(expiry_time__gt=now).update(
            expiry_time=now - timedelta(seconds=FORCE_EXPIRE_OFFSET_SECONDS)
        )
        invalidate_session_qr_cache(session.id)
        invalidate_session_present_count(session.id)
        invalidate_course_caches(session.course_id, institution_id=session.course.institution_id)

        AuditLogService.log(
            actor=request.user,
            action="session_deleted",
            target_type="AttendanceSession",
            target_id=session.id,
            target_label=f"{session.course.name} · Session {sess_num}",
            institution=session.course.institution,
            metadata={
                "topic": session.topic,
                "start_time": session.start_time.isoformat(),
                "session_number": sess_num,
                "global_session_id": session.id,
            },
        )

        if was_live:
            try:
                from .services.websocket_service import broadcast_session_stopped
                broadcast_session_stopped(session.id)
            except Exception:
                pass

        return Response({"message": "Session deleted.", "id": session.id, "can_undo": True}, status=status.HTTP_200_OK)


class AttendanceSessionRestoreView(APIView):
    permission_classes = [IsAuthenticated, IsTeacher]

    def post(self, request, pk):
        session = AttendanceSession.all_objects.select_related("course", "course__institution").filter(
            id=pk,
            course__course_instructors__instructor=request.user,
            deleted_at__isnull=False,
        ).first()
        if not session:
            return Response({"error": "Deleted session not found or permission denied"}, status=status.HTTP_404_NOT_FOUND)

        session.deleted_at = None
        session.save(update_fields=["deleted_at"])
        invalidate_session_qr_cache(session.id)
        invalidate_session_present_count(session.id)
        invalidate_course_caches(session.course_id, institution_id=session.course.institution_id)

        sess_num = get_course_session_number(session)
        AuditLogService.log(
            actor=request.user,
            action="session_restored",
            target_type="AttendanceSession",
            target_id=session.id,
            target_label=f"{session.course.name} · Session {sess_num}",
            institution=session.course.institution,
            metadata={"session_number": sess_num, "global_session_id": session.id},
        )

        return Response({
            "message": "Session restored successfully.",
            "session": AttendanceSessionListSerializer(
                session, context={"session_number_map": {session.id: sess_num}}
            ).data,
        })


class AttendanceSessionRosterView(APIView):
    """Lightweight live roster endpoint for real-time presentation & fallback polling."""

    permission_classes = [IsAuthenticated, IsTeacher]

    def get(self, request, pk):
        session = AttendanceSession.objects.select_related("course").filter(
            id=pk,
            course__course_instructors__instructor=request.user,
        ).first()
        if not session:
            return Response({"error": "Session not found"}, status=status.HTTP_404_NOT_FOUND)

        # Conditional ETag support: 0-byte 304 Not Modified on slow-3G roster safety polls
        course_epoch = get_epoch(f"course:{session.course_id}")
        roster_etag = build_weak_etag(
            f"roster:{session.id}:{course_epoch}:{session.is_paused}:{session.topic}:{session.expiry_time.isoformat()}"
        )
        if request_matches_etag(request, roster_etag):
            return build_not_modified_response(roster_etag)

        enrollments = list(
            Enrollment.objects.filter(course=session.course, is_active=True)
            .select_related("student")
            .order_by("student__email")
        )
        records_by_enr = {
            r.enrollment_id: r
            for r in AttendanceRecord.objects.filter(session=session).only("enrollment_id", "timestamp", "sync_status")
        }

        students = []
        present_count = 0
        for enr in enrollments:
            st = enr.student
            rec = records_by_enr.get(enr.id)
            is_present = rec is not None
            if is_present:
                present_count += 1
            reg_no = st.registration_number or derive_registration_number(st.email)
            students.append({
                "id": st.id,
                "email": st.email,
                "full_name": st.full_name,
                "registration_number": reg_no,
                "is_present": is_present,
                "marked_at": rec.timestamp.isoformat() if rec else None,
                "sync_status": rec.sync_status if rec else None,
            })

        resp = Response({
            "session_id": session.id,
            "session_number": get_course_session_number(session),
            "course_id": session.course_id,
            "course_name": session.course.name,
            "topic": session.topic,
            "is_paused": session.is_paused,
            "start_time": session.start_time.isoformat(),
            "expiry_time": session.expiry_time.isoformat(),
            "present_count": present_count,
            "total_enrolled": len(students),
            "students": students,
        })
        return attach_etag_headers(resp, roster_etag)


class AttendanceSessionCreateView(APIView):
    permission_classes = [IsAuthenticated, IsTeacher]

    def get(self, request):
        teacher_course_ids = list(
            CourseInstructor.objects.filter(instructor=request.user).values_list("course_id", flat=True)
        )

        page_param = request.query_params.get("page")
        if not teacher_course_ids:
            if page_param is not None:
                try:
                    page = max(1, int(page_param))
                except (TypeError, ValueError):
                    page = 1
                try:
                    page_size = max(1, min(100, int(request.query_params.get("page_size", 15))))
                except (TypeError, ValueError):
                    page_size = 15
                return Response({
                    "count": 0,
                    "page": page,
                    "page_size": page_size,
                    "total_pages": 1,
                    "results": [],
                })
            return Response([])

        # Filter strictly by pre-resolved teacher_course_ids (no course_instructors JOIN or DISTINCT needed)
        filtered_qs = AttendanceSession.objects.filter(course_id__in=teacher_course_ids)

        course_param = request.query_params.get("course")
        if course_param:
            try:
                parsed_course_id = int(course_param)
            except (TypeError, ValueError):
                parsed_course_id = None
            if parsed_course_id is not None:
                filtered_qs = filtered_qs.filter(course_id=parsed_course_id)

        active_param = request.query_params.get("active", "").lower()
        if active_param in ("1", "true"):
            filtered_qs = filtered_qs.filter(is_replicated=False, expiry_time__gt=timezone.now())

        current_tz = timezone.get_current_timezone()
        date_from = request.query_params.get("date_from")
        if date_from:
            try:
                d_from = datetime.strptime(date_from, "%Y-%m-%d").date()
                start_dt = timezone.make_aware(datetime.combine(d_from, time.min), current_tz)
                filtered_qs = filtered_qs.filter(start_time__gte=start_dt)
            except ValueError:
                pass

        date_to = request.query_params.get("date_to")
        if date_to:
            try:
                d_to = datetime.strptime(date_to, "%Y-%m-%d").date()
                end_dt = timezone.make_aware(datetime.combine(d_to, time.max), current_tz)
                filtered_qs = filtered_qs.filter(start_time__lte=end_dt)
            except ValueError:
                pass

        search_q = (request.query_params.get("search") or "").strip()
        if search_q:
            filtered_qs = filtered_qs.filter(Q(course__name__icontains=search_q) | Q(topic__icontains=search_q))

        ordered_qs = filtered_qs.order_by("-start_time", "-id")

        def _hydrate_items(page_items):
            if not page_items:
                return [], {}
            item_ids = [s.id for s in page_items]
            page_course_ids = list({s.course_id for s in page_items})

            # Present counts only for returned sessions (1 flat aggregate query)
            present_count_map = dict(
                AttendanceRecord.objects.filter(session_id__in=item_ids)
                .values("session_id")
                .annotate(cnt=Count("id"))
                .values_list("session_id", "cnt")
            )
            for s in page_items:
                s.present_count = present_count_map.get(s.id, 0)

            # Enrolled counts only for courses on this page (1 flat aggregate query)
            enrolled_count_map = dict(
                Enrollment.objects.filter(course_id__in=page_course_ids, is_active=True)
                .values("course_id")
                .annotate(cnt=Count("student_id", distinct=True))
                .values_list("course_id", "cnt")
            )

            # True chronological session numbers only for courses on this page
            session_number_map = build_course_session_number_map(page_course_ids)

            return page_items, {
                "session_number_map": session_number_map,
                "enrolled_count_map": enrolled_count_map,
            }

        if page_param is not None:
            try:
                page = max(1, int(page_param))
            except (TypeError, ValueError):
                page = 1
            try:
                page_size = max(1, min(100, int(request.query_params.get("page_size", 15))))
            except (TypeError, ValueError):
                page_size = 15

            # Count directly on the un-annotated queryset (fast, exact, no GROUP BY subquery)
            total_count = filtered_qs.count()
            total_pages = max(1, math.ceil(total_count / page_size))
            offset = (page - 1) * page_size
            items = list(ordered_qs.select_related("course")[offset: offset + page_size])
            items, serializer_ctx = _hydrate_items(items)
            serializer = AttendanceSessionListSerializer(items, many=True, context=serializer_ctx)
            return Response({
                "count": total_count,
                "page": page,
                "page_size": page_size,
                "total_pages": total_pages,
                "results": serializer.data,
            })

        limit_param = request.query_params.get("limit")
        if limit_param:
            try:
                limit = max(1, min(200, int(limit_param)))
                ordered_qs = ordered_qs[:limit]
            except (TypeError, ValueError):
                pass

        items = list(ordered_qs.select_related("course"))
        items, serializer_ctx = _hydrate_items(items)
        serializer = AttendanceSessionListSerializer(items, many=True, context=serializer_ctx)
        return Response(serializer.data)

    def post(self, request):
        course_id = request.data.get("course_id")
        duration_minutes = request.data.get("duration_minutes", 60)
        topic = str(request.data.get("topic") or "").strip()[:255]

        try:
            duration_minutes = int(duration_minutes)
        except (ValueError, TypeError):
            duration_minutes = 60
        duration_minutes = max(1, min(duration_minutes, 480))

        if not course_id:
            return Response({"error": "course_id is required"}, status=status.HTTP_400_BAD_REQUEST)

        now = timezone.now()
        with transaction.atomic():
            try:
                course = Course.objects.select_for_update().get(
                    id=course_id,
                    course_instructors__instructor=request.user,
                )
            except Course.DoesNotExist:
                return Response(
                    {"error": "Course not found or you are not the teacher"},
                    status=status.HTTP_404_NOT_FOUND,
                )

            existing_live = (
                AttendanceSession.objects.filter(
                    course=course,
                    is_replicated=False,
                    expiry_time__gt=now,
                )
                .order_by("-start_time")
                .first()
            )
            if existing_live:
                return Response(
                    {
                        "error": "An attendance session is already active for this course.",
                        "session": AttendanceSessionSerializer(existing_live).data,
                    },
                    status=status.HTTP_409_CONFLICT,
                )

            session = AttendanceSession.objects.create(
                course=course,
                topic=topic,
                expiry_time=now + timedelta(minutes=duration_minutes),
            )
            initial_token = QRToken.objects.create(
                session=session,
                expiry_time=now + timedelta(seconds=10),
            )

        cache_qr_token(initial_token, session, interval=10)
        invalidate_course_caches(course.id, institution_id=course.institution_id)
        skip_image = request.query_params.get("lightweight", "0").lower() in ("1", "true")
        serializer = AttendanceSessionSerializer(session, context={"lightweight": skip_image})
        return Response(serializer.data, status=status.HTTP_201_CREATED)


class AttendanceSessionQRView(APIView):
    permission_classes = [IsAuthenticated, IsTeacher]

    def get(self, request, pk):
        try:
            session = AttendanceSession.objects.select_related("course").get(
                id=pk, course__course_instructors__instructor=request.user
            )
        except AttendanceSession.DoesNotExist:
            return Response({"error": "Session not found"}, status=status.HTTP_404_NOT_FOUND)

        now = timezone.now()
        if session.is_replicated or (session.expiry_time and session.expiry_time <= now):
            return Response({
                "id": session.id,
                "token_uuid": None,
                "scan_url": None,
                "qr_code": None,
                "token_expires_at": None,
                "is_paused": session.is_paused,
                "session_expired": True,
                "expiry_time": session.expiry_time.isoformat() if session.expiry_time else None,
            })

        if session.is_paused:
            return Response({
                "id": session.id,
                "token_uuid": None,
                "scan_url": None,
                "qr_code": None,
                "token_expires_at": None,
                "is_paused": True,
                "session_expired": False,
                "expiry_time": session.expiry_time.isoformat() if session.expiry_time else None,
            })

        from .qr_service import get_or_create_active_token, generate_qr_data_uri
        try:
            interval = int(request.query_params.get("interval", 10))
            if interval not in (5, 10):
                interval = 10
        except (ValueError, TypeError):
            interval = 10

        force = request.query_params.get("force", "0").lower() in ("1", "true")
        token = get_or_create_active_token(session, interval=interval, force=force)
        token_uuid_str = str(token.token_uuid)
        scan_url = build_qr_scan_url(token_uuid_str)

        skip_image = request.query_params.get("lightweight", "0").lower() in ("1", "true")
        qr_code = None if skip_image else generate_qr_data_uri(token.token_uuid, scan_url=scan_url)
        seconds_remaining = max(1, min(interval, int((token.expiry_time - now).total_seconds())))

        return Response({
            "id": session.id,
            "token_uuid": token_uuid_str,
            "scan_url": scan_url,
            "qr_code": qr_code,
            "token_expires_at": token.expiry_time.isoformat(),
            "expires_in": seconds_remaining,
            "rotation_interval": interval,
            "is_paused": False,
            "session_expired": False,
            "expiry_time": session.expiry_time.isoformat() if session.expiry_time else None,
        })


class AttendanceSessionStopView(APIView):
    permission_classes = [IsAuthenticated, IsTeacher]

    def post(self, request, pk):
        try:
            session = AttendanceSession.objects.select_related("course", "course__institution").get(
                id=pk, course__course_instructors__instructor=request.user
            )
        except AttendanceSession.DoesNotExist:
            return Response({"error": "Session not found"}, status=status.HTTP_404_NOT_FOUND)

        now = timezone.now()
        session.expiry_time = now - timedelta(seconds=FORCE_EXPIRE_OFFSET_SECONDS)
        session.save(update_fields=["expiry_time"])

        session.qr_tokens.all().update(expiry_time=now - timedelta(seconds=FORCE_EXPIRE_OFFSET_SECONDS))
        invalidate_session_qr_cache(session.id)
        invalidate_course_caches(session.course_id, institution_id=session.course.institution_id)

        sess_num = get_course_session_number(session)
        AuditLogService.log(
            actor=request.user,
            action="session_stopped",
            target_type="AttendanceSession",
            target_id=session.id,
            target_label=f"{session.course.name} · Session {sess_num}",
            institution=session.course.institution,
            metadata={"session_number": sess_num, "global_session_id": session.id},
        )

        try:
            from .services.websocket_service import broadcast_session_stopped
            broadcast_session_stopped(session.id)
        except Exception:
            pass

        return Response({"message": "Session terminated successfully."})
