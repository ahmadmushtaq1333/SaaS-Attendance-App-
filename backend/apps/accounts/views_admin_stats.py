from datetime import timedelta
from django.contrib.auth import get_user_model
from django.db.models import Count, Q
from django.utils import timezone
from rest_framework import serializers, viewsets
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models.audit import AdminAuditLog
from apps.accounts.permissions import IsAdminUser
from apps.attendance.models import AttendanceRecord, AttendanceSession
from apps.courses.models import Course, Enrollment
from apps.institutions.models import Department, Institution
from shared.admin_scoping import scope_for_admin
from shared.cache_utils import (
    attach_etag_headers,
    build_not_modified_response,
    build_weak_etag,
    get_epochs_many,
    request_matches_etag,
    safe_cache_get,
    safe_cache_set,
)

User = get_user_model()
ADMIN_STATS_CACHE_TTL = 45
NOTIFICATIONS_CACHE_TTL = 20


def _scoped_users_qs(user):
    qs = User.objects.all()
    if user.is_superuser:
        return qs
    if getattr(user, "institution", None):
        qs = qs.filter(
            Q(institution=user.institution)
            | Q(section__semester__department__institution=user.institution)
            | Q(department__institution=user.institution)
        )
    if getattr(user, "department", None):
        qs = qs.filter(
            Q(department=user.department)
            | Q(section__semester__department=user.department)
        )
    return qs


class AdminAuditLogSerializer(serializers.ModelSerializer):
    actor_email = serializers.EmailField(source="actor.email", read_only=True)
    actor_name = serializers.CharField(source="actor.full_name", read_only=True)
    action_display = serializers.CharField(source="get_action_display", read_only=True)

    class Meta:
        model = AdminAuditLog
        fields = (
            "id",
            "actor",
            "actor_email",
            "actor_name",
            "action",
            "action_display",
            "target_type",
            "target_id",
            "target_label",
            "metadata",
            "created_at",
        )


class AdminAuditLogViewSet(viewsets.ReadOnlyModelViewSet):
    permission_classes = [IsAuthenticated, IsAdminUser]
    serializer_class = AdminAuditLogSerializer

    def get_queryset(self):
        qs = AdminAuditLog.objects.select_related("actor", "institution").all()
        if not self.request.user.is_superuser and getattr(self.request.user, "institution", None):
            qs = qs.filter(institution=self.request.user.institution)
        action_filter = self.request.query_params.get("action")
        if action_filter:
            qs = qs.filter(action=action_filter)
        return qs


class AdminStatsView(APIView):
    """
    Aggregated telemetry endpoint for the Admin Overview & KPIs.
    GET /api/admin/stats/
    """

    permission_classes = [IsAuthenticated, IsAdminUser]

    def get(self, request):
        user = request.user
        inst_id = getattr(user, "institution_id", None)
        dept_id = getattr(user, "department_id", None)
        scope_tag = "su" if user.is_superuser else f"i{inst_id or 0}_d{dept_id or 0}"
        epoch_ns = ["admin:superuser", "admin:all"] if user.is_superuser else [f"admin:inst:{inst_id or 0}", "admin:all"]
        epochs = get_epochs_many(epoch_ns)
        epoch_sig = "_".join(str(epochs[ns]) for ns in epoch_ns)

        cache_key = f"view:admin_stats:{scope_tag}:e{epoch_sig}"
        etag = build_weak_etag(cache_key)
        if request_matches_etag(request, etag):
            return build_not_modified_response(etag)

        cached_payload = safe_cache_get(cache_key)
        if cached_payload is not None:
            return attach_etag_headers(Response(cached_payload), etag)

        now = timezone.now()
        today = timezone.localdate()

        users_qs = _scoped_users_qs(user)
        user_aggs = users_qs.aggregate(
            total_users=Count("id", distinct=True),
            students=Count("id", filter=Q(role="student"), distinct=True),
            teachers=Count("id", filter=Q(role="teacher"), distinct=True),
            admins=Count("id", filter=Q(role="admin"), distinct=True),
            active_users=Count("id", filter=Q(is_active=True), distinct=True),
            unverified_users=Count("id", filter=Q(is_email_verified=False), distinct=True),
        )

        inst_qs = Institution.objects.all()
        if not user.is_superuser and getattr(user, "institution", None):
            inst_qs = inst_qs.filter(id=user.institution_id)

        courses_qs = scope_for_admin(user, Course.objects.select_related("department", "institution"))
        sessions_qs = scope_for_admin(
            user,
            AttendanceSession.objects.select_related("course", "course__department"),
            institution_field="course__institution",
            department_field="course__department",
        )

        active_sessions_qs = sessions_qs.filter(is_replicated=False, expiry_time__gt=now)
        active_sessions_count = active_sessions_qs.count()
        live_session_objs = list(
            active_sessions_qs.order_by("-start_time")[:6]
        )
        live_session_ids = [s.id for s in live_session_objs]
        live_course_ids = list({s.course_id for s in live_session_objs})
        live_present_map = (
            dict(
                AttendanceRecord.objects.filter(session_id__in=live_session_ids)
                .values("session_id")
                .annotate(cnt=Count("id"))
                .values_list("session_id", "cnt")
            )
            if live_session_ids
            else {}
        )
        live_enrolled_map = (
            dict(
                Enrollment.objects.filter(course_id__in=live_course_ids, is_active=True)
                .values("course_id")
                .annotate(cnt=Count("student_id", distinct=True))
                .values_list("course_id", "cnt")
            )
            if live_course_ids
            else {}
        )
        live_sessions = [
            {
                "id": s.id,
                "course_id": s.course_id,
                "course_name": s.course.name,
                "department_name": s.course.department.name if s.course.department else None,
                "start_time": s.start_time,
                "expiry_time": s.expiry_time,
                "present_count": live_present_map.get(s.id, 0),
                "enrolled_count": live_enrolled_map.get(s.course_id, 0),
            }
            for s in live_session_objs
        ]

        # ── Real 7-day attendance & session activity ───────────────────────────
        start_day = today - timedelta(days=6)
        recent_sessions = list(
            sessions_qs.filter(start_time__date__gte=start_day)
            .annotate(
                present_count=Count("records", distinct=True),
                enrolled_count=Count(
                    "course__enrollments",
                    filter=Q(course__enrollments__is_active=True),
                    distinct=True,
                ),
            )
            .only("id", "start_time", "course_id")
        )

        day_buckets = {}
        for i in range(7):
            d = start_day + timedelta(days=i)
            day_buckets[d] = {
                "date": d.isoformat(),
                "label": d.strftime("%a"),
                "sessions_count": 0,
                "scans_count": 0,
                "expected_count": 0,
                "attendance_rate": 0.0,
            }

        for sess in recent_sessions:
            local_dt = timezone.localtime(sess.start_time).date()
            if local_dt in day_buckets:
                b = day_buckets[local_dt]
                b["sessions_count"] += 1
                b["scans_count"] += sess.present_count
                b["expected_count"] += sess.enrolled_count

        activity_7d = []
        total_scans_7d = 0
        total_expected_7d = 0
        for d in sorted(day_buckets.keys()):
            b = day_buckets[d]
            if b["expected_count"] > 0:
                b["attendance_rate"] = round((b["scans_count"] / b["expected_count"]) * 100, 1)
            total_scans_7d += b["scans_count"]
            total_expected_7d += b["expected_count"]
            activity_7d.append(b)

        overall_rate_7d = round((total_scans_7d / total_expected_7d) * 100, 1) if total_expected_7d > 0 else 0.0

        # ── Department health breakdown (batched O(1) queries instead of 6*N) ──
        depts = list(
            scope_for_admin(
                user,
                Department.objects.select_related("institution"),
                institution_field="institution",
                department_field="id",
            )[:6]
        )
        dept_ids = [d.id for d in depts]
        department_health = []
        if dept_ids:
            dept_course_counts = dict(
                Course.objects.filter(department_id__in=dept_ids)
                .values("department_id")
                .annotate(cnt=Count("id"))
                .values_list("department_id", "cnt")
            )
            # Map each course in these departments to its department and enrollment count
            dept_courses_list = list(
                Course.objects.filter(department_id__in=dept_ids).values_list("id", "department_id")
            )
            course_to_dept = {cid: did for cid, did in dept_courses_list}
            all_dept_course_ids = list(course_to_dept.keys())

            course_enroll_map = (
                dict(
                    Enrollment.objects.filter(course_id__in=all_dept_course_ids, is_active=True)
                    .values("course_id")
                    .annotate(cnt=Count("student_id", distinct=True))
                    .values_list("course_id", "cnt")
                )
                if all_dept_course_ids
                else {}
            )
            course_sess_map = (
                dict(
                    AttendanceSession.objects.filter(course_id__in=all_dept_course_ids)
                    .values("course_id")
                    .annotate(cnt=Count("id"))
                    .values_list("course_id", "cnt")
                )
                if all_dept_course_ids
                else {}
            )
            dept_records_map = (
                dict(
                    AttendanceRecord.objects.filter(
                        session__course_id__in=all_dept_course_ids,
                        session__deleted_at__isnull=True,
                    )
                    .values("session__course__department_id")
                    .annotate(cnt=Count("id"))
                    .values_list("session__course__department_id", "cnt")
                )
                if all_dept_course_ids
                else {}
            )

            # Distinct students per department across section, direct department, or course enrollment (3 flat queries)
            dept_student_sets = {did: set() for did in dept_ids}
            for sid, did in User.objects.filter(
                role="student", department_id__in=dept_ids
            ).values_list("id", "department_id"):
                dept_student_sets[did].add(sid)
            for sid, did in User.objects.filter(
                role="student", section__semester__department_id__in=dept_ids
            ).values_list("id", "section__semester__department_id"):
                dept_student_sets[did].add(sid)
            if all_dept_course_ids:
                for sid, cid in Enrollment.objects.filter(
                    course_id__in=all_dept_course_ids,
                    is_active=True,
                    student__role="student",
                ).values_list("student_id", "course_id"):
                    did = course_to_dept.get(cid)
                    if did is not None:
                        dept_student_sets[did].add(sid)

            # Roll up session counts, enrollment counts, and expected attendance per department in memory
            dept_sess_totals = {did: 0 for did in dept_ids}
            dept_enroll_totals = {did: 0 for did in dept_ids}
            dept_expected_totals = {did: 0 for did in dept_ids}
            for cid, did in dept_courses_list:
                s_cnt = course_sess_map.get(cid, 0)
                e_cnt = course_enroll_map.get(cid, 0)
                dept_sess_totals[did] += s_cnt
                dept_enroll_totals[did] += e_cnt
                dept_expected_totals[did] += s_cnt * e_cnt

            for dept in depts:
                sum_pres = dept_records_map.get(dept.id, 0)
                sum_enr = dept_expected_totals.get(dept.id, 0)
                dept_sess_count = dept_sess_totals.get(dept.id, 0)
                dept_enroll_count = dept_enroll_totals.get(dept.id, 0)
                rate = (
                    round((sum_pres / sum_enr) * 100, 1)
                    if sum_enr > 0
                    else (100.0 if dept_sess_count == 0 and dept_enroll_count > 0 else 0.0)
                )
                department_health.append({
                    "id": dept.id,
                    "name": dept.name,
                    "institution_name": dept.institution.name,
                    "student_count": len(dept_student_sets[dept.id]),
                    "course_count": dept_course_counts.get(dept.id, 0),
                    "attendance_rate": rate,
                    "records_count": sum_pres,
                })

        # ── At-risk students (<75% in at least one course with >=1 session, excluding cleared) ───
        at_risk_student_ids = set()
        enrollments = (
            Enrollment.objects.filter(
                course__in=courses_qs,
                is_active=True,
                attendance_clearance__isnull=True,
            )
            .values("id", "student_id", "course_id")
        )
        course_session_totals = dict(
            sessions_qs.values("course_id").annotate(cnt=Count("id")).values_list("course_id", "cnt")
        )
        enrollment_attended = dict(
            AttendanceRecord.objects.filter(
                enrollment__course__in=courses_qs,
                session__deleted_at__isnull=True,
            )
            .values("enrollment_id")
            .annotate(cnt=Count("id"))
            .values_list("enrollment_id", "cnt")
        )
        for enr in enrollments:
            total_s = course_session_totals.get(enr["course_id"], 0)
            if total_s > 0:
                attended = enrollment_attended.get(enr["id"], 0)
                if (attended / total_s) * 100 < 75.0:
                    at_risk_student_ids.add(enr["student_id"])

        # ── Recent Audit Activity ──────────────────────────────────────────────
        audit_qs = AdminAuditLog.objects.select_related("actor").all()
        if not user.is_superuser and getattr(user, "institution", None):
            audit_qs = audit_qs.filter(institution=user.institution)
        recent_activity = AdminAuditLogSerializer(audit_qs[:8], many=True).data

        total_users = user_aggs["total_users"] or 0
        active_users = user_aggs["active_users"] or 0

        payload = {
            "counts": {
                "total_users": total_users,
                "students": user_aggs["students"] or 0,
                "teachers": user_aggs["teachers"] or 0,
                "admins": user_aggs["admins"] or 0,
                "active_users": active_users,
                "active_pct": round((active_users / total_users) * 100) if total_users else 0,
                "unverified_users": user_aggs["unverified_users"] or 0,
                "institutions": inst_qs.count(),
                "courses": courses_qs.count(),
                "active_sessions": active_sessions_count,
            },
            "activity_7d": activity_7d,
            "overall_rate_7d": overall_rate_7d,
            "department_health": department_health,
            "live_sessions": live_sessions,
            "needs_attention": {
                "unverified_users": user_aggs["unverified_users"] or 0,
                "active_sessions": active_sessions_count,
                "at_risk_students": len(at_risk_student_ids),
            },
            "recent_activity": recent_activity,
        }
        safe_cache_set(cache_key, payload, timeout=ADMIN_STATS_CACHE_TTL)
        return attach_etag_headers(Response(payload), etag)


class NotificationsView(APIView):
    """
    Role-aware in-app notifications feed for the top navigation Bell menu.
    GET /api/auth/notifications/
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        inst_id = getattr(user, "institution_id", None)
        if user.is_superuser:
            notif_epochs = get_epochs_many(["admin:superuser", "admin:all"])
            epoch_sig = f"{notif_epochs['admin:superuser']}_{notif_epochs['admin:all']}"
        else:
            notif_epochs = get_epochs_many([f"admin:inst:{inst_id or 0}", "admin:all"])
            epoch_sig = f"{notif_epochs[f'admin:inst:{inst_id or 0}']}_{notif_epochs['admin:all']}"

        cache_key = f"view:notifications:u{user.id}:{user.role}:e{epoch_sig}"
        cached_payload = safe_cache_get(cache_key)
        if cached_payload is not None:
            return Response(cached_payload)

        now = timezone.now()
        items = []

        if user.role == "admin" or user.is_staff:
            users_qs = _scoped_users_qs(user)
            unverified_count = users_qs.filter(is_email_verified=False).count()
            if unverified_count > 0:
                items.append({
                    "id": "unverified-users",
                    "type": "warning",
                    "title": f"{unverified_count} unverified account{'s' if unverified_count != 1 else ''}",
                    "subtitle": "Pending email OTP activation",
                    "target_tab": "users",
                    "timestamp": now.isoformat(),
                })

            sessions_qs = scope_for_admin(
                user,
                AttendanceSession.objects.select_related("course"),
                institution_field="course__institution",
                department_field="course__department",
            )
            live_count = sessions_qs.filter(is_replicated=False, expiry_time__gt=now).count()
            if live_count > 0:
                items.append({
                    "id": "live-sessions",
                    "type": "info",
                    "title": f"{live_count} live QR session{'s' if live_count != 1 else ''} running",
                    "subtitle": "Active classroom attendance windows",
                    "target_tab": "sessions",
                    "timestamp": now.isoformat(),
                })

            audit_qs = AdminAuditLog.objects.select_related("actor").all()
            if not user.is_superuser and getattr(user, "institution", None):
                audit_qs = audit_qs.filter(institution=user.institution)
            for log in audit_qs[:5]:
                items.append({
                    "id": f"audit-{log.id}",
                    "type": "audit",
                    "title": log.get_action_display(),
                    "subtitle": log.target_label or (log.actor.email if log.actor else "System"),
                    "target_tab": "overview",
                    "timestamp": log.created_at.isoformat(),
                })

        elif user.role == "teacher":
            from apps.attendance.session_numbers import build_course_session_number_map
            live_sessions = list(
                AttendanceSession.objects.filter(
                    course__course_instructors__instructor=user,
                    is_replicated=False,
                    expiry_time__gt=now,
                ).select_related("course")[:3]
            )
            sess_num_map = build_course_session_number_map([s.course_id for s in live_sessions])
            for sess in live_sessions:
                sess_num = sess_num_map.get(sess.id)
                label = f"{sess.course.name} · Session {sess_num}" if sess_num else sess.course.name
                items.append({
                    "id": f"teacher-live-{sess.id}",
                    "type": "info",
                    "title": f"Live: {label}",
                    "subtitle": "QR rotation window is currently active",
                    "target_view": "dashboard",
                    "timestamp": sess.start_time.isoformat(),
                })

        elif user.role == "student":
            enrollments = list(
                Enrollment.objects.filter(
                    student=user,
                    is_active=True,
                    attendance_clearance__isnull=True,
                ).select_related("course")
            )
            if enrollments:
                course_ids = [e.course_id for e in enrollments]
                enr_ids = [e.id for e in enrollments]
                course_session_totals = dict(
                    AttendanceSession.objects.filter(course_id__in=course_ids)
                    .values("course_id")
                    .annotate(cnt=Count("id"))
                    .values_list("course_id", "cnt")
                )
                enr_attended_totals = dict(
                    AttendanceRecord.objects.filter(
                        enrollment_id__in=enr_ids,
                        session__deleted_at__isnull=True,
                    )
                    .values("enrollment_id")
                    .annotate(cnt=Count("id"))
                    .values_list("enrollment_id", "cnt")
                )
                for enr in enrollments:
                    total_s = course_session_totals.get(enr.course_id, 0)
                    if total_s > 0:
                        att = enr_attended_totals.get(enr.id, 0)
                        pct = round((att / total_s) * 100, 1)
                        if pct < 75.0:
                            items.append({
                                "id": f"risk-{enr.course_id}",
                                "type": "warning",
                                "title": f"{enr.course.name}: {pct}% attendance",
                                "subtitle": "Below the 75% minimum threshold",
                                "target_view": "dashboard",
                                "timestamp": now.isoformat(),
                            })

        payload = {
            "unread_count": len(items),
            "items": items,
        }
        safe_cache_set(cache_key, payload, timeout=NOTIFICATIONS_CACHE_TTL)
        return Response(payload)
