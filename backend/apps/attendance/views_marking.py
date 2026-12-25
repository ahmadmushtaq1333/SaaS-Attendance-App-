from datetime import timedelta
import uuid

from dateutil import parser as date_parser
from django.core.exceptions import ValidationError
from django.db import IntegrityError
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import IsStudent
from apps.courses.models import Enrollment
from shared.cache_utils import (
    invalidate_course_caches,
    invalidate_session_present_count,
    safe_cache_add,
    safe_cache_get,
    safe_cache_incr,
    safe_cache_set,
)
from .models import AttendanceRecord, AttendanceSession, QRToken
from .qr_service import cache_qr_token, extract_token_uuid, get_cached_qr_validation
from .serializers import AttendanceRecordSerializer

# Grace window (seconds) to absorb network latency around QR rotation.
# Native camera launches take a few extra seconds (camera -> browser/app handoff),
# while force-rotate/pause/stop/delete offset is 15s (> 10s) for 0-ms invalidation.
QR_GRACE_SECONDS = 5
NATIVE_CAMERA_GRACE_SECONDS = 10

ENROLLED_COUNT_TTL_SECONDS = 60
PRESENT_COUNT_TTL_SECONDS = 30


def _get_cached_enrolled_count(course_id: int) -> int:
    key = f"course:enrolled_count:{course_id}"
    cached = safe_cache_get(key)
    if isinstance(cached, int):
        return cached
    count = Enrollment.objects.filter(course_id=course_id, is_active=True).count()
    safe_cache_set(key, count, timeout=ENROLLED_COUNT_TTL_SECONDS)
    return count


def _increment_or_seed_present_count(session_id: int) -> int:
    """
    Race-free live present counter for WebSocket broadcasts during 200+ student scan bursts.
    If already cached, increments atomically in Redis (0 DB queries).
    On cold cache (right after our AttendanceRecord insert), queries exact DB count and seeds
    atomically with cache.add() so concurrent first-scans never drift.
    """
    key = f"session:present_count:{session_id}"
    incremented = safe_cache_incr(key, 1)
    if incremented is not None:
        return int(incremented)
    db_count = AttendanceRecord.objects.filter(session_id=session_id).count()
    safe_cache_add(key, db_count, timeout=PRESENT_COUNT_TTL_SECONDS)
    return db_count


class MarkAttendanceView(APIView):
    permission_classes = [IsAuthenticated, IsStudent]

    def post(self, request):
        raw_token = request.data.get("token_uuid")
        if not raw_token:
            return Response({"error": "token_uuid is required"}, status=status.HTTP_400_BAD_REQUEST)

        # Accept either a bare UUID or a full universal/deep-link scan URL (?t=<uuid>)
        normalized_uuid = extract_token_uuid(raw_token)
        if not normalized_uuid:
            return Response({"error": "Invalid QR code token"}, status=status.HTTP_400_BAD_REQUEST)

        scan_source = str(request.data.get("source") or "in_app").strip().lower()
        effective_grace = NATIVE_CAMERA_GRACE_SECONDS if scan_source == "native_camera" else QR_GRACE_SECONDS

        now = timezone.now()
        now_ts = now.timestamp()

        # ── Fast path: Redis-cached QR token & live session security state ────
        cached_pair = get_cached_qr_validation(normalized_uuid)
        if cached_pair is not None:
            token_meta, session_state = cached_pair
            session_id = session_state["session_id"]
            course_id = session_state["course_id"]
            course_name = session_state.get("course_name", "")
            session_topic = session_state.get("topic", "")
            institution_id = session_state.get("institution_id")
            is_deleted = bool(session_state.get("deleted"))
            is_paused = bool(session_state.get("is_paused"))
            token_exp_ts = float(token_meta["expiry_ts"])
            session_exp_ts = float(session_state["expiry_ts"])
        else:
            # Cold-cache / Redis-fallback path: authoritative MySQL lookup
            try:
                token = QRToken.objects.select_related("session__course").get(token_uuid=normalized_uuid)
            except (QRToken.DoesNotExist, ValueError, ValidationError):
                return Response({"error": "Invalid QR code token"}, status=status.HTTP_400_BAD_REQUEST)

            session = token.session
            session_id = session.id
            course_id = session.course_id
            course_name = session.course.name if session.course else ""
            session_topic = str(getattr(session, "topic", "") or "")
            institution_id = session.course.institution_id if session.course else None
            is_deleted = session.deleted_at is not None
            is_paused = bool(session.is_paused)
            token_exp_ts = token.expiry_time.timestamp()
            session_exp_ts = session.expiry_time.timestamp()

            # Warm Redis for subsequent students scanning the same rotating QR code
            if not is_deleted and not is_paused and session_exp_ts > now_ts:
                cache_qr_token(token, session)

        # Expiry & security checks (identical semantics on Redis hit or DB miss)
        if is_deleted:
            return Response({"error": "This attendance session is no longer active."}, status=status.HTTP_400_BAD_REQUEST)
        if is_paused:
            return Response({"error": "Scanning is temporarily paused by your instructor."}, status=status.HTTP_400_BAD_REQUEST)
        if (token_exp_ts + effective_grace) < now_ts:
            return Response(
                {
                    "error": "QR code expired — please scan the latest code.",
                    "code": "TOKEN_EXPIRED",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        if session_exp_ts < now_ts:
            return Response({"error": "This attendance session has ended."}, status=status.HTTP_400_BAD_REQUEST)

        # Enrollment check (only fetch needed columns to minimize scan stampede load)
        try:
            enrollment = Enrollment.objects.only("id", "course_id", "student_id").get(
                student=request.user, course_id=course_id, is_active=True
            )
        except Enrollment.DoesNotExist:
            return Response({"error": "You are not enrolled in this course."}, status=status.HTTP_400_BAD_REQUEST)

        # Duplicate check — return 200 with already_recorded flag and explicit warning message
        if AttendanceRecord.objects.filter(enrollment_id=enrollment.id, session_id=session_id).exists():
            return Response(
                {
                    "already_recorded": True,
                    "course_id": course_id,
                    "course_name": course_name,
                    "session_topic": session_topic,
                    "message": "You have already marked attendance for this session. Duplicate scans are not allowed.",
                },
                status=status.HTTP_200_OK,
            )

        # Lightweight in-memory session stub satisfies AttendanceRecord.clean() with 0 extra DB queries
        session_stub = AttendanceSession(id=session_id, course_id=course_id)

        # Create record (handle concurrent double-tap race cleanly via IntegrityError)
        try:
            record = AttendanceRecord.objects.create(
                enrollment=enrollment,
                session=session_stub,
                timestamp=now,
                sync_status="synced",
            )
        except IntegrityError:
            return Response(
                {
                    "already_recorded": True,
                    "course_id": course_id,
                    "course_name": course_name,
                    "session_topic": session_topic,
                    "message": "You have already marked attendance for this session. Duplicate scans are not allowed.",
                },
                status=status.HTTP_200_OK,
            )

        # Invalidate scoped dashboard/report caches so teachers & admins see fresh counts immediately
        invalidate_course_caches(course_id, institution_id=institution_id)

        # Broadcast live attendance event via WebSocket using Redis-accelerated counts
        try:
            from .services.websocket_service import broadcast_attendance_marked
            present_count = _increment_or_seed_present_count(session_id)
            total_enrolled = _get_cached_enrolled_count(course_id)
            broadcast_attendance_marked(session_id, request.user, record, present_count, total_enrolled)
        except Exception:
            pass

        serializer = AttendanceRecordSerializer(record)
        payload = dict(serializer.data)
        payload["course_id"] = course_id
        payload["course_name"] = course_name
        payload["session_topic"] = session_topic
        return Response(payload, status=status.HTTP_201_CREATED)


class SyncAttendanceView(APIView):
    """
    Batched O(1)-query offline attendance sync endpoint (optimized for slow/spotty 3G).
    POST /api/attendance/sync/
    """
    permission_classes = [IsAuthenticated, IsStudent]

    def post(self, request):
        records = request.data.get("records")
        if not isinstance(records, list):
            return Response({"error": "records must be a list"}, status=status.HTTP_400_BAD_REQUEST)

        success_count = 0
        skipped_count = 0
        errors = []

        # Step 1: Parse timestamps and UUIDs locally in Python before touching DB
        parsed_items = []
        valid_uuids = set()
        for index, item in enumerate(records):
            if not isinstance(item, dict):
                errors.append({"index": index, "error": "Invalid record payload"})
                continue
            token_uuid = item.get("token_uuid")
            timestamp_str = item.get("timestamp")
            if not token_uuid or not timestamp_str:
                errors.append({"index": index, "error": "token_uuid and timestamp are required"})
                continue

            try:
                timestamp = date_parser.parse(timestamp_str)
                if timezone.is_naive(timestamp):
                    timestamp = timezone.make_aware(timestamp)
            except Exception:
                errors.append({"index": index, "error": f"Invalid timestamp format: {timestamp_str}"})
                continue

            norm_uuid = extract_token_uuid(token_uuid)
            if not norm_uuid:
                errors.append({"index": index, "token_uuid": token_uuid, "error": "Invalid QR code token"})
                continue

            valid_uuids.add(norm_uuid)
            parsed_items.append((index, token_uuid, norm_uuid, timestamp))

        if not parsed_items:
            return Response(
                {"success_count": 0, "skipped_count": 0, "errors": errors},
                status=status.HTTP_200_OK,
            )

        # Step 2: 3 flat batch queries instead of 3*N loop queries
        tokens_by_uuid = {
            str(t.token_uuid): t
            for t in QRToken.objects.select_related("session__course").filter(token_uuid__in=valid_uuids)
        }
        matched_course_ids = {t.session.course_id for t in tokens_by_uuid.values()}
        matched_session_ids = {t.session_id for t in tokens_by_uuid.values()}

        enrollments_by_course = {
            e.course_id: e
            for e in Enrollment.objects.only("id", "course_id", "student_id").filter(
                student=request.user, course_id__in=matched_course_ids, is_active=True
            )
        }
        enrollment_ids = [e.id for e in enrollments_by_course.values()]
        existing_pairs = set(
            AttendanceRecord.objects.filter(
                enrollment_id__in=enrollment_ids,
                session_id__in=matched_session_ids,
            ).values_list("enrollment_id", "session_id")
        ) if enrollment_ids and matched_session_ids else set()

        touched_courses = {}
        touched_sessions = set()

        for index, raw_uuid, norm_uuid, timestamp in parsed_items:
            token = tokens_by_uuid.get(norm_uuid)
            if not token:
                errors.append({"index": index, "token_uuid": raw_uuid, "error": "Invalid QR code token"})
                continue

            session = token.session
            enrollment = enrollments_by_course.get(session.course_id)
            if not enrollment:
                errors.append({"index": index, "token_uuid": raw_uuid, "error": "Student not enrolled"})
                continue

            # A7-S1 & A7-S2: Decouple token rotation from session acceptance window (60s clock skew)
            session_grace = session.expiry_time + timedelta(seconds=60)
            if timestamp > session_grace:
                errors.append({"index": index, "token_uuid": raw_uuid, "error": "Attendance session had ended at the time of scan"})
                continue

            if timestamp < (session.start_time - timedelta(seconds=60)):
                errors.append({"index": index, "token_uuid": raw_uuid, "error": "Scan timestamp is prior to session start time"})
                continue

            pair = (enrollment.id, session.id)
            if pair in existing_pairs:
                skipped_count += 1
                continue

            try:
                AttendanceRecord.objects.create(
                    enrollment=enrollment,
                    session=session,
                    timestamp=timestamp,
                    sync_status="synced",
                )
                existing_pairs.add(pair)
                success_count += 1
                touched_courses[session.course_id] = session.course.institution_id if session.course else None
                touched_sessions.add(session.id)
            except IntegrityError:
                skipped_count += 1

        for sid in touched_sessions:
            invalidate_session_present_count(sid)
        for cid, inst_id in touched_courses.items():
            invalidate_course_caches(cid, institution_id=inst_id)

        return Response(
            {
                "success_count": success_count,
                "skipped_count": skipped_count,
                "errors": errors,
            },
            status=status.HTTP_200_OK,
        )
