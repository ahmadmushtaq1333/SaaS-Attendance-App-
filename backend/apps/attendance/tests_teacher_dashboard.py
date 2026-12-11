from datetime import timedelta
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.accounts.models.audit import AdminAuditLog
from apps.attendance.models import AttendanceRecord, AttendanceSession, QRToken
from apps.courses.models import Course, CourseInstructor, Enrollment
from apps.institutions.models import Department, Institution

User = get_user_model()


class TeacherSessionLifecycleTests(APITestCase):
    def setUp(self):
        self.institution = Institution.objects.create(name="Quorum Tech", slug="quorum-tech")
        self.dept = Department.objects.create(name="Software Eng", institution=self.institution)
        self.teacher = User.objects.create_user(
            email="prof@quorum.edu", password="password123", role="teacher", institution=self.institution
        )
        self.student1 = User.objects.create_user(
            email="2023cs01@quorum.edu",
            password="password123",
            role="student",
            full_name="Ayesha Khan",
            registration_number="2023-CS-01",
            institution=self.institution,
        )
        self.student2 = User.objects.create_user(
            email="2023cs02@quorum.edu",
            password="password123",
            role="student",
            full_name="Bilal Ahmed",
            registration_number="2023-CS-02",
            institution=self.institution,
        )
        self.course = Course.objects.create(name="Algorithms", institution=self.institution, department=self.dept)
        CourseInstructor.objects.create(course=self.course, instructor=self.teacher, is_primary=True)
        Enrollment.objects.create(student=self.student1, course=self.course)
        Enrollment.objects.create(student=self.student2, course=self.course)

    def test_force_rotate_immediately_invalidates_previous_token(self):
        self.client.force_authenticate(user=self.teacher)
        create_res = self.client.post("/api/sessions/", {"course_id": self.course.id, "duration_minutes": 30})
        self.assertEqual(create_res.status_code, 201)
        session_id = create_res.data["id"]
        old_token = create_res.data["token_uuid"]

        # Without force=1, same unexpired token is returned
        qr_same = self.client.get(f"/api/sessions/{session_id}/qr/?lightweight=1")
        self.assertEqual(qr_same.data["token_uuid"], old_token)

        # With force=1, a brand-new token is minted and the old token is expired past grace window
        qr_forced = self.client.get(f"/api/sessions/{session_id}/qr/?lightweight=1&force=1")
        self.assertEqual(qr_forced.status_code, 200)
        new_token = qr_forced.data["token_uuid"]
        self.assertIsNotNone(new_token)
        self.assertNotEqual(new_token, old_token)

        # Student scanning the photographed old token must be rejected immediately
        self.client.force_authenticate(user=self.student1)
        old_scan = self.client.post("/api/attendance/mark/", {"token_uuid": old_token})
        self.assertEqual(old_scan.status_code, 400)

        # Student scanning the new token succeeds
        new_scan = self.client.post("/api/attendance/mark/", {"token_uuid": new_token})
        self.assertEqual(new_scan.status_code, 201)

    def test_duplicate_live_session_returns_409_and_clamps_duration(self):
        self.client.force_authenticate(user=self.teacher)
        first = self.client.post(
            "/api/sessions/",
            {"course_id": self.course.id, "duration_minutes": 9999, "topic": "Dynamic Programming"},
        )
        self.assertEqual(first.status_code, 201)
        self.assertEqual(first.data["topic"], "Dynamic Programming")

        session = AttendanceSession.objects.get(id=first.data["id"])
        delta_mins = round((session.expiry_time - session.start_time).total_seconds() / 60)
        self.assertEqual(delta_mins, 480)

        # Attempting to start a second active session returns 409 with existing session
        second = self.client.post("/api/sessions/", {"course_id": self.course.id, "duration_minutes": 60})
        self.assertEqual(second.status_code, 409)
        self.assertEqual(second.data["session"]["id"], session.id)

    def test_pause_extend_topic_and_roster_endpoint(self):
        self.client.force_authenticate(user=self.teacher)
        create_res = self.client.post("/api/sessions/", {"course_id": self.course.id, "duration_minutes": 30})
        session_id = create_res.data["id"]
        old_expiry = AttendanceSession.objects.get(id=session_id).expiry_time

        # Pause session -> blocks student scan & QR rotation
        pause_res = self.client.patch(f"/api/sessions/{session_id}/", {"is_paused": True}, format="json")
        self.assertEqual(pause_res.status_code, 200)
        self.assertTrue(pause_res.data["is_paused"])

        qr_paused = self.client.get(f"/api/sessions/{session_id}/qr/")
        self.assertTrue(qr_paused.data["is_paused"])
        self.assertIsNone(qr_paused.data["token_uuid"])

        # Resume, extend by 15m, and set topic
        resume_res = self.client.patch(
            f"/api/sessions/{session_id}/",
            {"is_paused": False, "extend_minutes": 15, "topic": "Graph Traversals"},
            format="json",
        )
        self.assertEqual(resume_res.status_code, 200)
        self.assertFalse(resume_res.data["is_paused"])
        self.assertEqual(resume_res.data["topic"], "Graph Traversals")
        new_expiry = AttendanceSession.objects.get(id=session_id).expiry_time
        self.assertGreater(new_expiry, old_expiry + timedelta(minutes=14))

        # Lightweight roster endpoint returns both students + reg numbers
        roster_res = self.client.get(f"/api/sessions/{session_id}/roster/")
        self.assertEqual(roster_res.status_code, 200)
        self.assertEqual(roster_res.data["total_enrolled"], 2)
        self.assertEqual(roster_res.data["present_count"], 0)
        regs = {s["registration_number"] for s in roster_res.data["students"]}
        self.assertEqual(regs, {"2023-CS-01", "2023-CS-02"})

    def test_override_validation_atomic_and_soft_delete_restore(self):
        self.client.force_authenticate(user=self.teacher)
        create_res = self.client.post("/api/sessions/", {"course_id": self.course.id, "duration_minutes": 30})
        session_id = create_res.data["id"]

        # Invalid action fails before mutating any rows
        bad_res = self.client.post(
            "/api/attendance/override/",
            {"student_ids": [self.student1.id, self.student2.id], "session_id": session_id, "action": "excused"},
            format="json",
        )
        self.assertEqual(bad_res.status_code, 400)
        self.assertEqual(AttendanceRecord.objects.filter(session_id=session_id).count(), 0)

        # Valid bulk override
        good_res = self.client.post(
            "/api/attendance/override/",
            {"student_ids": [self.student1.id, self.student2.id], "session_id": session_id, "action": "present"},
            format="json",
        )
        self.assertEqual(good_res.status_code, 200)
        self.assertEqual(AttendanceRecord.objects.filter(session_id=session_id).count(), 2)

        # Soft-delete excludes session from reports & default queryset
        del_res = self.client.delete(f"/api/sessions/{session_id}/")
        self.assertEqual(del_res.status_code, 200)
        self.assertTrue(del_res.data["can_undo"])
        self.assertFalse(AttendanceSession.objects.filter(id=session_id).exists())

        rep_while_deleted = self.client.get(f"/api/reports/course/{self.course.id}/")
        self.assertEqual(rep_while_deleted.data["total_sessions"], 0)

        # Restore brings back session and its records
        restore_res = self.client.post(f"/api/sessions/{session_id}/restore/")
        self.assertEqual(restore_res.status_code, 200)
        rep_restored = self.client.get(f"/api/reports/course/{self.course.id}/")
        self.assertEqual(rep_restored.data["total_sessions"], 1)
        self.assertEqual(rep_restored.data["students"][0]["attended_count"], 1)

        # Audit log recorded delete and restore
        actions = set(AdminAuditLog.objects.filter(actor=self.teacher).values_list("action", flat=True))
        self.assertIn("session_deleted", actions)
        self.assertIn("session_restored", actions)

    def test_paginated_session_history_filters(self):
        self.client.force_authenticate(user=self.teacher)
        now = timezone.now()
        AttendanceSession.objects.create(course=self.course, topic="Intro", start_time=now - timedelta(days=5), expiry_time=now - timedelta(days=5))
        AttendanceSession.objects.create(course=self.course, topic="Trees", start_time=now - timedelta(days=1), expiry_time=now - timedelta(days=1))

        res = self.client.get("/api/sessions/?page=1&page_size=1&search=Trees")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["count"], 1)
        self.assertEqual(len(res.data["results"]), 1)
        self.assertEqual(res.data["results"][0]["topic"], "Trees")
