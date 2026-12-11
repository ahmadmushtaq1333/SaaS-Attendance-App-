from datetime import timedelta
from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from apps.accounts.daily_device_lock import DailyDeviceLockService
from apps.accounts.models import DailyDeviceLock
from apps.accounts.models.audit import AdminAuditLog
from apps.accounts.models.webauthn import WebAuthnCredential
from apps.attendance.models import AttendanceRecord, AttendanceSession
from apps.courses.models import Course, CourseInstructor, Enrollment
from apps.institutions.models import Department, Institution, Section, Semester

User = get_user_model()


class AdminDashboardApiTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.inst = Institution.objects.create(name="Test University", slug="testu", domain="testu.edu")
        self.other_inst = Institution.objects.create(name="Other University", slug="otheru", domain="otheru.edu")

        self.dept = Department.objects.create(name="Computer Science", institution=self.inst)
        self.sem = Semester.objects.create(number="4", department=self.dept)
        self.sec = Section.objects.create(name="Section A", semester=self.sem)

        self.other_dept = Department.objects.create(name="Physics", institution=self.other_inst)
        self.other_sem = Semester.objects.create(number="1", department=self.other_dept)
        self.other_sec = Section.objects.create(name="Section X", semester=self.other_sem)

        self.superuser = User.objects.create_superuser(
            email="super@testu.edu", password="Password123!", full_name="Super Admin"
        )
        self.inst_admin = User.objects.create_user(
            email="admin@testu.edu",
            password="Password123!",
            role="admin",
            institution=self.inst,
            full_name="Inst Admin",
            is_email_verified=True,
        )
        self.teacher = User.objects.create_user(
            email="teacher@testu.edu",
            password="Password123!",
            role="teacher",
            institution=self.inst,
            department=self.dept,
            full_name="Dr. Ali",
            is_email_verified=True,
        )
        self.student1 = User.objects.create_user(
            email="22f001@testu.edu",
            password="Password123!",
            role="student",
            section=self.sec,
            full_name="Zara Ahmed",
            is_email_verified=False,
        )
        self.student2 = User.objects.create_user(
            email="22f002@testu.edu",
            password="Password123!",
            role="student",
            section=self.sec,
            full_name="Omar Tariq",
            is_email_verified=True,
        )
        self.other_student = User.objects.create_user(
            email="99x001@otheru.edu",
            password="Password123!",
            role="student",
            section=self.other_sec,
            full_name="Other Student",
            is_email_verified=False,
        )

        self.course = Course.objects.create(
            name="CS-204 Data Structures",
            institution=self.inst,
            department=self.dept,
            section=self.sec,
        )
        CourseInstructor.objects.create(course=self.course, instructor=self.teacher, is_primary=True)
        self.enr1 = Enrollment.objects.create(student=self.student1, course=self.course)
        self.enr2 = Enrollment.objects.create(student=self.student2, course=self.course)

        now = timezone.now()
        self.live_session = AttendanceSession.objects.create(
            course=self.course,
            start_time=now - timedelta(minutes=10),
            expiry_time=now + timedelta(minutes=50),
        )
        AttendanceRecord.objects.create(
            enrollment=self.enr2,
            session=self.live_session,
            timestamp=now,
            sync_status="synced",
        )

    def test_admin_stats_scoped_and_aggregated(self):
        self.client.force_authenticate(user=self.inst_admin)
        res = self.client.get("/api/admin/stats/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        counts = res.data["counts"]
        self.assertEqual(counts["institutions"], 1)
        self.assertEqual(counts["courses"], 1)
        self.assertEqual(counts["students"], 2)  # excludes other_student
        self.assertEqual(counts["teachers"], 1)
        self.assertEqual(counts["active_sessions"], 1)
        self.assertEqual(len(res.data["activity_7d"]), 7)
        self.assertEqual(res.data["needs_attention"]["at_risk_students"], 1)  # student1 missed the 1 session
        self.assertEqual(len(res.data["live_sessions"]), 1)

    def test_bulk_action_respects_scope_and_creates_audit_log(self):
        WebAuthnCredential.objects.create(
            user=self.student1,
            credential_id=b"cred-1",
            public_key=b"pub-1",
            sign_count=0,
        )
        DailyDeviceLock.objects.create(
            device_fingerprint="a" * 64,
            user=self.student1,
            date=timezone.localdate(),
        )
        self.client.force_authenticate(user=self.inst_admin)
        res = self.client.post(
            "/api/admin/users/bulk-action/",
            {
                "user_ids": [self.student1.id, self.other_student.id],
                "action": "verify_email",
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["affected_count"], 1)  # other_student is out of scope
        self.student1.refresh_from_db()
        self.other_student.refresh_from_db()
        self.assertTrue(self.student1.is_email_verified)
        self.assertFalse(self.other_student.is_email_verified)
        self.assertTrue(AdminAuditLog.objects.filter(action="bulk_user_action").exists())

        # Bulk reset passkey
        res2 = self.client.post(
            "/api/admin/users/bulk-action/",
            {"user_ids": [self.student1.id], "action": "reset_passkey"},
            format="json",
        )
        self.assertEqual(res2.status_code, status.HTTP_200_OK)
        self.assertFalse(WebAuthnCredential.objects.filter(user=self.student1).exists())

    def test_reset_passkey_and_session_force_reset_emit_audit_logs(self):
        self.client.force_authenticate(user=self.inst_admin)
        res = self.client.post(f"/api/admin/users/{self.student1.id}/reset-passkey/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertTrue(
            AdminAuditLog.objects.filter(action="reset_passkey", target_id=self.student1.id).exists()
        )

        res_sess = self.client.post(
            "/api/admin/sessions/reset/", {"session_id": self.live_session.id}, format="json"
        )
        self.assertEqual(res_sess.status_code, status.HTTP_200_OK)
        self.assertTrue(
            AdminAuditLog.objects.filter(
                action="session_force_reset", target_id=self.live_session.id
            ).exists()
        )

        logs_res = self.client.get("/api/admin/audit-logs/")
        self.assertEqual(logs_res.status_code, status.HTTP_200_OK)
        self.assertGreaterEqual(logs_res.data["count"], 2)

    def test_daily_device_lock_uses_localdate(self):
        fp = "f" * 64
        DailyDeviceLockService.verify(self.student1, fp)
        lock = DailyDeviceLock.objects.get(user=self.student1, device_fingerprint=fp)
        self.assertEqual(lock.date, timezone.localdate())

    def test_notifications_endpoint_for_admin_teacher_student(self):
        self.client.force_authenticate(user=self.inst_admin)
        admin_res = self.client.get("/api/auth/notifications/")
        self.assertEqual(admin_res.status_code, status.HTTP_200_OK)
        self.assertGreaterEqual(admin_res.data["unread_count"], 1)

        self.client.force_authenticate(user=self.teacher)
        teacher_res = self.client.get("/api/auth/notifications/")
        self.assertEqual(teacher_res.status_code, status.HTTP_200_OK)
        self.assertGreaterEqual(teacher_res.data["unread_count"], 1)

        self.client.force_authenticate(user=self.student1)
        student_res = self.client.get("/api/auth/notifications/")
        self.assertEqual(student_res.status_code, status.HTTP_200_OK)
        self.assertGreaterEqual(student_res.data["unread_count"], 1)
