"""
Subject-POV chronological session numbering helpers.
Single source of truth for per-course 1..N numbering shown to teachers & students,
while admins continue seeing global AttendanceSession.id (#ID).
"""
from django.db.models import Q

from apps.attendance.models import AttendanceSession


def get_course_session_number(session, *, include_deleted: bool = False) -> int:
    """
    Returns the deterministic 1-indexed chronological position of `session` within its course.
    Tie-breaks equal start_time values by `id` for exact parity across every endpoint.
    """
    manager = AttendanceSession.all_objects if include_deleted else AttendanceSession.objects
    count = manager.filter(
        course_id=session.course_id,
    ).filter(
        Q(start_time__lt=session.start_time) | Q(start_time=session.start_time, id__lte=session.id)
    ).count()
    return max(1, count)


def build_course_session_number_map(course_ids) -> dict[int, int]:
    """
    Single flat query returning {session_id: subject_session_number} for all active
    (non-deleted) sessions belonging to `course_ids`.
    """
    ids = list({int(cid) for cid in course_ids if cid is not None})
    if not ids:
        return {}
    num_map: dict[int, int] = {}
    per_course_counter: dict[int, int] = {}
    for s_id, c_id in (
        AttendanceSession.objects.filter(course_id__in=ids)
        .order_by("course_id", "start_time", "id")
        .values_list("id", "course_id")
    ):
        next_num = per_course_counter.get(c_id, 0) + 1
        per_course_counter[c_id] = next_num
        num_map[s_id] = next_num
    return num_map


def build_course_session_number_map_including_deleted(course_ids) -> dict[int, int]:
    """
    Builds a session-number map including soft-deleted sessions so historical/legacy
    audit logs in the Teacher Activity & Recovery Log can always resolve a subject-POV label.
    Active sessions retain exact active chronological numbers; deleted sessions fall back
    to their all-sessions chronological position.
    """
    ids = list({int(cid) for cid in course_ids if cid is not None})
    if not ids:
        return {}

    num_map: dict[int, int] = {}
    active_counter: dict[int, int] = {}
    all_counter: dict[int, int] = {}
    for s_id, c_id, deleted_at in (
        AttendanceSession.all_objects.filter(course_id__in=ids)
        .order_by("course_id", "start_time", "id")
        .values_list("id", "course_id", "deleted_at")
    ):
        all_next = all_counter.get(c_id, 0) + 1
        all_counter[c_id] = all_next
        if deleted_at is None:
            active_next = active_counter.get(c_id, 0) + 1
            active_counter[c_id] = active_next
            num_map[s_id] = active_next
        else:
            num_map[s_id] = all_next
    return num_map
