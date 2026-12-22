"""
Automated regression & verification tests for Quorum's zero-cost Redis setup,
campus-Wi-Fi-safe atomic rate limiter, multi-tenant O(1) response & ETag caching,
QR hot-path optimization, batched offline sync, lightweight background email
dispatch, and /api/health/ diagnostics.
"""
from datetime import timedelta
import os
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.attendance.models import AttendanceRecord, AttendanceSession, QRToken
from apps.attendance.qr_service import (
    get_cached_qr_validation,
    get_or_create_active_token,
    prune_expired_qr_tokens_throttled,
)
from apps.courses.models import Course, CourseInstructor, Enrollment
from apps.institutions.models import Department, Institution
from shared.redis_config import (
    EMBEDDED_REDIS_DEFAULT_URL,
    build_channel_layer_config,
    build_redis_cache_config,
    resolve_redis_url,
    with_redis_db,
)

User = get_user_model()


class RedisConfigTests(TestCase):
    def test_with_redis_db_preserves_tls_auth_and_query(self):
        url = "rediss://default:secret123@us1-demo.upstash.io:6379/0?ssl_cert_reqs=none"
        self.assertEqual(
            with_redis_db(url, 1),
            "rediss://default:secret123@us1-demo.upstash.io:6379/1?ssl_cert_reqs=none",
        )
        self.assertEqual(
            with_redis_db(url, 2),
            "rediss://default:secret123@us1-demo.upstash.io:6379/2?ssl_cert_reqs=none",
        )

    def test_resolve_redis_url_defaults_to_embedded(self):
        clean_env = {
            k: v
            for k, v in os.environ.items()
            if k not in ("REDIS_PRIVATE_URL", "REDIS_URL", "REDISHOST", "EMBEDDED_REDIS")
        }
        with patch.dict(os.environ, clean_env, clear=True):
            url, is_embedded = resolve_redis_url(allow_embedded=True)
            self.assertEqual(url, EMBEDDED_REDIS_DEFAULT_URL)
            self.assertTrue(is_embedded)

    def test_resolve_redis_url_respects_disabled_embedded(self):
        clean_env = {
            k: v
            for k, v in os.environ.items()
            if k not in ("REDIS_PRIVATE_URL", "REDIS_URL", "REDISHOST")
        }
        clean_env["EMBEDDED_REDIS"] = "0"
        with patch.dict(os.environ, clean_env, clear=True):
            url, is_embedded = resolve_redis_url(allow_embedded=True)
            self.assertEqual(url, "")
            self.assertFalse(is_embedded)

    def test_resolve_redis_url_prefers_private_over_public(self):
        with patch.dict(
            os.environ,
            {
                "REDIS_PRIVATE_URL": "redis://private.railway.internal:6379/0",
                "REDIS_URL": "redis://public.railway.app:6379/0",
            },
        ):
            url, is_embedded = resolve_redis_url(allow_embedded=True)
            self.assertEqual(url, "redis://private.railway.internal:6379/0")
            self.assertFalse(is_embedded)

    def test_cache_and_channel_configs_split_dbs(self):
        cache_cfg = build_redis_cache_config("redis://127.0.0.1:6379/0", max_connections=64)
        ch_cfg = build_channel_layer_config("redis://127.0.0.1:6379/0")
        self.assertEqual(cache_cfg["LOCATION"], "redis://127.0.0.1:6379/0")
        self.assertEqual(cache_cfg["OPTIONS"]["max_connections"], 64)
        host_entry = ch_cfg["CONFIG"]["hosts"][0]
        self.assertEqual(host_entry["address"], "redis://127.0.0.1:6379/1")
        # Must exceed channels_redis brpop_timeout (5s) for redis-py 8.x compatibility
        self.assertGreaterEqual(host_entry["socket_timeout"], 15)
        self.assertEqual(ch_cfg["CONFIG"]["capacity"], 200)


class CampusSafeRateLimitTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()

    @override_settings(RATELIMIT_ENABLE=True)
    def test_campus_wifi_shared_ip_does_not_block_other_students(self):
        # 5 failed OTP requests for student A from campus NAT IP 10.0.0.50 -> 6th blocked (429)
        for _ in range(5):
            res = self.client.post(
                "/api/auth/send-otp/",
                {"email": "studentA@uni.edu"},
                format="json",
                REMOTE_ADDR="10.0.0.50",
            )
            self.assertEqual(res.status_code, 200)

        blocked = self.client.post(
            "/api/auth/send-otp/",
            {"email": "studentA@uni.edu"},
            format="json",
            REMOTE_ADDR="10.0.0.50",
        )
        self.assertEqual(blocked.status_code, 429)
        self.assertIn("Retry-After", blocked)

        # Student B on the EXACT SAME campus Wi-Fi IP is NOT blocked!
        student_b = self.client.post(
            "/api/auth/send-otp/",
            {"email": "studentB@uni.edu"},
            format="json",
            REMOTE_ADDR="10.0.0.50",
        )
        self.assertEqual(student_b.status_code, 200)

    @override_settings(RATELIMIT_ENABLE=True)
    def test_rate_limiter_fails_open_when_cache_errors(self):
        with patch("shared.ratelimit.cache.add", side_effect=ConnectionError("Redis down")):
            res = self.client.post(
                "/api/auth/send-otp/",
                {"email": "resilient@uni.edu"},
                format="json",
                REMOTE_ADDR="10.0.0.51",
            )
            self.assertEqual(res.status_code, 200)


class CacheETagAndQROptimizationTests(TestCase):
    def setUp(self):
        cache.clear()
        self.inst_a = Institution.objects.create(name="Uni A", slug="uni-a")
        self.inst_b = Institution.objects.create(name="Uni B", slug="uni-b")
        self.dept_a = Department.objects.create(name="CS", institution=self.inst_a)
        self.dept_b = Department.objects.create(name="EE", institution=self.inst_b)

        self.admin_a = User.objects.create_user(
            email="admin_a@uni.edu", password="pw", role="admin", institution=self.inst_a
        )
        self.admin_b = User.objects.create_user(
            email="admin_b@uni.edu", password="pw", role="admin", institution=self.inst_b
        )
        self.teacher_a = User.objects.create_user(
            email="teacher_a@uni.edu", password="pw", role="teacher", institution=self.inst_a
        )
        self.teacher_b = User.objects.create_user(
            email="teacher_b@uni.edu", password="pw", role="teacher", institution=self.inst_b
        )
        self.student_a = User.objects.create_user(
            email="student_a@uni.edu", password="pw", role="student", institution=self.inst_a
        )
        self.student_b = User.objects.create_user(
            email="student_b@uni.edu", password="pw", role="student", institution=self.inst_b
        )

        self.course_a = Course.objects.create(name="Algorithms", institution=self.inst_a, department=self.dept_a)
        self.course_b = Course.objects.create(name="Circuits", institution=self.inst_b, department=self.dept_b)
        CourseInstructor.objects.create(course=self.course_a, instructor=self.teacher_a, is_primary=True)
        CourseInstructor.objects.create(course=self.course_b, instructor=self.teacher_b, is_primary=True)
        self.enr_a = Enrollment.objects.create(student=self.student_a, course=self.course_a)
        self.enr_b = Enrollment.objects.create(student=self.student_b, course=self.course_b)

        self.client = APIClient()

    def test_health_endpoint_ok(self):
        res = self.client.get("/api/health/")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["status"], "ok")
        self.assertEqual(data["database"], "ok")
        self.assertIn("cache_backend", data)

    def test_multi_tenant_admin_cache_and_etag_304(self):
        # Warm both institution admin caches
        self.client.force_authenticate(user=self.admin_a)
        res_a1 = self.client.get("/api/admin/stats/")
        self.assertEqual(res_a1.status_code, 200)
        etag_a = res_a1["ETag"]

        # 2nd call with If-None-Match returns 0-byte 304 Not Modified!
        res_a_304 = self.client.get("/api/admin/stats/", HTTP_IF_NONE_MATCH=etag_a)
        self.assertEqual(res_a_304.status_code, 304)

        self.client.force_authenticate(user=self.admin_b)
        res_b1 = self.client.get("/api/admin/stats/")
        self.assertEqual(res_b1.status_code, 200)
        etag_b = res_b1["ETag"]

        # Start session & scan in Institution A -> busts Admin A, keeps Admin B cached!
        self.client.force_authenticate(user=self.teacher_a)
        sess_res = self.client.post("/api/sessions/?lightweight=1", {"course_id": self.course_a.id}, format="json")
        self.assertEqual(sess_res.status_code, 201)
        self.assertIsNone(sess_res.data["qr_code"])  # lightweight=1 skipped PNG generation!
        self.assertIsNotNone(sess_res.data["token_uuid"])

        # Admin B ETag is STILL valid (304) — zero cross-tenant thrashing!
        self.client.force_authenticate(user=self.admin_b)
        res_b_still_cached = self.client.get("/api/admin/stats/", HTTP_IF_NONE_MATCH=etag_b)
        self.assertEqual(res_b_still_cached.status_code, 304)

        # Admin A gets fresh 200 with updated active_sessions=1
        self.client.force_authenticate(user=self.admin_a)
        res_a2 = self.client.get("/api/admin/stats/", HTTP_IF_NONE_MATCH=etag_a)
        self.assertEqual(res_a2.status_code, 200)
        self.assertEqual(res_a2.data["counts"]["active_sessions"], 1)

    def test_teacher_overview_isolation_and_qr_pause_zero_ms_security(self):
        # Warm Teacher B overview
        self.client.force_authenticate(user=self.teacher_b)
        ov_b1 = self.client.get("/api/reports/teacher/overview/")
        self.assertEqual(ov_b1.status_code, 200)
        etag_b = ov_b1["ETag"]

        # Teacher A starts session (warms Redis QR cache)
        self.client.force_authenticate(user=self.teacher_a)
        s_res = self.client.post("/api/sessions/?lightweight=1", {"course_id": self.course_a.id}, format="json")
        self.assertEqual(s_res.status_code, 201)
        session_id = s_res.data["id"]
        token_uuid = s_res.data["token_uuid"]

        # Confirm Redis QR cache is warmed
        self.assertIsNotNone(get_cached_qr_validation(token_uuid))

        # Teacher A pauses session -> Redis QR cache is IMMEDIATELY purged (0-ms security window)
        p_res = self.client.patch(f"/api/sessions/{session_id}/?lightweight=1", {"is_paused": True}, format="json")
        self.assertEqual(p_res.status_code, 200)
        self.assertIsNone(get_cached_qr_validation(token_uuid))

        # Student A trying to scan paused token is IMMEDIATELY rejected
        self.client.force_authenticate(user=self.student_a)
        scan_paused = self.client.post("/api/attendance/mark/", {"token_uuid": token_uuid}, format="json")
        self.assertEqual(scan_paused.status_code, 400)
        self.assertIn("paused", scan_paused.data["error"].lower())

        # Unpause -> scan succeeds -> CourseReport & Roster ETags update
        self.client.force_authenticate(user=self.teacher_a)
        self.client.patch(f"/api/sessions/{session_id}/?lightweight=1", {"is_paused": False}, format="json")
        qr_res = self.client.get(f"/api/sessions/{session_id}/qr/?lightweight=1")
        fresh_token = qr_res.data["token_uuid"]

        roster_before = self.client.get(f"/api/sessions/{session_id}/roster/")
        self.assertEqual(roster_before.status_code, 200)
        roster_etag_1 = roster_before["ETag"]
        self.assertEqual(
            self.client.get(f"/api/sessions/{session_id}/roster/", HTTP_IF_NONE_MATCH=roster_etag_1).status_code,
            304,
        )

        self.client.force_authenticate(user=self.student_a)
        scan_ok = self.client.post("/api/attendance/mark/", {"token_uuid": fresh_token}, format="json")
        self.assertEqual(scan_ok.status_code, 201)

        # Teacher A roster ETag changed -> returns 200 with present_count=1
        self.client.force_authenticate(user=self.teacher_a)
        roster_after = self.client.get(f"/api/sessions/{session_id}/roster/", HTTP_IF_NONE_MATCH=roster_etag_1)
        self.assertEqual(roster_after.status_code, 200)
        self.assertEqual(roster_after.data["present_count"], 1)

        # Teacher B overview STILL hits 304 Not Modified (zero cross-teacher thrashing!)
        self.client.force_authenticate(user=self.teacher_b)
        ov_b2 = self.client.get("/api/reports/teacher/overview/", HTTP_IF_NONE_MATCH=etag_b)
        self.assertEqual(ov_b2.status_code, 304)

    def test_pruning_expired_qr_tokens_and_batched_offline_sync(self):
        now = timezone.now()
        old_session = AttendanceSession.objects.create(
            course=self.course_a,
            start_time=now - timedelta(hours=72),
            expiry_time=now - timedelta(hours=71),
        )
        old_tok = QRToken.objects.create(session=old_session, expiry_time=now - timedelta(hours=71))
        live_session = AttendanceSession.objects.create(
            course=self.course_a,
            start_time=now - timedelta(minutes=5),
            expiry_time=now + timedelta(minutes=55),
        )
        live_tok = get_or_create_active_token(live_session)

        # Automatic opportunistic pruning inside get_or_create_active_token already deleted old_tok
        self.assertFalse(QRToken.objects.filter(id=old_tok.id).exists())
        self.assertTrue(QRToken.objects.filter(id=live_tok.id).exists())

        # Verify explicit throttled pruning works when lock is released
        old_tok_2 = QRToken.objects.create(session=old_session, expiry_time=now - timedelta(hours=70))
        cache.delete("qr:prune_lock")
        pruned = prune_expired_qr_tokens_throttled()
        self.assertEqual(pruned, 1)
        self.assertFalse(QRToken.objects.filter(id=old_tok_2.id).exists())

        # Offline sync with multiple sessions executes cleanly
        s2 = AttendanceSession.objects.create(
            course=self.course_a,
            start_time=now - timedelta(minutes=30),
            expiry_time=now + timedelta(minutes=30),
        )
        tok2 = QRToken.objects.create(session=s2, expiry_time=now + timedelta(seconds=10))

        self.client.force_authenticate(user=self.student_a)
        sync_res = self.client.post(
            "/api/attendance/sync/",
            {
                "records": [
                    {"token_uuid": str(live_tok.token_uuid), "timestamp": now.isoformat()},
                    {"token_uuid": str(tok2.token_uuid), "timestamp": now.isoformat()},
                    {"token_uuid": str(live_tok.token_uuid), "timestamp": now.isoformat()},  # dup
                ]
            },
            format="json",
        )
        self.assertEqual(sync_res.status_code, 200)
        self.assertEqual(sync_res.data["success_count"], 2)
        self.assertEqual(sync_res.data["skipped_count"], 1)
        self.assertEqual(sync_res.data["errors"], [])
        self.assertEqual(AttendanceRecord.objects.filter(enrollment=self.enr_a).count(), 2)
