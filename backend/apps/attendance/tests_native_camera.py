from datetime import timedelta
import uuid

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.attendance.models import AttendanceRecord, AttendanceSession, QRToken
from apps.attendance.qr_service import (
    FORCE_EXPIRE_OFFSET_SECONDS,
    build_qr_scan_url,
    extract_token_uuid,
    get_or_create_active_token,
)
from apps.courses.models import Course, CourseInstructor, Enrollment
from apps.institutions.models import Department, Institution

User = get_user_model()


class NativeCameraQRTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.institution = Institution.objects.create(name="Quorum Uni", slug="quorum-uni")
        self.department = Department.objects.create(name="CS", institution=self.institution)
        self.teacher = User.objects.create_user(
            email="prof@quorum.edu", password="password123", role="teacher", institution=self.institution
        )
        self.student = User.objects.create_user(
            email="ali@quorum.edu", password="password123", role="student", institution=self.institution
        )
        self.course = Course.objects.create(
            name="Operating Systems", institution=self.institution, department=self.department
        )
        CourseInstructor.objects.create(course=self.course, instructor=self.teacher, is_primary=True)
        Enrollment.objects.create(student=self.student, course=self.course)

    def test_extract_token_uuid_variants(self):
        raw = str(uuid.uuid4())
        self.assertEqual(extract_token_uuid(raw), raw)
        self.assertEqual(extract_token_uuid(raw.upper()), raw)
        self.assertEqual(extract_token_uuid(f"https://quorum.vercel.app/scan?t={raw}"), raw)
        self.assertEqual(extract_token_uuid(f"quorum://scan?t={raw}&extra=1"), raw)
        self.assertEqual(extract_token_uuid(f"https://quorum.vercel.app/scan?token={raw}"), raw)
        self.assertIsNone(extract_token_uuid("not-a-uuid"))
        self.assertIsNone(extract_token_uuid("https://quorum.vercel.app/scan?t=bad"))
        self.assertIsNone(extract_token_uuid(""))
        self.assertIsNone(extract_token_uuid(None))

    @override_settings(PUBLIC_WEB_URL="https://quorum.app/", EXPECTED_ORIGIN="", VERCEL_DOMAIN="")
    def test_build_qr_scan_url_prefers_public_web_url(self):
        tok = str(uuid.uuid4())
        self.assertEqual(build_qr_scan_url(tok), f"https://quorum.app/scan?t={tok}")

    @override_settings(PUBLIC_WEB_URL="", EXPECTED_ORIGIN="https://yourdomain.com", VERCEL_DOMAIN="quorum-web.vercel.app")
    def test_build_qr_scan_url_ignores_placeholder_and_uses_vercel(self):
        tok = str(uuid.uuid4())
        self.assertEqual(build_qr_scan_url(tok), f"https://quorum-web.vercel.app/scan?t={tok}")

    @override_settings(PUBLIC_WEB_URL="", EXPECTED_ORIGIN="", VERCEL_DOMAIN="")
    def test_build_qr_scan_url_fallback_to_uuid(self):
        tok = str(uuid.uuid4())
        self.assertEqual(build_qr_scan_url(tok), tok)

    @override_settings(PUBLIC_WEB_URL="https://quorum.app")
    def test_session_qr_endpoint_includes_scan_url(self):
        now = timezone.now()
        session = AttendanceSession.objects.create(
            course=self.course, topic="Deadlocks", expiry_time=now + timedelta(minutes=30)
        )
        self.client.force_authenticate(user=self.teacher)
        res = self.client.get(f"/api/sessions/{session.id}/qr/?lightweight=1")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["scan_url"], f"https://quorum.app/scan?t={res.data['token_uuid']}")

    def test_mark_accepts_universal_url_and_returns_course_metadata(self):
        now = timezone.now()
        session = AttendanceSession.objects.create(
            course=self.course, topic="Virtual Memory", expiry_time=now + timedelta(minutes=30)
        )
        token = QRToken.objects.create(session=session, expiry_time=now + timedelta(seconds=10))
        self.client.force_authenticate(user=self.student)

        url_payload = f"https://quorum.app/scan?t={token.token_uuid}"
        res = self.client.post("/api/attendance/mark/", {"token_uuid": url_payload, "source": "native_camera"})
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.data["course_name"], "Operating Systems")
        self.assertEqual(res.data["session_topic"], "Virtual Memory")

        # Duplicate scan also includes course metadata
        dup = self.client.post("/api/attendance/mark/", {"token_uuid": url_payload, "source": "native_camera"})
        self.assertEqual(dup.status_code, 200)
        self.assertTrue(dup.data["already_recorded"])
        self.assertEqual(dup.data["course_name"], "Operating Systems")

    def test_grace_window_in_app_vs_native_camera(self):
        now = timezone.now()
        session = AttendanceSession.objects.create(
            course=self.course, expiry_time=now + timedelta(minutes=30)
        )
        # Token expired 7 seconds ago: outside 5s in_app grace, inside 10s native_camera grace
        token_7s = QRToken.objects.create(session=session, expiry_time=now - timedelta(seconds=7))
        self.client.force_authenticate(user=self.student)

        in_app_res = self.client.post(
            "/api/attendance/mark/", {"token_uuid": str(token_7s.token_uuid), "source": "in_app"}
        )
        self.assertEqual(in_app_res.status_code, 400)
        self.assertEqual(in_app_res.data["code"], "TOKEN_EXPIRED")

        native_res = self.client.post(
            "/api/attendance/mark/", {"token_uuid": str(token_7s.token_uuid), "source": "native_camera"}
        )
        self.assertEqual(native_res.status_code, 201)

        # Token expired 12 seconds ago: rejected for native_camera too
        token_12s = QRToken.objects.create(session=session, expiry_time=now - timedelta(seconds=12))
        expired_native = self.client.post(
            "/api/attendance/mark/", {"token_uuid": str(token_12s.token_uuid), "source": "native_camera"}
        )
        self.assertEqual(expired_native.status_code, 400)
        self.assertEqual(expired_native.data["code"], "TOKEN_EXPIRED")

    def test_force_rotate_immediately_invalidates_native_camera_scans(self):
        now = timezone.now()
        session = AttendanceSession.objects.create(
            course=self.course, expiry_time=now + timedelta(minutes=30)
        )
        old_token = get_or_create_active_token(session, interval=10)
        self.assertGreaterEqual(FORCE_EXPIRE_OFFSET_SECONDS, 15)

        # Force rotate
        new_token = get_or_create_active_token(session, interval=10, force=True)
        self.assertNotEqual(old_token.token_uuid, new_token.token_uuid)

        self.client.force_authenticate(user=self.student)
        res = self.client.post(
            "/api/attendance/mark/", {"token_uuid": str(old_token.token_uuid), "source": "native_camera"}
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.data["code"], "TOKEN_EXPIRED")

    def test_pause_and_stop_immediately_invalidate_native_camera_scans(self):
        now = timezone.now()
        session = AttendanceSession.objects.create(
            course=self.course, expiry_time=now + timedelta(minutes=30)
        )
        tok = get_or_create_active_token(session, interval=10)

        self.client.force_authenticate(user=self.teacher)
        pause_res = self.client.patch(f"/api/sessions/{session.id}/", {"is_paused": True})
        self.assertEqual(pause_res.status_code, 200)

        self.client.force_authenticate(user=self.student)
        paused_scan = self.client.post(
            "/api/attendance/mark/", {"token_uuid": str(tok.token_uuid), "source": "native_camera"}
        )
        self.assertEqual(paused_scan.status_code, 400)

        # Resume and stop
        self.client.force_authenticate(user=self.teacher)
        self.client.patch(f"/api/sessions/{session.id}/", {"is_paused": False})
        tok2 = get_or_create_active_token(session, interval=10)
        stop_res = self.client.post(f"/api/sessions/{session.id}/stop/")
        self.assertEqual(stop_res.status_code, 200)

        self.client.force_authenticate(user=self.student)
        stopped_scan = self.client.post(
            "/api/attendance/mark/", {"token_uuid": str(tok2.token_uuid), "source": "native_camera"}
        )
        self.assertEqual(stopped_scan.status_code, 400)

    def test_offline_sync_accepts_universal_urls(self):
        now = timezone.now()
        session = AttendanceSession.objects.create(
            course=self.course, start_time=now - timedelta(minutes=5), expiry_time=now + timedelta(minutes=30)
        )
        token = QRToken.objects.create(session=session, expiry_time=now + timedelta(seconds=10))
        self.client.force_authenticate(user=self.student)

        res = self.client.post(
            "/api/attendance/sync/",
            {"records": [{"token_uuid": f"https://quorum.app/scan?t={token.token_uuid}", "timestamp": now.isoformat()}]},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["success_count"], 1)
        self.assertTrue(AttendanceRecord.objects.filter(session=session).exists())

    def test_student_course_detail_includes_topic_and_start_time(self):
        now = timezone.now()
        AttendanceSession.objects.create(
            course=self.course, topic="Scheduling Algorithms", start_time=now, expiry_time=now + timedelta(minutes=30)
        )
        self.client.force_authenticate(user=self.student)
        res = self.client.get(f"/api/reports/student/course/{self.course.id}/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.data["session_log"]), 1)
        self.assertEqual(res.data["session_log"][0]["topic"], "Scheduling Algorithms")
        self.assertIn("start_time", res.data["session_log"][0])
