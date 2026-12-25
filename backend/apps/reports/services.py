from datetime import timedelta

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.utils import timezone

from apps.attendance.models import AttendanceRecord, AttendanceSession
from apps.courses.models import Course, Enrollment
from apps.reports.email_templates import (
    ATTENDANCE_THRESHOLD,
    get_bulk_tier_email,
    get_teacher_weekly_digest_email,
    get_tier_for_percentage,
)
from apps.reports.models import NotificationLog
from shared.attendance_utils import (
    calculate_attendance_percentage,
    resolve_effective_attendance,
)

COOLDOWN_HOURS = 24


def compute_course_student_metrics(course, date_from=None, date_to=None, enrollment_scope="active"):
    """
    Computes session list, per-student attendance matrix, and tier classification
    for a course in O(N) DB queries. Excludes soft-deleted sessions automatically.
    `enrollment_scope`: "active" (default), "archived", or "all".
    """
    sessions_qs = AttendanceSession.objects.filter(course=course).order_by("start_time", "id")
    if date_from is not None:
        sessions_qs = sessions_qs.filter(start_time__gte=date_from)
    if date_to is not None:
        sessions_qs = sessions_qs.filter(start_time__lte=date_to)

    sessions = list(sessions_qs.only("id", "start_time", "course_id", "is_replicated", "topic"))
    total_sessions = len(sessions)

    enrollments_qs = Enrollment.objects.filter(course=course)
    if enrollment_scope == "active":
        enrollments_qs = enrollments_qs.filter(is_active=True)
    elif enrollment_scope == "archived":
        enrollments_qs = enrollments_qs.filter(is_active=False)

    enrollments = list(
        enrollments_qs
        .select_related("student", "attendance_clearance", "attendance_clearance__cleared_by")
        .order_by("student__email")
    )
    session_ids = [s.id for s in sessions]
    enrollment_ids = [e.id for e in enrollments]
    records = (
        AttendanceRecord.objects.filter(
            session_id__in=session_ids,
            enrollment_id__in=enrollment_ids,
        ).values_list("enrollment_id", "session_id")
        if session_ids and enrollment_ids
        else []
    )
    attendance_set = set(records)

    # Tally present counts per session as well
    session_present_counts = {}
    for _, sess_id in attendance_set:
        session_present_counts[sess_id] = session_present_counts.get(sess_id, 0) + 1

    return sessions, enrollments, attendance_set, session_present_counts, total_sessions


def compute_multi_course_metrics(course_ids, date_from=None, date_to=None, include_archived=False):
    """
    Batched O(1)-query version of compute_course_student_metrics across multiple courses.
    Returns {course_id: (sessions, enrollments, attendance_set, session_present_counts, total_sessions)}
    using at most 3 flat DB queries regardless of the number of courses.
    """
    if not course_ids:
        return {}

    sessions_qs = AttendanceSession.objects.filter(course_id__in=course_ids)
    if date_from is not None:
        sessions_qs = sessions_qs.filter(start_time__gte=date_from)
    if date_to is not None:
        sessions_qs = sessions_qs.filter(start_time__lte=date_to)

    sessions_by_course = {cid: [] for cid in course_ids}
    all_session_ids = []
    for s in (
        sessions_qs
        .order_by("course_id", "start_time", "id")
        .only("id", "start_time", "course_id", "is_replicated", "topic")
    ):
        sessions_by_course.setdefault(s.course_id, []).append(s)
        all_session_ids.append(s.id)

    enrollments_by_course = {cid: [] for cid in course_ids}
    enrollments_qs = Enrollment.objects.filter(course_id__in=course_ids)
    if not include_archived:
        enrollments_qs = enrollments_qs.filter(is_active=True)

    all_enrollment_ids = []
    for enr in (
        enrollments_qs
        .select_related("student", "attendance_clearance", "attendance_clearance__cleared_by")
        .order_by("course_id", "student__email")
    ):
        enrollments_by_course.setdefault(enr.course_id, []).append(enr)
        all_enrollment_ids.append(enr.id)

    attendance_by_course = {cid: set() for cid in course_ids}
    present_counts_by_course = {cid: {} for cid in course_ids}
    if all_session_ids and all_enrollment_ids:
        session_to_course = {
            s.id: cid
            for cid, s_list in sessions_by_course.items()
            for s in s_list
        }
        for enr_id, sess_id in AttendanceRecord.objects.filter(
            session_id__in=all_session_ids,
            enrollment_id__in=all_enrollment_ids,
        ).values_list("enrollment_id", "session_id"):
            cid = session_to_course.get(sess_id)
            if cid is not None:
                attendance_by_course[cid].add((enr_id, sess_id))
                p_map = present_counts_by_course[cid]
                p_map[sess_id] = p_map.get(sess_id, 0) + 1

    return {
        cid: (
            sessions_by_course[cid],
            enrollments_by_course[cid],
            attendance_by_course[cid],
            present_counts_by_course[cid],
            len(sessions_by_course[cid]),
        )
        for cid in course_ids
    }


def get_students_in_tier(course, tier):
    """Returns a list of emails of students in the specified attendance tier (excluding cleared students)."""
    sessions, enrollments, attendance_set, _, total_sessions = compute_course_student_metrics(course)
    if total_sessions == 0:
        return []

    target_student_emails = []
    for enrollment in enrollments:
        attended_count = sum(1 for session in sessions if (enrollment.id, session.id) in attendance_set)
        clearance = getattr(enrollment, "attendance_clearance", None)
        eff = resolve_effective_attendance(
            attended_count, total_sessions, clearance=clearance, target_pct=ATTENDANCE_THRESHOLD
        )
        if not eff["is_cleared"] and get_tier_for_percentage(eff["attendance_percentage"]) == tier:
            target_student_emails.append(enrollment.student.email)
    return target_student_emails


def get_student_stats_map(course, emails):
    """Returns {email: {attendance_percentage, attended_count, total_sessions, needed_to_recover}}."""
    sessions, enrollments, attendance_set, _, total_sessions = compute_course_student_metrics(course)
    email_set = set(emails)
    result = {}
    for enr in enrollments:
        if enr.student.email not in email_set:
            continue
        attended = sum(1 for s in sessions if (enr.id, s.id) in attendance_set)
        clearance = getattr(enr, "attendance_clearance", None)
        eff = resolve_effective_attendance(
            attended, total_sessions, clearance=clearance, target_pct=ATTENDANCE_THRESHOLD
        )
        result[enr.student.email] = {
            "attendance_percentage": eff["attendance_percentage"],
            "raw_attendance_percentage": eff["raw_attendance_percentage"],
            "is_cleared": eff["is_cleared"],
            "attended_count": attended,
            "total_sessions": total_sessions,
            "needed_to_recover": eff["needed_to_recover"],
        }
    return result


def get_recent_notified_student_ids(course, student_ids, hours=COOLDOWN_HOURS):
    """Returns {student_id: latest_sent_at} for notices sent within `hours`."""
    cutoff = timezone.now() - timedelta(hours=hours)
    recent_map = {}
    logs = (
        NotificationLog.objects.filter(
            course=course,
            student_id__in=student_ids,
            status__in=("sent", "queued"),
            sent_at__gte=cutoff,
        )
        .order_by("student_id", "-sent_at")
        .values_list("student_id", "sent_at")
    )
    for sid, sent_at in logs:
        if sid not in recent_map:
            recent_map[sid] = sent_at
    return recent_map


def send_tier_notification(
    course,
    tier,
    target_student_emails,
    custom_note="",
    instructor_name=None,
    include_student_stats=True,
):
    """Sends warning emails to a specific list of students."""
    if not target_student_emails:
        return 0

    institution_name = course.institution.name if course.institution_id else None
    from_email = getattr(settings, "DEFAULT_FROM_EMAIL", "noreply@quorum.com")
    stats_map = get_student_stats_map(course, target_student_emails) if include_student_stats else {}

    # Send personalised email per student when stats or small batches apply; falls back cleanly to single BCC if >100
    if len(target_student_emails) <= 100 and stats_map:
        sent = 0
        for email in target_student_emails:
            subject, plain_body, html_body = get_bulk_tier_email(
                course.name,
                tier,
                institution_name=institution_name,
                instructor_name=instructor_name,
                custom_note=custom_note,
                student_stats=stats_map.get(email),
            )
            msg = EmailMultiAlternatives(
                subject=subject,
                body=plain_body,
                from_email=from_email,
                to=[email],
            )
            msg.attach_alternative(html_body, "text/html")
            msg.send(fail_silently=False)
            sent += 1
        return sent

    subject, plain_body, html_body = get_bulk_tier_email(
        course.name,
        tier,
        institution_name=institution_name,
        instructor_name=instructor_name,
        custom_note=custom_note,
    )
    msg = EmailMultiAlternatives(
        subject=subject,
        body=plain_body,
        from_email=from_email,
        to=[from_email],
        bcc=target_student_emails,
    )
    msg.attach_alternative(html_body, "text/html")
    msg.send(fail_silently=False)
    return len(target_student_emails)


def notify_student_attendance(course, student, custom_note="", instructor_name=None):
    """Calculates a single student's attendance tier and sends an email if below 75%."""
    sessions = AttendanceSession.objects.filter(course=course)
    total_sessions = sessions.count()
    if total_sessions == 0:
        return None

    try:
        enrollment = Enrollment.objects.select_related("attendance_clearance").get(
            student=student, course=course, is_active=True
        )
    except Enrollment.DoesNotExist:
        return None

    attended = AttendanceRecord.objects.filter(enrollment=enrollment, session__deleted_at__isnull=True).count()
    eff = resolve_effective_attendance(
        attended,
        total_sessions,
        clearance=getattr(enrollment, "attendance_clearance", None),
        target_pct=ATTENDANCE_THRESHOLD,
    )
    if eff["is_cleared"]:
        return None

    attendance_pct = eff["attendance_percentage"]
    tier = get_tier_for_percentage(attendance_pct)

    if tier:
        institution_name = course.institution.name if course.institution_id else None
        subject, plain_body, html_body = get_bulk_tier_email(
            course.name,
            tier,
            institution_name=institution_name,
            instructor_name=instructor_name,
            custom_note=custom_note,
            student_stats={
                "attendance_percentage": attendance_pct,
                "attended_count": attended,
                "total_sessions": total_sessions,
                "needed_to_recover": eff["needed_to_recover"],
            },
        )
        msg = EmailMultiAlternatives(
            subject=subject,
            body=plain_body,
            from_email=getattr(settings, "DEFAULT_FROM_EMAIL", "noreply@quorum.com"),
            to=[student.email],
        )
        msg.attach_alternative(html_body, "text/html")
        msg.send(fail_silently=False)

    return tier


def send_teacher_digest_email(teacher):
    """Builds and sends the weekly at-risk attendance digest to a teacher."""
    courses = list(
        Course.objects.filter(course_instructors__instructor=teacher)
        .select_related("institution")
        .distinct()
    )
    if not courses:
        return 0

    courses_summary = []
    for course in courses:
        sessions, enrollments, attendance_set, _, total_sessions = compute_course_student_metrics(course)
        if total_sessions == 0 or not enrollments:
            courses_summary.append({
                "course_name": course.name,
                "total_sessions": total_sessions,
                "average_attendance": 0.0,
                "at_risk_count": 0,
                "critical_count": 0,
            })
            continue

        pct_sum = 0.0
        at_risk = 0
        critical = 0
        for enr in enrollments:
            attended = sum(1 for s in sessions if (enr.id, s.id) in attendance_set)
            eff = resolve_effective_attendance(
                attended,
                total_sessions,
                clearance=getattr(enr, "attendance_clearance", None),
                target_pct=ATTENDANCE_THRESHOLD,
            )
            pct = eff["attendance_percentage"]
            pct_sum += pct
            tier = None if eff["is_cleared"] else get_tier_for_percentage(pct)
            if tier:
                at_risk += 1
            if tier == "CRITICAL":
                critical += 1

        courses_summary.append({
            "course_name": course.name,
            "total_sessions": total_sessions,
            "average_attendance": round(pct_sum / len(enrollments), 1),
            "at_risk_count": at_risk,
            "critical_count": critical,
        })

    teacher_name = teacher.full_name or teacher.email.split("@")[0]
    inst_name = teacher.institution.name if getattr(teacher, "institution", None) else None
    subject, plain_body, html_body = get_teacher_weekly_digest_email(
        teacher_name=teacher_name,
        institution_name=inst_name,
        courses_summary=courses_summary,
    )
    msg = EmailMultiAlternatives(
        subject=subject,
        body=plain_body,
        from_email=getattr(settings, "DEFAULT_FROM_EMAIL", "noreply@quorum.com"),
        to=[teacher.email],
    )
    msg.attach_alternative(html_body, "text/html")
    msg.send(fail_silently=False)
    return len(courses_summary)
