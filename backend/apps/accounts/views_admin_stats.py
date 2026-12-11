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

User = get_user_model()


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

        active_sessions_qs = sessions_qs.filter(is_replicated=False, expiry_time__gt=now).annotate(
            present_count=Count("records", distinct=True),
            enrolled_count=Count("course__enrollments", distinct=True),
        )
        live_sessions = [
            {
                "id": s.id,
                "course_id": s.course_id,
                "course_name": s.course.name,
                "department_name": s.course.department.name if s.course.department else None,
                "start_time": s.start_time,
                "expiry_time": s.expiry_time,
                "present_count": s.present_count,
                "enrolled_count": s.enrolled_count,
            }
            for s in active_sessions_qs.order_by("-start_time")[:6]
        ]

        # ── Real 7-day attendance & session activity ───────────────────────────
        start_day = today - timedelta(days=6)
        recent_sessions = list(
            sessions_qs.filter(start_time__date__gte=start_day)
            .annotate(
                present_count=Count("records", distinct=True),
                enrolled_count=Count("course__enrollments", distinct=True),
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

        # ── Department health breakdown ────────────────────────────────────────
        depts_qs = scope_for_admin(
            user,
            Department.objects.select_related("institution"),
            institution_field="institution",
            department_field="id",
        )
        department_health = []
        for dept in depts_qs[:6]:
            dept_courses = Course.objects.filter(department=dept)
            dept_students = User.objects.filter(
                Q(role="student"),
                Q(section__semester__department=dept)
                | Q(department=dept)
                | Q(enrollments__course__in=dept_courses),
            ).distinct().count()
            dept_sess_count = AttendanceSession.objects.filter(course__in=dept_courses).count()
            dept_enroll_count = Enrollment.objects.filter(course__in=dept_courses).count()
            dept_records_count = AttendanceRecord.objects.filter(session__course__in=dept_courses).count()
            # Average attendance across sessions in this dept
            dept_sessions_with_enroll = AttendanceSession.objects.filter(
                course__in=dept_courses
            ).annotate(
                pres=Count("records", distinct=True),
                enr=Count("course__enrollments", distinct=True),
            )
            sum_pres = sum(s.pres for s in dept_sessions_with_enroll)
            sum_enr = sum(s.enr for s in dept_sessions_with_enroll)
            rate = round((sum_pres / sum_enr) * 100, 1) if sum_enr > 0 else (100.0 if dept_sess_count == 0 and dept_enroll_count > 0 else 0.0)
            department_health.append({
                "id": dept.id,
                "name": dept.name,
                "institution_name": dept.institution.name,
                "student_count": dept_students,
                "course_count": dept_courses.count(),
                "attendance_rate": rate,
                "records_count": dept_records_count,
            })

        # ── At-risk students (<75% in at least one course with >=1 session) ───
        at_risk_student_ids = set()
        enrollments = (
            Enrollment.objects.filter(course__in=courses_qs)
            .values("id", "student_id", "course_id")
        )
        course_session_totals = dict(
            sessions_qs.values("course_id").annotate(cnt=Count("id")).values_list("course_id", "cnt")
        )
        enrollment_attended = dict(
            AttendanceRecord.objects.filter(enrollment__course__in=courses_qs)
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

        return Response({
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
                "active_sessions": active_sessions_qs.count(),
            },
            "activity_7d": activity_7d,
            "overall_rate_7d": overall_rate_7d,
            "department_health": department_health,
            "live_sessions": live_sessions,
            "needs_attention": {
                "unverified_users": user_aggs["unverified_users"] or 0,
                "active_sessions": active_sessions_qs.count(),
                "at_risk_students": len(at_risk_student_ids),
            },
            "recent_activity": recent_activity,
        })


class NotificationsView(APIView):
    """
    Role-aware in-app notifications feed for the top navigation Bell menu.
    GET /api/auth/notifications/
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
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
            live_sessions = AttendanceSession.objects.filter(
                course__course_instructors__instructor=user,
                is_replicated=False,
                expiry_time__gt=now,
            ).select_related("course")
            for sess in live_sessions[:3]:
                items.append({
                    "id": f"teacher-live-{sess.id}",
                    "type": "info",
                    "title": f"Live session: {sess.course.name}",
                    "subtitle": "QR rotation window is currently active",
                    "target_view": "dashboard",
                    "timestamp": sess.start_time.isoformat(),
                })

        elif user.role == "student":
            enrollments = Enrollment.objects.filter(student=user).select_related("course")
            for enr in enrollments:
                total_s = AttendanceSession.objects.filter(course=enr.course).count()
                if total_s > 0:
                    att = AttendanceRecord.objects.filter(enrollment=enr).count()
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

        return Response({
            "unread_count": len(items),
            "items": items,
        })
