"""
AttendanceReplicationService
============================
Single source of truth for replicating an attendance session into the same
course (e.g. Theory → Theory) or a linked course (e.g. Theory ↔ Lab).

All DB writes are wrapped in a single transaction — if anything fails,
nothing is persisted. Views are kept thin by delegating entirely here.
"""
from datetime import datetime, time, timedelta

from django.db import transaction
from django.db.models import Count
from django.utils import timezone

from apps.attendance.models import AttendanceRecord, AttendanceSession
from apps.attendance.session_numbers import build_course_session_number_map, get_course_session_number
from apps.courses.models import Course, CourseLink, Enrollment


class ReplicationError(Exception):
    """Raised when replication cannot proceed for a business-logic reason."""


class AttendanceReplicationService:

    VALID_STRATEGIES = ("ask", "skip", "create_new", "merge", "replace")

    @staticmethod
    @transaction.atomic
    def replicate(
        source_session_id: int,
        target_course_id: int,
        requesting_teacher,
        conflict_strategy: str = "ask",
        target_start_time: datetime | None = None,
        target_session_id: int | None = None,
    ) -> dict:
        """
        Replicate all present records from source_session into target_course.

        Replicated sessions are always persisted as completed (expiry_time in
        the past and is_replicated=True) so they never launch in the Live QR panel.

        Args:
            source_session_id:  PK of the session to copy from.
            target_course_id:   PK of the destination course (same or linked).
            requesting_teacher: The authenticated User (must teach both courses).
            conflict_strategy:  "ask" (or legacy "skip") — check for same-day
                                    sessions and prompt before mutating;
                                "create_new" — always create an additional session;
                                "merge" — add missing students into an existing session;
                                "replace" — replace an existing non-source session.
            target_start_time:  Optional datetime for the created session (defaults to now).
            target_session_id:  Optional PK of the existing session for merge/replace.

        Returns a dict with status details.
        Raises ReplicationError for any authorization or business-logic failure.
        """
        if conflict_strategy not in AttendanceReplicationService.VALID_STRATEGIES:
            raise ReplicationError(
                f"Unknown conflict_strategy '{conflict_strategy}'. "
                "Use 'ask', 'create_new', 'merge', or 'replace'."
            )

        # Normalize legacy "skip" strategy to "ask"
        normalized_strategy = "ask" if conflict_strategy == "skip" else conflict_strategy

        source_session = AttendanceReplicationService._get_authorized_session(
            source_session_id, requesting_teacher
        )
        target_course = AttendanceReplicationService._get_authorized_course(
            target_course_id, requesting_teacher
        )

        # Cross-course replication requires an admin-configured CourseLink;
        # same-course replication (e.g. Theory → Theory) is always permitted.
        if source_session.course_id != target_course.id:
            AttendanceReplicationService._assert_link_exists(
                source_session.course, target_course
            )

        resolved_start_time = AttendanceReplicationService._normalize_datetime(
            target_start_time
        )

        same_day_sessions = AttendanceReplicationService._find_same_day_sessions(
            target_course,
            resolved_start_time,
            exclude_session_id=source_session.id,
        )

        if normalized_strategy == "ask" and same_day_sessions:
            local_date = timezone.localtime(resolved_start_time).date().isoformat()
            num_map = build_course_session_number_map([target_course.id])
            return {
                "status": "conflict",
                "reason": "session_already_exists",
                "target_date": local_date,
                "existing_session_id": same_day_sessions[-1].id,
                "existing_sessions": [
                    {
                        "id": s.id,
                        "session_number": num_map.get(s.id),
                        "start_time": s.start_time.isoformat(),
                        "present_count": s.present_count,
                        "is_replicated": s.is_replicated,
                    }
                    for s in same_day_sessions
                ],
            }

        existing = None
        if normalized_strategy in ("merge", "replace"):
            existing = AttendanceReplicationService._resolve_existing_session(
                target_course=target_course,
                source_session=source_session,
                same_day_sessions=same_day_sessions,
                target_session_id=target_session_id,
            )

        now = timezone.now()
        # Clamp expiry_time strictly in the past so replicated sessions (even
        # future-dated ones) are always completed and never trigger Live QR.
        completed_expiry = min(resolved_start_time, now - timedelta(seconds=10))

        already_present_ids: set[int] = set()
        if normalized_strategy == "merge" and existing is not None:
            target_session = existing
            action_taken = "merged"
            already_present_ids = set(
                AttendanceRecord.objects.filter(session=target_session)
                .values_list("enrollment__student_id", flat=True)
            )
        else:
            if normalized_strategy == "replace" and existing is not None:
                existing.delete()  # cascades QRTokens and AttendanceRecords
                action_taken = "replaced"
            else:
                action_taken = "created"

            target_session = AttendanceSession.objects.create(
                course=target_course,
                start_time=resolved_start_time,
                expiry_time=completed_expiry,
                is_replicated=True,
                replicated_from=source_session,
            )

        # Build a lookup of students enrolled in the target course
        target_enrollments = {
            e.student_id: e
            for e in Enrollment.objects.filter(course=target_course, is_active=True)
        }

        records_to_create = []
        cloned = 0
        skipped_not_enrolled = 0
        skipped_already_present = 0

        source_records = source_session.records.select_related(
            "enrollment__student"
        ).all()

        for record in source_records:
            student_id = record.enrollment.student_id

            if student_id not in target_enrollments:
                skipped_not_enrolled += 1
                continue

            if student_id in already_present_ids:
                skipped_already_present += 1
                continue

            records_to_create.append(
                AttendanceRecord(
                    enrollment=target_enrollments[student_id],
                    session=target_session,
                    timestamp=record.timestamp,
                    sync_status="synced",
                )
            )
            cloned += 1

        if records_to_create:
            AttendanceRecord.objects.bulk_create(records_to_create)

        return {
            "status": "success",
            "action_taken": action_taken,
            "target_session_id": target_session.id,
            "target_session_number": get_course_session_number(target_session),
            "target_course_id": target_course.id,
            "target_course_name": target_course.name,
            "target_start_time": target_session.start_time.isoformat(),
            "records_cloned": cloned,
            "records_skipped_not_enrolled": skipped_not_enrolled,
            "records_skipped_already_present": skipped_already_present,
        }

    # ──────────────────────────────────────────────────────────────────────
    # Private helpers
    # ──────────────────────────────────────────────────────────────────────

    @staticmethod
    def _normalize_datetime(dt: datetime | None) -> datetime:
        if dt is None:
            return timezone.now()
        if timezone.is_naive(dt):
            return timezone.make_aware(dt, timezone.get_current_timezone())
        return dt

    @staticmethod
    def _get_authorized_session(session_id: int, teacher) -> AttendanceSession:
        try:
            return AttendanceSession.objects.select_related("course").get(
                id=session_id,
                course__course_instructors__instructor=teacher,
            )
        except AttendanceSession.DoesNotExist:
            raise ReplicationError(
                "Source session not found or you do not teach this course."
            )

    @staticmethod
    def _get_authorized_course(course_id: int, teacher) -> Course:
        try:
            return Course.objects.get(
                id=course_id,
                course_instructors__instructor=teacher,
            )
        except Course.DoesNotExist:
            raise ReplicationError(
                "Target course not found or you do not teach it."
            )

    @staticmethod
    def _assert_link_exists(source_course: Course, target_course: Course) -> None:
        """Bidirectional check — admin only needs to create one CourseLink per pair."""
        linked = CourseLink.objects.filter(
            source_course=source_course, target_course=target_course
        ).exists() or CourseLink.objects.filter(
            source_course=target_course, target_course=source_course
        ).exists()

        if not linked:
            raise ReplicationError(
                "No course link exists between these two courses. "
                "Ask your admin to create one in the admin panel."
            )

    @staticmethod
    def _find_same_day_sessions(
        course: Course,
        reference_time: datetime,
        exclude_session_id: int | None = None,
    ) -> list[AttendanceSession]:
        """Return sessions for this course on the same local calendar day."""
        current_tz = timezone.get_current_timezone()
        local_dt = timezone.localtime(reference_time, current_tz)
        day_start = timezone.make_aware(datetime.combine(local_dt.date(), time.min), current_tz)
        day_end = timezone.make_aware(datetime.combine(local_dt.date(), time.max), current_tz)

        qs = AttendanceSession.objects.filter(
            course=course,
            start_time__range=(day_start, day_end),
        )
        if exclude_session_id is not None:
            qs = qs.exclude(id=exclude_session_id)

        return list(
            qs.annotate(present_count=Count("records", distinct=True))
            .order_by("start_time")
        )

    @staticmethod
    def _resolve_existing_session(
        target_course: Course,
        source_session: AttendanceSession,
        same_day_sessions: list[AttendanceSession],
        target_session_id: int | None,
    ) -> AttendanceSession | None:
        if target_session_id is not None:
            if target_session_id == source_session.id:
                raise ReplicationError(
                    "Cannot merge into or replace the source session itself."
                )
            existing = AttendanceSession.objects.filter(
                id=target_session_id,
                course=target_course,
            ).first()
            if not existing:
                raise ReplicationError(
                    "Selected target session was not found for this course."
                )
            return existing

        return same_day_sessions[-1] if same_day_sessions else None
