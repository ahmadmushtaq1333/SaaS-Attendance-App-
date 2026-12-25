from datetime import datetime, time, timedelta

from django.contrib.auth import get_user_model
from django.db.models import Count
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import IsAdminUser, IsTeacher
from apps.accounts.registration_number import derive_registration_number
from apps.accounts.services.audit_service import AuditLogService
from apps.attendance.models import AttendanceRecord, AttendanceSession
from apps.attendance.session_numbers import get_course_session_number
from apps.courses.models import Course, CourseInstructor, Enrollment
from apps.institutions.models import Section, Semester
from shared.admin_scoping import assert_same_admin_scope, scope_for_admin
from shared.attendance_utils import (
    calculate_attendance_percentage,
    resolve_effective_attendance,
)
from shared.background_tasks import dispatch_celery_or_thread, get_background_task_status
from shared.cache_utils import (
    attach_etag_headers,
    build_not_modified_response,
    build_weak_etag,
    get_epoch,
    get_epochs_many,
    invalidate_course_caches,
    request_matches_etag,
    safe_cache_get,
    safe_cache_set,
)
from .email_templates import ATTENDANCE_THRESHOLD, TIER_CONFIG, get_tier_for_percentage

COURSE_REPORT_CACHE_TTL = 30
TEACHER_OVERVIEW_CACHE_TTL = 30
from .models import NotificationLog, TeacherNotificationPreference
from .services import (
    COOLDOWN_HOURS,
    compute_course_student_metrics,
    compute_multi_course_metrics,
    get_recent_notified_student_ids,
    notify_student_attendance,
    send_teacher_digest_email,
    send_tier_notification,
)


def _parse_date_bounds(request):
    """Parses optional ?date_from=YYYY-MM-DD and ?date_to=YYYY-MM-DD in local timezone."""
    current_tz = timezone.get_current_timezone()
    date_from = None
    date_to = None

    raw_from = request.query_params.get("date_from")
    if raw_from:
        try:
            d_from = datetime.strptime(raw_from, "%Y-%m-%d").date()
            date_from = timezone.make_aware(datetime.combine(d_from, time.min), current_tz)
        except ValueError:
            pass

    raw_to = request.query_params.get("date_to")
    if raw_to:
        try:
            d_to = datetime.strptime(raw_to, "%Y-%m-%d").date()
            date_to = timezone.make_aware(datetime.combine(d_to, time.max), current_tz)
        except ValueError:
            pass

    return date_from, date_to


def _instructor_display_name(user):
    return user.full_name or user.email.split("@")[0]


def _get_authorized_course(user, pk):
    try:
        course_id = int(pk)
    except (TypeError, ValueError):
        return None

    base_qs = Course.objects.select_related(
        "institution", "department", "section", "section__semester"
    )
    if user.is_staff or user.role == "admin":
        return scope_for_admin(user, base_qs).filter(id=course_id).first()
    if user.role == "teacher":
        if not CourseInstructor.objects.filter(course_id=course_id, instructor=user).exists():
            return None
        return base_qs.filter(id=course_id).first()
    return None


class CourseReportView(APIView):
    """
    Returns attendance report for a course.
    Accessible by:
      - The teacher assigned to the course
      - Any admin / staff user
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        user = request.user

        if user.role == "student" or (user.role not in ["admin", "teacher"] and not user.is_staff):
            return Response(
                {"error": "You do not have permission to view this report"},
                status=status.HTTP_403_FORBIDDEN,
            )

        course = _get_authorized_course(user, pk)
        if not course:
            msg = "Course not found" if (user.is_staff or user.role == "admin") else "Course not found or you do not have access to it"
            return Response({"error": msg}, status=status.HTTP_404_NOT_FOUND)

        date_from, date_to = _parse_date_bounds(request)
        raw_scope = (request.query_params.get("scope") or "active").strip().lower()
        scope = raw_scope if raw_scope in ("active", "archived", "all") else "active"

        course_epoch = get_epoch(f"course:{course.id}")
        raw_from = request.query_params.get("date_from") or ""
        raw_to = request.query_params.get("date_to") or ""
        cache_key = f"view:course_report:c{course.id}:s{scope}:f{raw_from}:t{raw_to}:e{course_epoch}"
        etag = build_weak_etag(cache_key)
        if request_matches_etag(request, etag):
            return build_not_modified_response(etag)

        cached_payload = safe_cache_get(cache_key)
        if cached_payload is not None:
            return attach_etag_headers(Response(cached_payload), etag)

        sessions, enrollments, attendance_set, session_present_counts, total_sessions = compute_course_student_metrics(
            course, date_from=date_from, date_to=date_to, enrollment_scope=scope
        )
        active_count = Enrollment.objects.filter(course=course, is_active=True).count()
        archived_count = Enrollment.objects.filter(course=course, is_active=False).count()

        # Preserve true chronological course session numbering even when date_from filters earlier classes
        prior_sessions_offset = (
            AttendanceSession.objects.filter(course=course, start_time__lt=date_from).count()
            if date_from is not None
            else 0
        )

        enrolled_total = len(enrollments)
        session_list = []
        for i, s in enumerate(sessions):
            p_count = session_present_counts.get(s.id, 0)
            rate = calculate_attendance_percentage(p_count, enrolled_total) if enrolled_total > 0 else 0.0
            session_list.append({
                "id": s.id,
                "session_number": prior_sessions_offset + i + 1,
                "start_time": s.start_time,
                "topic": s.topic,
                "is_replicated": s.is_replicated,
                "present_count": p_count,
                "attendance_rate": rate,
            })

        # Latest notification timestamp per student in this course
        student_ids = [enr.student_id for enr in enrollments]
        last_notified_map = {}
        if student_ids:
            for sid, sent_at in (
                NotificationLog.objects.filter(course=course, student_id__in=student_ids, status__in=("sent", "queued"))
                .order_by("student_id", "-sent_at")
                .values_list("student_id", "sent_at")
            ):
                if sid not in last_notified_map:
                    last_notified_map[sid] = sent_at.isoformat()

        students_report = []
        defaulters_list = []
        cleared_count = 0
        borderline_count = 0

        for enrollment in enrollments:
            student = enrollment.student
            student_sessions = {}
            attended_count = 0
            for session in sessions:
                is_present = (enrollment.id, session.id) in attendance_set
                student_sessions[str(session.id)] = is_present
                if is_present:
                    attended_count += 1

            eff = resolve_effective_attendance(
                attended_count,
                total_sessions,
                clearance=getattr(enrollment, "attendance_clearance", None),
                target_pct=ATTENDANCE_THRESHOLD,
            )
            pct = eff["attendance_percentage"]
            reg_no = student.registration_number or derive_registration_number(student.email)
            tier = (
                None
                if (total_sessions == 0 or eff["is_cleared"])
                else get_tier_for_percentage(pct)
            )
            if eff["is_cleared"]:
                cleared_count += 1
            elif eff["is_borderline"]:
                borderline_count += 1

            student_data = {
                "id": student.id,
                "email": student.email,
                "full_name": student.full_name,
                "registration_number": reg_no,
                "attended_count": attended_count,
                "attendance_percentage": pct,
                "raw_attendance_percentage": eff["raw_attendance_percentage"],
                "is_cleared": eff["is_cleared"],
                "clearance": eff["clearance"],
                "is_borderline": eff["is_borderline"],
                "gap_to_threshold": eff["gap_to_threshold"],
                "safe_to_miss": eff["safe_to_miss"],
                "needed_to_recover": eff["needed_to_recover"],
                "safety_status": eff["status"],
                "last_notified_at": last_notified_map.get(student.id),
                "sessions": student_sessions,
                "tier": tier,
            }
            students_report.append(student_data)

            if tier:
                defaulters_list.append(student_data)

        instructor_names = [
            ci.instructor.full_name or ci.instructor.email.split("@")[0]
            for ci in CourseInstructor.objects.filter(course=course).select_related("instructor")
        ]

        payload = {
            "course_id": course.id,
            "course_name": course.name,
            "institution_name": course.institution.name if course.institution else None,
            "department_name": course.department.name if course.department else None,
            "semester_name": course.section.semester.number if course.section and course.section.semester else None,
            "section_name": course.section.name if course.section else None,
            "instructor_names": instructor_names,
            "scope": scope,
            "is_archived_view": scope == "archived",
            "active_count": active_count,
            "archived_count": archived_count,
            "threshold": ATTENDANCE_THRESHOLD,
            "total_sessions": total_sessions,
            "cleared_count": cleared_count,
            "borderline_count": borderline_count,
            "session_list": session_list,
            "students": students_report,
            "defaulters_list": defaulters_list,
        }
        safe_cache_set(cache_key, payload, timeout=COURSE_REPORT_CACHE_TTL)
        return attach_etag_headers(Response(payload), etag)


class TeacherOverviewView(APIView):
    """
    Real aggregated telemetry for the Teacher Dashboard Overview tab.
    GET /api/reports/teacher/overview/
    """
    permission_classes = [IsAuthenticated, IsTeacher]

    def get(self, request):
        user = request.user
        now = timezone.now()
        week_ago = now - timedelta(days=7)

        assigned_course_ids = sorted(
            CourseInstructor.objects.filter(instructor=user).values_list("course_id", flat=True)
        )
        if not assigned_course_ids:
            return Response({
                "courses_count": 0,
                "sessions_this_week": 0,
                "total_sessions": 0,
                "at_risk_count": 0,
                "active_session": None,
                "top_at_risk": [],
                "course_summaries": [],
            })

        # Single Redis MGET across only this teacher's courses (zero cross-teacher thrashing)
        course_namespaces = [f"course:{cid}" for cid in assigned_course_ids]
        epochs = get_epochs_many(course_namespaces)
        epoch_sig = "_".join(f"{cid}:{epochs[f'course:{cid}']}" for cid in assigned_course_ids)
        cache_key = f"view:teacher_overview:t{user.id}:{epoch_sig}"
        etag = build_weak_etag(cache_key)
        if request_matches_etag(request, etag):
            return build_not_modified_response(etag)

        cached_payload = safe_cache_get(cache_key)
        if cached_payload is not None:
            return attach_etag_headers(Response(cached_payload), etag)

        courses = list(
            Course.objects.filter(id__in=assigned_course_ids)
            .select_related("institution", "department", "section", "section__semester")
        )
        course_ids = [c.id for c in courses]

        # Active live session (if any)
        active_sess = (
            AttendanceSession.objects.filter(
                course_id__in=course_ids,
                is_replicated=False,
                expiry_time__gt=now,
            )
            .select_related("course")
            .order_by("-start_time")
            .first()
        )
        active_session_data = None
        if active_sess:
            active_session_data = {
                "id": active_sess.id,
                "course": active_sess.course_id,
                "course_name": active_sess.course.name,
                "session_number": get_course_session_number(active_sess),
                "topic": active_sess.topic,
                "is_paused": active_sess.is_paused,
                "start_time": active_sess.start_time.isoformat(),
                "expiry_time": active_sess.expiry_time.isoformat(),
            }

        # Batched O(1)-query metrics across all assigned courses (eliminates 3*N N+1 loop)
        metrics_by_course = compute_multi_course_metrics(course_ids)

        sessions_this_week = 0
        total_sessions = 0
        at_risk_student_ids = set()
        at_risk_rows = []
        course_summaries = []

        for course in courses:
            sessions, enrollments, attendance_set, session_present_counts, c_total = metrics_by_course[course.id]
            total_sessions += c_total
            sessions_this_week += sum(1 for s in sessions if s.start_time >= week_ago)
            enrolled_count = len(enrollments)

            # Last 7 session attendance rates for genuine sparkline telemetry
            recent_rates = [
                calculate_attendance_percentage(session_present_counts.get(s.id, 0), enrolled_count)
                if enrolled_count > 0 else 0.0
                for s in sessions[-7:]
            ]

            c_at_risk = 0
            pct_sum = 0.0
            for enr in enrollments:
                attended = sum(1 for s in sessions if (enr.id, s.id) in attendance_set)
                eff = resolve_effective_attendance(
                    attended,
                    c_total,
                    clearance=getattr(enr, "attendance_clearance", None),
                    target_pct=ATTENDANCE_THRESHOLD,
                )
                pct = eff["attendance_percentage"]
                pct_sum += pct
                tier = None if (c_total == 0 or eff["is_cleared"]) else get_tier_for_percentage(pct)
                if tier:
                    c_at_risk += 1
                    at_risk_student_ids.add(enr.student_id)
                    st = enr.student
                    at_risk_rows.append({
                        "student_id": st.id,
                        "full_name": st.full_name,
                        "email": st.email,
                        "registration_number": st.registration_number or derive_registration_number(st.email),
                        "course_id": course.id,
                        "course_name": course.name,
                        "attended_count": attended,
                        "total_sessions": c_total,
                        "attendance_percentage": pct,
                        "tier": tier,
                    })

            avg_attendance = round(pct_sum / enrolled_count, 1) if (enrolled_count > 0 and c_total > 0) else 0.0
            course_summaries.append({
                "id": course.id,
                "name": course.name,
                "institution": course.institution.name if course.institution else None,
                "department": course.department.name if course.department else None,
                "section_name": course.section.name if course.section else None,
                "semester_name": course.section.semester.number if course.section and course.section.semester else None,
                "enrolled_count": enrolled_count,
                "total_sessions": c_total,
                "average_attendance": avg_attendance,
                "at_risk_count": c_at_risk,
                "recent_rates": recent_rates,
            })

        at_risk_rows.sort(key=lambda r: (r["attendance_percentage"], r["email"]))

        payload = {
            "courses_count": len(courses),
            "sessions_this_week": sessions_this_week,
            "total_sessions": total_sessions,
            "at_risk_count": len(at_risk_student_ids),
            "active_session": active_session_data,
            "top_at_risk": at_risk_rows[:8],
            "course_summaries": course_summaries,
        }
        safe_cache_set(cache_key, payload, timeout=TEACHER_OVERVIEW_CACHE_TTL)
        return attach_etag_headers(Response(payload), etag)


class StudentCourseProfileView(APIView):
    """
    Student 360 profile for a specific course (timeline, safety metrics, notice logs).
    GET /api/reports/course/<int:pk>/student/<int:student_id>/
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, pk, student_id):
        user = request.user
        if user.role == "student" or (user.role not in ["admin", "teacher"] and not user.is_staff):
            return Response({"error": "Permission denied"}, status=status.HTTP_403_FORBIDDEN)

        course = _get_authorized_course(user, pk)
        if not course:
            return Response({"error": "Course not found or access denied"}, status=status.HTTP_404_NOT_FOUND)

        enrollment = Enrollment.objects.select_related(
            "student", "attendance_clearance", "attendance_clearance__cleared_by"
        ).filter(
            course=course, student_id=student_id
        ).first()
        if not enrollment:
            return Response({"error": "Student is not enrolled in this course."}, status=status.HTTP_404_NOT_FOUND)

        student = enrollment.student
        sessions = list(AttendanceSession.objects.filter(course=course).order_by("start_time", "id"))
        records_by_session = {
            r.session_id: r
            for r in AttendanceRecord.objects.filter(enrollment=enrollment, session__in=sessions)
        }

        session_log = []
        attended_count = 0
        for i, sess in enumerate(sessions):
            rec = records_by_session.get(sess.id)
            present = rec is not None
            if present:
                attended_count += 1
            session_log.append({
                "session_id": sess.id,
                "session_number": i + 1,
                "start_time": sess.start_time.isoformat(),
                "topic": sess.topic,
                "is_replicated": sess.is_replicated,
                "present": present,
                "marked_at": rec.timestamp.isoformat() if rec else None,
            })

        total_sessions = len(sessions)
        eff = resolve_effective_attendance(
            attended_count,
            total_sessions,
            clearance=getattr(enrollment, "attendance_clearance", None),
            target_pct=ATTENDANCE_THRESHOLD,
        )
        tier = (
            None
            if (total_sessions == 0 or eff["is_cleared"])
            else get_tier_for_percentage(eff["attendance_percentage"])
        )

        logs = [
            {
                "id": log.id,
                "tier": log.tier,
                "status": log.status,
                "custom_note": log.custom_note,
                "sent_at": log.sent_at.isoformat(),
                "sent_by": log.sent_by.full_name or log.sent_by.email if log.sent_by else "System",
            }
            for log in NotificationLog.objects.filter(course=course, student=student).select_related("sent_by")[:10]
        ]

        return Response({
            "course_id": course.id,
            "course_name": course.name,
            "is_archived_enrollment": not enrollment.is_active,
            "threshold": ATTENDANCE_THRESHOLD,
            "student": {
                "id": student.id,
                "email": student.email,
                "full_name": student.full_name,
                "registration_number": student.registration_number or derive_registration_number(student.email),
            },
            "total_sessions": total_sessions,
            "attended_count": attended_count,
            "attendance_percentage": eff["attendance_percentage"],
            "raw_attendance_percentage": eff["raw_attendance_percentage"],
            "is_cleared": eff["is_cleared"],
            "clearance": eff["clearance"],
            "is_borderline": eff["is_borderline"],
            "gap_to_threshold": eff["gap_to_threshold"],
            "tier": tier,
            "safe_to_miss": eff["safe_to_miss"],
            "needed_to_recover": eff["needed_to_recover"],
            "safety_status": eff["status"],
            "safety_message": eff["message"],
            "session_log": session_log,
            "notification_logs": logs,
        })


class BulkNotifyTierView(APIView):
    """
    Sends attendance warning emails to students in a specific attendance tier for a course.
    POST /api/reports/notify-tier/
    Payload: { "course_id": 1, "tier": "CRITICAL", "custom_note": "...", "student_ids": [...], "force": false }
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = request.user
        course_id = request.data.get("course_id")
        tier = request.data.get("tier")
        custom_note = str(request.data.get("custom_note") or "").strip()[:500]
        raw_student_ids = request.data.get("student_ids")
        force = bool(request.data.get("force", False))

        if not course_id or not tier:
            return Response({"error": "course_id and tier are required."}, status=status.HTTP_400_BAD_REQUEST)

        if tier not in TIER_CONFIG:
            return Response({"error": f"Invalid tier: {tier}"}, status=status.HTTP_400_BAD_REQUEST)

        if user.role not in ["admin", "teacher"] and not user.is_staff:
            return Response({"error": "Permission denied"}, status=status.HTTP_403_FORBIDDEN)

        course = _get_authorized_course(user, course_id)
        if not course:
            return Response({"error": "Course not found or access denied"}, status=status.HTTP_404_NOT_FOUND)

        sessions, enrollments, attendance_set, _, total_sessions = compute_course_student_metrics(course)
        if total_sessions == 0:
            return Response({"error": "No sessions recorded for this course yet."}, status=status.HTTP_400_BAD_REQUEST)

        filter_ids = set(raw_student_ids) if isinstance(raw_student_ids, list) and len(raw_student_ids) > 0 else None
        tier_students = []
        for enr in enrollments:
            if filter_ids is not None and enr.student_id not in filter_ids:
                continue
            attended = sum(1 for s in sessions if (enr.id, s.id) in attendance_set)
            eff = resolve_effective_attendance(
                attended,
                total_sessions,
                clearance=getattr(enr, "attendance_clearance", None),
                target_pct=ATTENDANCE_THRESHOLD,
            )
            if not eff["is_cleared"] and get_tier_for_percentage(eff["attendance_percentage"]) == tier:
                tier_students.append(enr.student)

        if not tier_students:
            return Response({
                "message": f"No students found in the {tier} tier.",
                "notified": [],
                "skipped_cooldown": [],
            }, status=status.HTTP_200_OK)

        recent_map = get_recent_notified_student_ids(course, [s.id for s in tier_students], hours=COOLDOWN_HOURS)
        eligible_students = []
        skipped_cooldown = []
        for st in tier_students:
            if not force and st.id in recent_map:
                skipped_cooldown.append({
                    "id": st.id,
                    "email": st.email,
                    "last_sent_at": recent_map[st.id].isoformat(),
                })
            else:
                eligible_students.append(st)

        if not eligible_students:
            return Response(
                {
                    "error": f"All {len(skipped_cooldown)} student(s) in {tier} were already notified within the last {COOLDOWN_HOURS} hours.",
                    "notified": [],
                    "skipped_cooldown": skipped_cooldown,
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        target_emails = [s.email for s in eligible_students]
        instructor_name = _instructor_display_name(user)

        logs = NotificationLog.objects.bulk_create([
            NotificationLog(
                course=course,
                student=st,
                sent_by=user,
                tier=tier,
                custom_note=custom_note,
                status="queued",
            )
            for st in eligible_students
        ])
        log_ids = [lg.id for lg in logs]

        task_id = None
        try:
            from .tasks import send_tier_notification_async

            def _sync_tier_runner():
                try:
                    c = Course.objects.select_related("institution").get(id=course.id)
                    sent_count = send_tier_notification(
                        c,
                        tier,
                        target_emails,
                        custom_note=custom_note,
                        instructor_name=instructor_name,
                    )
                    NotificationLog.objects.filter(id__in=log_ids).update(status="sent")
                    return {
                        "success": True,
                        "course_id": course.id,
                        "tier": tier,
                        "sent_count": sent_count,
                        "recipients": target_emails,
                    }
                except Exception:
                    NotificationLog.objects.filter(id__in=log_ids).update(status="failed")
                    raise

            task_id = dispatch_celery_or_thread(
                send_tier_notification_async,
                _sync_tier_runner,
                course.id,
                tier,
                target_emails,
                custom_note=custom_note,
                instructor_name=instructor_name,
                log_ids=log_ids,
            )
            NotificationLog.objects.filter(id__in=log_ids).update(task_id=task_id)
        except Exception:
            try:
                send_tier_notification(
                    course,
                    tier,
                    target_emails,
                    custom_note=custom_note,
                    instructor_name=instructor_name,
                )
                task_id = "sync_fallback"
                NotificationLog.objects.filter(id__in=log_ids).update(status="sent", task_id=task_id)
            except Exception as e:
                NotificationLog.objects.filter(id__in=log_ids).update(status="failed")
                return Response({"error": f"Failed to send email: {str(e)}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        invalidate_course_caches(course.id, institution_id=course.institution_id)

        AuditLogService.log(
            actor=user,
            action="tier_notified",
            target_type="Course",
            target_id=course.id,
            target_label=f"{course.name} · {tier} ({len(target_emails)} notified)",
            institution=course.institution,
            metadata={"tier": tier, "notified_count": len(target_emails), "skipped_cooldown": len(skipped_cooldown)},
        )

        return Response({
            "message": f"Queued warnings for {len(target_emails)} student(s) in {tier}.",
            "task_id": task_id,
            "notified": target_emails,
            "skipped_cooldown": skipped_cooldown,
        })


class NotifyStudentView(APIView):
    """
    Sends an attendance warning email to a single student on demand.
    POST /api/reports/notify-student/
    Payload: { "course_id": 1, "student_id": 42, "custom_note": "...", "force": false }
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        User = get_user_model()
        user = request.user
        course_id = request.data.get("course_id")
        student_id = request.data.get("student_id")
        custom_note = str(request.data.get("custom_note") or "").strip()[:500]
        force = bool(request.data.get("force", False))

        if not course_id or not student_id:
            return Response({"error": "course_id and student_id are required."}, status=status.HTTP_400_BAD_REQUEST)

        if user.role not in ["admin", "teacher"] and not user.is_staff:
            return Response({"error": "Permission denied."}, status=status.HTTP_403_FORBIDDEN)

        course = _get_authorized_course(user, course_id)
        if not course:
            return Response({"error": "Course not found or access denied."}, status=status.HTTP_404_NOT_FOUND)

        try:
            student = User.objects.get(id=student_id, role="student")
        except User.DoesNotExist:
            return Response({"error": "Student not found."}, status=status.HTTP_404_NOT_FOUND)

        if not force:
            recent = get_recent_notified_student_ids(course, [student.id], hours=COOLDOWN_HOURS)
            if student.id in recent:
                return Response(
                    {
                        "error": f"{student.email} was already notified within the last {COOLDOWN_HOURS} hours.",
                        "last_sent_at": recent[student.id].isoformat(),
                        "cooldown_hours": COOLDOWN_HOURS,
                    },
                    status=status.HTTP_429_TOO_MANY_REQUESTS,
                )

        # Determine current tier for logging
        sessions = AttendanceSession.objects.filter(course=course)
        total_sessions = sessions.count()
        enrollment = Enrollment.objects.select_related("attendance_clearance").filter(
            student=student, course=course, is_active=True
        ).first()
        if not enrollment:
            return Response({"error": "Student is not enrolled in this course."}, status=status.HTTP_404_NOT_FOUND)
        if total_sessions == 0:
            return Response({"error": "No sessions recorded for this course yet."}, status=status.HTTP_400_BAD_REQUEST)

        attended = AttendanceRecord.objects.filter(enrollment=enrollment, session__deleted_at__isnull=True).count()
        eff = resolve_effective_attendance(
            attended,
            total_sessions,
            clearance=getattr(enrollment, "attendance_clearance", None),
            target_pct=ATTENDANCE_THRESHOLD,
        )
        if eff["is_cleared"]:
            return Response(
                {"error": "Student has been cleared to 75% and cannot be sent an attendance warning."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        pct = eff["attendance_percentage"]
        tier = get_tier_for_percentage(pct)
        if not tier:
            return Response({"error": "Student is currently at or above the 75% attendance threshold."}, status=status.HTTP_400_BAD_REQUEST)

        instructor_name = _instructor_display_name(user)
        log = NotificationLog.objects.create(
            course=course,
            student=student,
            sent_by=user,
            tier=tier,
            custom_note=custom_note,
            status="queued",
        )

        task_id = None
        try:
            from .tasks import notify_student_attendance_async

            def _sync_student_runner():
                try:
                    c = Course.objects.select_related("institution").get(id=course.id)
                    st = User.objects.get(id=student.id, role="student")
                    sent_tier = notify_student_attendance(
                        c,
                        st,
                        custom_note=custom_note,
                        instructor_name=instructor_name,
                    )
                    NotificationLog.objects.filter(id=log.id).update(status="sent")
                    return {
                        "success": True,
                        "course_id": course.id,
                        "student_id": student.id,
                        "tier": sent_tier,
                    }
                except Exception:
                    NotificationLog.objects.filter(id=log.id).update(status="failed")
                    raise

            task_id = dispatch_celery_or_thread(
                notify_student_attendance_async,
                _sync_student_runner,
                course.id,
                student.id,
                custom_note=custom_note,
                instructor_name=instructor_name,
                log_id=log.id,
            )
            log.task_id = task_id
            log.save(update_fields=["task_id"])
        except Exception:
            try:
                notify_student_attendance(
                    course,
                    student,
                    custom_note=custom_note,
                    instructor_name=instructor_name,
                )
                task_id = "sync_fallback"
                log.status = "sent"
                log.task_id = task_id
                log.save(update_fields=["status", "task_id"])
            except Exception as e:
                log.status = "failed"
                log.save(update_fields=["status"])
                return Response({"error": f"Failed to send email: {str(e)}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        invalidate_course_caches(course.id, institution_id=course.institution_id)

        return Response({
            "message": f"Notice queued for {student.email}.",
            "task_id": task_id,
            "sent_at": log.sent_at.isoformat(),
        })


class AsyncTaskStatusView(APIView):
    """
    Checks the status and result of an asynchronous background task.
    Restricted to teachers and administrators (students cannot poll task IDs).
    GET /api/reports/task-status/<task_id>/
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, task_id):
        user = request.user
        if user.role not in ("teacher", "admin") and not user.is_staff:
            return Response({"error": "Permission denied."}, status=status.HTTP_403_FORBIDDEN)
        if not task_id:
            return Response({"error": "task_id is required"}, status=status.HTTP_400_BAD_REQUEST)

        if task_id == "sync_fallback":
            return Response({
                "task_id": task_id,
                "status": "SUCCESS",
                "ready": True,
                "result": {"success": True, "executed": "synchronously"},
            })

        # Check Redis/cache status for lightweight ThreadPool-dispatched tasks first
        bg_status = get_background_task_status(task_id)
        if bg_status is not None:
            return Response(bg_status)

        try:
            from celery.result import AsyncResult
            async_result = AsyncResult(task_id)
            try:
                task_status = async_result.status
                is_ready = async_result.ready()
            except Exception:
                task_status = "UNKNOWN"
                is_ready = True

            response_data = {
                "task_id": task_id,
                "status": task_status,
                "ready": is_ready,
            }

            try:
                if async_result.successful():
                    response_data["result"] = async_result.result
                elif async_result.failed():
                    response_data["error"] = str(async_result.result)
            except Exception:
                pass

            return Response(response_data)
        except Exception:
            return Response({
                "task_id": task_id,
                "status": "PENDING",
                "ready": False,
                "detail": "Task status querying fallback (broker offline or task pending)",
            })


class TeacherDigestPreferenceView(APIView):
    """GET/PATCH weekly at-risk digest settings for the authenticated teacher."""

    permission_classes = [IsAuthenticated, IsTeacher]

    def get(self, request):
        pref, _ = TeacherNotificationPreference.objects.get_or_create(teacher=request.user)
        return Response({
            "weekly_digest_enabled": pref.weekly_digest_enabled,
            "last_digest_sent_at": pref.last_digest_sent_at.isoformat() if pref.last_digest_sent_at else None,
        })

    def patch(self, request):
        pref, _ = TeacherNotificationPreference.objects.get_or_create(teacher=request.user)
        if "weekly_digest_enabled" in request.data:
            pref.weekly_digest_enabled = bool(request.data.get("weekly_digest_enabled"))
            pref.save(update_fields=["weekly_digest_enabled", "updated_at"])
        return Response({
            "weekly_digest_enabled": pref.weekly_digest_enabled,
            "last_digest_sent_at": pref.last_digest_sent_at.isoformat() if pref.last_digest_sent_at else None,
        })


class TeacherDigestSendView(APIView):
    """Triggers an on-demand weekly at-risk digest email to the requesting teacher."""

    permission_classes = [IsAuthenticated, IsTeacher]

    def post(self, request):
        try:
            courses_count = send_teacher_digest_email(request.user)
            if courses_count == 0:
                return Response({"error": "No assigned courses to summarize."}, status=status.HTTP_400_BAD_REQUEST)
            pref, _ = TeacherNotificationPreference.objects.get_or_create(teacher=request.user)
            pref.last_digest_sent_at = timezone.now()
            pref.save(update_fields=["last_digest_sent_at", "updated_at"])
            return Response({
                "message": f"Digest sent to {request.user.email} covering {courses_count} course(s).",
                "last_digest_sent_at": pref.last_digest_sent_at.isoformat(),
            })
        except Exception as exc:
            return Response({"error": f"Failed to send digest: {exc}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class StudentAttendanceReportView(APIView):
    """
    Student self-attendance report.
    GET /api/reports/student/             -> summary for all enrolled courses
    GET /api/reports/student/course/<pk>/ -> session-by-session detail for one course
    """
    permission_classes = [IsAuthenticated]

    def _require_student(self, request):
        if request.user.role != "student":
            return Response(
                {"error": "This endpoint is for students only."},
                status=status.HTTP_403_FORBIDDEN,
            )
        return None

    def get(self, request):
        err = self._require_student(request)
        if err:
            return err

        student = request.user
        enrollments = list(
            Enrollment.objects.filter(student=student, is_active=True).select_related(
                "course", "course__institution", "attendance_clearance", "attendance_clearance__cleared_by"
            )
        )
        if not enrollments:
            return Response({"courses": []})

        course_ids = [e.course_id for e in enrollments]
        enrollment_ids = [e.id for e in enrollments]

        # Batched O(1) aggregate queries instead of 2 queries per enrolled course
        course_session_counts = dict(
            AttendanceSession.objects.filter(course_id__in=course_ids)
            .values("course_id")
            .annotate(cnt=Count("id"))
            .values_list("course_id", "cnt")
        )
        enrollment_attended_counts = dict(
            AttendanceRecord.objects.filter(
                enrollment_id__in=enrollment_ids,
                session__deleted_at__isnull=True,
            )
            .values("enrollment_id")
            .annotate(cnt=Count("id"))
            .values_list("enrollment_id", "cnt")
        )

        summary = []
        for enrollment in enrollments:
            course = enrollment.course
            total_sessions = course_session_counts.get(course.id, 0)
            attended_count = enrollment_attended_counts.get(enrollment.id, 0)

            eff = resolve_effective_attendance(
                attended_count,
                total_sessions,
                clearance=getattr(enrollment, "attendance_clearance", None),
                target_pct=ATTENDANCE_THRESHOLD,
            )

            summary.append({
                "course_id": course.id,
                "course_name": course.name,
                "institution_name": course.institution.name if course.institution else None,
                "total_sessions": total_sessions,
                "attended_count": attended_count,
                "attendance_percentage": eff["attendance_percentage"],
                "raw_attendance_percentage": eff["raw_attendance_percentage"],
                "is_cleared": eff["is_cleared"],
                "clearance": eff["clearance"],
                "is_at_risk": (not eff["is_cleared"]) and eff["attendance_percentage"] < ATTENDANCE_THRESHOLD and total_sessions > 0,
                "safe_to_miss": eff["safe_to_miss"],
                "needed_to_recover": eff["needed_to_recover"],
                "safety_status": eff["status"],
                "safety_message": eff["message"],
            })

        return Response({"courses": summary})


class StudentCourseDetailView(APIView):
    """
    Session-by-session attendance detail for a student's specific course.
    GET /api/reports/student/course/<pk>/
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        student = request.user
        if student.role != "student":
            return Response(
                {"error": "This endpoint is for students only."},
                status=status.HTTP_403_FORBIDDEN,
            )

        try:
            enrollment = Enrollment.objects.select_related(
                "course", "course__institution", "attendance_clearance", "attendance_clearance__cleared_by"
            ).get(
                student=student, course_id=pk, is_active=True
            )
        except Enrollment.DoesNotExist:
            return Response(
                {"error": "You are not enrolled in this course."},
                status=status.HTTP_404_NOT_FOUND,
            )

        course = enrollment.course
        sessions = list(
            AttendanceSession.objects.filter(course=course)
            .order_by("start_time", "id")
            .only("id", "start_time", "topic")
        )

        attended_session_ids = set(
            AttendanceRecord.objects.filter(
                enrollment=enrollment,
                session__deleted_at__isnull=True,
            ).values_list("session_id", flat=True)
        )

        session_log = []
        for i, s in enumerate(sessions):
            local_start = timezone.localtime(s.start_time)
            session_log.append({
                "session_id": s.id,
                "session_number": i + 1,
                "date": local_start.strftime("%d %b %Y"),
                "time": local_start.strftime("%I:%M %p").lstrip("0"),
                "start_time": s.start_time.isoformat(),
                "topic": s.topic or "",
                "present": s.id in attended_session_ids,
            })

        total_sessions = len(sessions)
        attended_count = len(attended_session_ids)
        eff = resolve_effective_attendance(
            attended_count,
            total_sessions,
            clearance=getattr(enrollment, "attendance_clearance", None),
            target_pct=ATTENDANCE_THRESHOLD,
        )

        return Response({
            "course_id": course.id,
            "course_name": course.name,
            "institution_name": course.institution.name if course.institution else None,
            "total_sessions": total_sessions,
            "attended_count": attended_count,
            "attendance_percentage": eff["attendance_percentage"],
            "raw_attendance_percentage": eff["raw_attendance_percentage"],
            "is_cleared": eff["is_cleared"],
            "clearance": eff["clearance"],
            "is_at_risk": (not eff["is_cleared"]) and eff["attendance_percentage"] < ATTENDANCE_THRESHOLD and total_sessions > 0,
            "safe_to_miss": eff["safe_to_miss"],
            "needed_to_recover": eff["needed_to_recover"],
            "safety_status": eff["status"],
            "safety_message": eff["message"],
            "session_log": session_log,
        })


class AdminBatchReportView(APIView):
    """
    Multi-subject batch/class attendance report for admins.
    GET /api/reports/admin/batch/?section_id=<id>
    GET /api/reports/admin/batch/?semester_id=<id>
    Optional query params: ?date_from=YYYY-MM-DD&date_to=YYYY-MM-DD
    """
    permission_classes = [IsAuthenticated, IsAdminUser]

    def get(self, request):
        raw_section_id = request.query_params.get("section_id")
        raw_semester_id = request.query_params.get("semester_id")

        if not raw_section_id and not raw_semester_id:
            return Response(
                {"error": "Please provide either section_id or semester_id."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        scope_mode = "section" if raw_section_id else "semester"
        selected_section = None
        selected_semester = None

        if scope_mode == "section":
            try:
                section_id = int(raw_section_id)
            except (TypeError, ValueError):
                return Response({"error": "Invalid section_id."}, status=status.HTTP_400_BAD_REQUEST)
            selected_section = (
                Section.objects.select_related("semester__department__institution")
                .filter(id=section_id)
                .first()
            )
            if not selected_section:
                return Response({"error": "Section not found."}, status=status.HTTP_404_NOT_FOUND)
            selected_semester = selected_section.semester
            department = selected_semester.department
            institution = department.institution
            assert_same_admin_scope(
                request.user,
                institution_id=institution.id,
                department_id=department.id,
            )
            sections = [selected_section]
        else:
            try:
                semester_id = int(raw_semester_id)
            except (TypeError, ValueError):
                return Response({"error": "Invalid semester_id."}, status=status.HTTP_400_BAD_REQUEST)
            selected_semester = (
                Semester.objects.select_related("department__institution")
                .filter(id=semester_id)
                .first()
            )
            if not selected_semester:
                return Response({"error": "Semester not found."}, status=status.HTTP_404_NOT_FOUND)
            department = selected_semester.department
            institution = department.institution
            assert_same_admin_scope(
                request.user,
                institution_id=institution.id,
                department_id=department.id,
            )
            sections = list(
                Section.objects.filter(semester=selected_semester)
                .select_related("semester__department__institution")
                .order_by("name", "id")
            )

        section_ids = [sec.id for sec in sections]
        section_name_map = {sec.id: sec.name for sec in sections}
        date_from, date_to = _parse_date_bounds(request)
        raw_from = request.query_params.get("date_from") or ""
        raw_to = request.query_params.get("date_to") or ""
        include_archived = str(request.query_params.get("include_archived", "")).lower() in ("1", "true", "yes")

        courses = (
            list(
                Course.objects.filter(section_id__in=section_ids)
                .select_related("institution", "department", "section", "section__semester")
                .prefetch_related("course_instructors__instructor")
                .order_by("name", "section__name", "id")
            )
            if section_ids
            else []
        )
        course_ids = [c.id for c in courses]

        # O(1) Redis MGET epoch signature scoped to institution + included courses
        epoch_namespaces = [f"admin:inst:{institution.id}"] + [f"course:{cid}" for cid in course_ids]
        epochs = get_epochs_many(epoch_namespaces)
        epoch_sig = "_".join(f"{ns}:{epochs[ns]}" for ns in epoch_namespaces)
        scope_key = f"sec{selected_section.id}" if selected_section else f"sem{selected_semester.id}"
        cache_key = f"view:admin_batch:{scope_key}:arch{int(include_archived)}:f{raw_from}:t{raw_to}:{epoch_sig}"
        etag = build_weak_etag(cache_key)
        if request_matches_etag(request, etag):
            return build_not_modified_response(etag)

        cached_payload = safe_cache_get(cache_key)
        if cached_payload is not None:
            return attach_etag_headers(Response(cached_payload), etag)

        # Fetch all students belonging to the selected section(s)
        User = get_user_model()
        student_map = {}
        if section_ids:
            for st in (
                User.objects.filter(role="student", section_id__in=section_ids)
                .only("id", "email", "full_name", "registration_number", "section_id")
                .order_by("email")
            ):
                student_map[st.id] = st

        # Batch fetch sessions, enrollments, clearances & records across all subjects (<= 3 queries)
        metrics_by_course = compute_multi_course_metrics(
            course_ids,
            date_from=date_from,
            date_to=date_to,
            include_archived=include_archived,
        )
        archived_enrollments_count = (
            Enrollment.objects.filter(course_id__in=course_ids, is_active=False).count()
            if course_ids
            else 0
        )

        # Preserve true chronological course session numbering even when date_from filters earlier classes
        prior_offsets = {}
        if date_from is not None and course_ids:
            prior_offsets = dict(
                AttendanceSession.objects.filter(course_id__in=course_ids, start_time__lt=date_from)
                .values("course_id")
                .annotate(cnt=Count("id"))
                .values_list("course_id", "cnt")
            )

        subjects_payload = []
        student_subjects_map = {}  # student_id -> {str(course_id): {...}}
        student_archived_section_name = {}  # student_id -> section name from course in this batch

        for course in courses:
            sessions, enrollments, attendance_set, session_present_counts, total_sessions = metrics_by_course.get(
                course.id, ([], [], set(), {}, 0)
            )
            prior_offset = prior_offsets.get(course.id, 0)
            enrolled_total = len(enrollments)

            session_list = []
            for i, s in enumerate(sessions):
                p_count = session_present_counts.get(s.id, 0)
                rate = calculate_attendance_percentage(p_count, enrolled_total) if enrolled_total > 0 else 0.0
                session_list.append({
                    "id": s.id,
                    "session_number": prior_offset + i + 1,
                    "start_time": s.start_time.isoformat() if s.start_time else None,
                    "topic": s.topic,
                    "is_replicated": s.is_replicated,
                    "present_count": p_count,
                    "attendance_rate": rate,
                })

            instructor_names = [
                ci.instructor.full_name or ci.instructor.email.split("@")[0]
                for ci in course.course_instructors.all()
            ]

            course_students_payload = []
            course_pct_sum = 0.0
            cleared_count = 0
            borderline_count = 0

            for enr in enrollments:
                st = enr.student
                if st.id not in student_map:
                    student_map[st.id] = st
                if st.section_id not in section_name_map and course.section:
                    student_archived_section_name.setdefault(st.id, course.section.name)

                student_sessions = {}
                attended_count = 0
                for s in sessions:
                    present = (enr.id, s.id) in attendance_set
                    student_sessions[str(s.id)] = present
                    if present:
                        attended_count += 1

                eff = resolve_effective_attendance(
                    attended_count,
                    total_sessions,
                    clearance=getattr(enr, "attendance_clearance", None),
                    target_pct=ATTENDANCE_THRESHOLD,
                )
                pct = eff["attendance_percentage"]
                course_pct_sum += pct
                reg_no = st.registration_number or derive_registration_number(st.email)
                tier = (
                    None
                    if (total_sessions == 0 or eff["is_cleared"])
                    else get_tier_for_percentage(pct)
                )
                if eff["is_cleared"]:
                    cleared_count += 1
                elif eff["is_borderline"]:
                    borderline_count += 1

                status_label = (
                    "N/A"
                    if total_sessions == 0
                    else "Cleared"
                    if eff["is_cleared"]
                    else "Clear"
                    if pct >= ATTENDANCE_THRESHOLD
                    else "Short"
                )

                course_students_payload.append({
                    "id": st.id,
                    "email": st.email,
                    "full_name": st.full_name,
                    "registration_number": reg_no,
                    "attended_count": attended_count,
                    "attendance_percentage": pct,
                    "raw_attendance_percentage": eff["raw_attendance_percentage"],
                    "is_cleared": eff["is_cleared"],
                    "clearance": eff["clearance"],
                    "is_borderline": eff["is_borderline"],
                    "gap_to_threshold": eff["gap_to_threshold"],
                    "sessions": student_sessions,
                    "tier": tier,
                })

                student_subjects_map.setdefault(st.id, {})[str(course.id)] = {
                    "enrolled": True,
                    "attended_count": attended_count,
                    "total_sessions": total_sessions,
                    "attendance_percentage": pct,
                    "raw_attendance_percentage": eff["raw_attendance_percentage"],
                    "is_cleared": eff["is_cleared"],
                    "status": status_label,
                }

            avg_course_pct = round(course_pct_sum / enrolled_total, 1) if (enrolled_total > 0 and total_sessions > 0) else 0.0

            subjects_payload.append({
                "course_id": course.id,
                "course_name": course.name,
                "institution_name": institution.name,
                "department_name": department.name,
                "semester_name": selected_semester.number,
                "section_id": course.section_id,
                "section_name": course.section.name if course.section else None,
                "instructor_names": instructor_names,
                "threshold": ATTENDANCE_THRESHOLD,
                "total_sessions": total_sessions,
                "enrolled_count": enrolled_total,
                "cleared_count": cleared_count,
                "borderline_count": borderline_count,
                "average_percentage": avg_course_pct,
                "session_list": session_list,
                "students": course_students_payload,
            })

        # Build unified student rows across all subjects in the batch
        students_payload = []
        overall_pct_sum = 0.0
        students_with_active_subjects = 0
        students_with_short = 0

        for st_id, st in student_map.items():
            reg_no = st.registration_number or derive_registration_number(st.email)
            st_subj_entries = student_subjects_map.get(st_id, {})
            subjects_dict = {}

            enrolled_subjects_count = 0
            overall_attended = 0
            overall_total_sessions = 0
            effective_pct_sum = 0.0
            active_session_subjects = 0
            short_subjects = 0

            for subj in subjects_payload:
                cid_str = str(subj["course_id"])
                entry = st_subj_entries.get(cid_str)
                if not entry:
                    subjects_dict[cid_str] = {"enrolled": False}
                    continue

                subjects_dict[cid_str] = entry
                enrolled_subjects_count += 1
                overall_attended += entry["attended_count"]
                overall_total_sessions += entry["total_sessions"]
                if entry["total_sessions"] > 0:
                    active_session_subjects += 1
                    effective_pct_sum += entry["attendance_percentage"]
                    if not entry["is_cleared"] and entry["attendance_percentage"] < ATTENDANCE_THRESHOLD:
                        short_subjects += 1

            # Weighted overall percentage based on total held sessions; respects cleared subjects at threshold
            if active_session_subjects > 0:
                overall_pct = round(effective_pct_sum / active_session_subjects, 1)
                overall_pct_sum += overall_pct
                students_with_active_subjects += 1
            else:
                overall_pct = 0.0

            if short_subjects > 0:
                students_with_short += 1

            overall_status = (
                "N/A"
                if active_session_subjects == 0
                else "Short"
                if short_subjects > 0
                else "Clear"
            )

            students_payload.append({
                "id": st.id,
                "email": st.email,
                "full_name": st.full_name,
                "registration_number": reg_no,
                "section_name": (
                    section_name_map.get(st.section_id)
                    or student_archived_section_name.get(st.id)
                    or (selected_section.name if selected_section else "")
                ),
                "subjects": subjects_dict,
                "enrolled_subjects_count": enrolled_subjects_count,
                "overall_attended": overall_attended,
                "overall_total_sessions": overall_total_sessions,
                "overall_percentage": overall_pct,
                "subjects_below_threshold": short_subjects,
                "overall_status": overall_status,
            })

        students_payload.sort(key=lambda s: ((s.get("registration_number") or "").lower(), s.get("email") or ""))

        batch_avg = (
            round(overall_pct_sum / students_with_active_subjects, 1)
            if students_with_active_subjects > 0
            else 0.0
        )

        payload = {
            "institution_id": institution.id,
            "institution_name": institution.name,
            "department_id": department.id,
            "department_name": department.name,
            "semester_id": selected_semester.id,
            "semester_name": selected_semester.number,
            "section_id": selected_section.id if selected_section else None,
            "section_name": selected_section.name if selected_section else "All Sections",
            "scope_mode": scope_mode,
            "include_archived": include_archived,
            "archived_enrollments_count": archived_enrollments_count,
            "date_from": raw_from or None,
            "date_to": raw_to or None,
            "threshold": ATTENDANCE_THRESHOLD,
            "total_students": len(students_payload),
            "total_subjects": len(subjects_payload),
            "batch_average_percentage": batch_avg,
            "students_with_short_attendance": students_with_short,
            "subjects": subjects_payload,
            "students": students_payload,
        }
        safe_cache_set(cache_key, payload, timeout=COURSE_REPORT_CACHE_TTL)
        return attach_etag_headers(Response(payload), etag)
