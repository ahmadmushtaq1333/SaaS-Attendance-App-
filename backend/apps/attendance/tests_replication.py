from datetime import datetime, timedelta
from unittest.mock import patch
from zoneinfo import ZoneInfo

from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.attendance.models import AttendanceRecord, AttendanceSession, QRToken
from apps.attendance.services.replication_service import (
    AttendanceReplicationService,
    ReplicationError,
)
from apps.courses.models import Course, CourseInstructor, CourseLink, Enrollment
from apps.institutions.models import Department, Institution

User = get_user_model()


class AttendanceReplicationMultiAngleTests(APITestCase):
    """Comprehensive tests covering service logic, conflicts, timezones, live-panel isolation, reports, and auth."""

    def setUp(self):
        self.institution = Institution.objects.create(name="Test University", slug="test-univ-repl")
        self.other_institution = Institution.objects.create(name="Other University", slug="other-univ-repl")
        self.department = Department.objects.create(name="Computer Science", institution=self.institution)
        self.other_department = Department.objects.create(name="Physics", institution=self.other_institution)

        self.teacher = User.objects.create_user(
            email="teacher@repl.edu", password="password123", role="teacher", institution=self.institution
        )
        self.other_teacher = User.objects.create_user(
            email="other_teacher@repl.edu", password="password123", role="teacher", institution=self.institution
        )
        self.admin = User.objects.create_user(
            email="admin@repl.edu", password="password123", role="admin", institution=self.institution
        )

        self.student1 = User.objects.create_user(
            email="s1@repl.edu", password="password123", role="student", institution=self.institution
        )
        self.student2 = User.objects.create_user(
            email="s2@repl.edu", password="password123", role="student", institution=self.institution
        )
        self.student3 = User.objects.create_user(
            email="s3@repl.edu", password="password123", role="student", institution=self.institution
        )

        self.theory = Course.objects.create(
            name="CS101 Theory", institution=self.institution, department=self.department
        )
        self.lab = Course.objects.create(
            name="CS101 Lab", institution=self.institution, department=self.department
        )
        self.unlinked_course = Course.objects.create(
            name="CS201 Unlinked", institution=self.institution, department=self.department
        )
        self.other_inst_course = Course.objects.create(
            name="PHY101", institution=self.other_institution, department=self.other_department
        )

        CourseInstructor.objects.create(course=self.theory, instructor=self.teacher, is_primary=True)
        CourseInstructor.objects.create(course=self.lab, instructor=self.teacher, is_primary=True)
        CourseInstructor.objects.create(course=self.unlinked_course, instructor=self.teacher, is_primary=True)
        CourseInstructor.objects.create(course=self.other_inst_course, instructor=self.other_teacher, is_primary=True)

        # Enroll s1, s2, s3 in Theory; only s1, s2 in Lab
        self.enr_t_s1 = Enrollment.objects.create(course=self.theory, student=self.student1)
        self.enr_t_s2 = Enrollment.objects.create(course=self.theory, student=self.student2)
        self.enr_t_s3 = Enrollment.objects.create(course=self.theory, student=self.student3)

        self.enr_l_s1 = Enrollment.objects.create(course=self.lab, student=self.student1)
        self.enr_l_s2 = Enrollment.objects.create(course=self.lab, student=self.student2)

        CourseLink.objects.create(
            source_course=self.theory, target_course=self.lab, link_type="theory_lab"
        )

        self.now = timezone.now()
        self.theory_session = AttendanceSession.objects.create(
            course=self.theory,
            start_time=self.now - timedelta(hours=2),
            expiry_time=self.now - timedelta(hours=1),
        )
        AttendanceRecord.objects.create(session=self.theory_session, enrollment=self.enr_t_s1, timestamp=self.now)
        AttendanceRecord.objects.create(session=self.theory_session, enrollment=self.enr_t_s3, timestamp=self.now)

    # ── Angle 1: Service & Business Logic ─────────────────────────────────

    def test_same_course_replication_without_course_link(self):
        """Theory -> Theory succeeds without any CourseLink and preserves source session."""
        self.client.force_authenticate(user=self.teacher)
        # Course without any CourseLink at all
        s_unlinked = AttendanceSession.objects.create(
            course=self.unlinked_course,
            start_time=self.now - timedelta(minutes=90),
            expiry_time=self.now - timedelta(minutes=30),
        )
        enr_u = Enrollment.objects.create(course=self.unlinked_course, student=self.student1)
        AttendanceRecord.objects.create(session=s_unlinked, enrollment=enr_u, timestamp=self.now)

        res = self.client.post(
            "/api/sessions/replicate/",
            {"source_session_id": s_unlinked.id, "target_course_id": self.unlinked_course.id},
            format="json",
        )
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.data["status"], "success")
        self.assertEqual(res.data["action_taken"], "created")
        self.assertEqual(res.data["records_cloned"], 1)

        # Source session untouched
        self.assertEqual(s_unlinked.records.count(), 1)
        # New session is completed & replicated
        target = AttendanceSession.objects.get(id=res.data["target_session_id"])
        self.assertNotEqual(target.id, s_unlinked.id)
        self.assertTrue(target.is_replicated)
        self.assertEqual(target.replicated_from_id, s_unlinked.id)
        self.assertLess(target.expiry_time, timezone.now())
        self.assertEqual(AttendanceSession.objects.filter(course=self.unlinked_course).count(), 2)

    def test_linked_course_bidirectional_replication_and_partial_enrollment(self):
        """Theory -> Lab skips student3 (not enrolled in Lab), then Lab -> Theory works cleanly."""
        self.client.force_authenticate(user=self.teacher)

        res_to_lab = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": self.theory_session.id,
                "target_course_id": self.lab.id,
                "conflict_strategy": "ask",
            },
            format="json",
        )
        self.assertEqual(res_to_lab.status_code, 201)
        self.assertEqual(res_to_lab.data["records_cloned"], 1)  # only s1 (s3 not in Lab)
        self.assertEqual(res_to_lab.data["records_skipped_not_enrolled"], 1)

        lab_session_id = res_to_lab.data["target_session_id"]

        # Reverse Lab -> Theory detects existing same-day Theory session under "ask"
        res_ask = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": lab_session_id,
                "target_course_id": self.theory.id,
                "conflict_strategy": "ask",
            },
            format="json",
        )
        self.assertEqual(res_ask.status_code, 200)
        self.assertEqual(res_ask.data["status"], "conflict")
        self.assertEqual(len(res_ask.data["existing_sessions"]), 1)
        self.assertEqual(res_ask.data["existing_sessions"][0]["id"], self.theory_session.id)

    def test_empty_source_session_replicates_cleanly(self):
        empty_session = AttendanceSession.objects.create(
            course=self.theory,
            start_time=self.now - timedelta(days=2),
            expiry_time=self.now - timedelta(days=2) + timedelta(minutes=30),
        )
        self.client.force_authenticate(user=self.teacher)
        res = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": empty_session.id,
                "target_course_id": self.lab.id,
                "conflict_strategy": "create_new",
            },
            format="json",
        )
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.data["records_cloned"], 0)
        self.assertTrue(AttendanceSession.objects.filter(id=res.data["target_session_id"]).exists())

    def test_chained_replication_lineage(self):
        self.client.force_authenticate(user=self.teacher)
        r1 = self.client.post(
            "/api/sessions/replicate/",
            {"source_session_id": self.theory_session.id, "target_course_id": self.lab.id},
            format="json",
        )
        lab_id = r1.data["target_session_id"]
        r2 = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": lab_id,
                "target_course_id": self.theory.id,
                "conflict_strategy": "create_new",
            },
            format="json",
        )
        t2_id = r2.data["target_session_id"]
        r3 = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": t2_id,
                "target_course_id": self.theory.id,
                "conflict_strategy": "create_new",
            },
            format="json",
        )
        t3 = AttendanceSession.objects.get(id=r3.data["target_session_id"])
        self.assertEqual(t3.replicated_from_id, t2_id)
        self.assertEqual(t3.records.count(), 1)

    def test_atomicity_rolls_back_on_bulk_create_failure(self):
        initial_count = AttendanceSession.objects.count()
        with patch.object(AttendanceRecord.objects, "bulk_create", side_effect=RuntimeError("DB write error")):
            with self.assertRaises(RuntimeError):
                AttendanceReplicationService.replicate(
                    source_session_id=self.theory_session.id,
                    target_course_id=self.lab.id,
                    requesting_teacher=self.teacher,
                    conflict_strategy="create_new",
                )
        self.assertEqual(AttendanceSession.objects.count(), initial_count)

    # ── Angle 2: Conflict Resolution Matrix ───────────────────────────────

    def test_legacy_skip_behaves_as_ask_without_deleting_existing(self):
        self.client.force_authenticate(user=self.teacher)
        res = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": self.theory_session.id,
                "target_course_id": self.theory.id,
                "conflict_strategy": "skip",
            },
            format="json",
        )
        # Same-course with NO *other* session today does not conflict with itself
        self.assertEqual(res.status_code, 201)
        # Now a 2nd Theory session exists today; replicating Theory1 again with "skip" detects Theory2
        res2 = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": self.theory_session.id,
                "target_course_id": self.theory.id,
                "conflict_strategy": "skip",
            },
            format="json",
        )
        self.assertEqual(res2.status_code, 200)
        self.assertEqual(res2.data["status"], "conflict")
        self.assertEqual(AttendanceSession.objects.filter(course=self.theory).count(), 2)

    def test_merge_updates_existing_session_in_place_without_duplicate(self):
        # Create an existing Lab session today with only s2 present
        existing_lab = AttendanceSession.objects.create(
            course=self.lab,
            start_time=self.now - timedelta(minutes=30),
            expiry_time=self.now - timedelta(minutes=10),
        )
        AttendanceRecord.objects.create(session=existing_lab, enrollment=self.enr_l_s2, timestamp=self.now)

        # Make theory_session have s1 and s2 (both enrolled in Lab)
        AttendanceRecord.objects.create(session=self.theory_session, enrollment=self.enr_t_s2, timestamp=self.now)

        self.client.force_authenticate(user=self.teacher)
        res = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": self.theory_session.id,
                "target_course_id": self.lab.id,
                "conflict_strategy": "merge",
                "target_session_id": existing_lab.id,
            },
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["action_taken"], "merged")
        self.assertEqual(res.data["target_session_id"], existing_lab.id)
        self.assertEqual(res.data["records_cloned"], 1)  # s1 added
        self.assertEqual(res.data["records_skipped_already_present"], 1)  # s2 kept
        self.assertEqual(res.data["records_skipped_not_enrolled"], 1)  # s3 not in Lab
        # No extra duplicate Lab session created
        self.assertEqual(AttendanceSession.objects.filter(course=self.lab).count(), 1)
        self.assertEqual(existing_lab.records.count(), 2)

    def test_replace_targets_selected_session_and_rejects_self_replace(self):
        # Create a 2nd Theory session today
        theory_s2 = AttendanceSession.objects.create(
            course=self.theory,
            start_time=self.now - timedelta(minutes=20),
            expiry_time=self.now - timedelta(minutes=5),
        )
        AttendanceRecord.objects.create(session=theory_s2, enrollment=self.enr_t_s2, timestamp=self.now)

        # Create a Lab session with s1 only
        lab_s = AttendanceSession.objects.create(
            course=self.lab,
            start_time=self.now - timedelta(minutes=15),
            expiry_time=self.now - timedelta(minutes=5),
        )
        AttendanceRecord.objects.create(session=lab_s, enrollment=self.enr_l_s1, timestamp=self.now)

        self.client.force_authenticate(user=self.teacher)

        # Self-replace must be rejected
        bad_self = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": self.theory_session.id,
                "target_course_id": self.theory.id,
                "conflict_strategy": "replace",
                "target_session_id": self.theory_session.id,
            },
            format="json",
        )
        self.assertEqual(bad_self.status_code, 400)
        self.assertTrue(AttendanceSession.objects.filter(id=self.theory_session.id).exists())

        # Replace specifically theory_s2 while preserving self.theory_session
        res = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": lab_s.id,
                "target_course_id": self.theory.id,
                "conflict_strategy": "replace",
                "target_session_id": theory_s2.id,
            },
            format="json",
        )
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.data["action_taken"], "replaced")
        self.assertFalse(AttendanceSession.objects.filter(id=theory_s2.id).exists())
        self.assertTrue(AttendanceSession.objects.filter(id=self.theory_session.id).exists())
        self.assertEqual(AttendanceSession.objects.filter(course=self.theory).count(), 2)

    def test_invalid_inputs_return_400(self):
        self.client.force_authenticate(user=self.teacher)
        # Unknown strategy
        r1 = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": self.theory_session.id,
                "target_course_id": self.lab.id,
                "conflict_strategy": "destroy_all",
            },
            format="json",
        )
        self.assertEqual(r1.status_code, 400)

        # Malformed datetime
        r2 = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": self.theory_session.id,
                "target_course_id": self.lab.id,
                "target_start_time": "not-a-date",
            },
            format="json",
        )
        self.assertEqual(r2.status_code, 400)

        # target_session_id belonging to a different course
        r3 = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": self.theory_session.id,
                "target_course_id": self.lab.id,
                "conflict_strategy": "merge",
                "target_session_id": self.theory_session.id,
            },
            format="json",
        )
        self.assertEqual(r3.status_code, 400)

    # ── Angle 3: Scheduling & Timezone Boundaries ─────────────────────────

    def test_future_dated_replication_next_week_never_active(self):
        self.client.force_authenticate(user=self.teacher)
        next_week = (self.now + timedelta(days=7)).replace(microsecond=0)
        res = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": self.theory_session.id,
                "target_course_id": self.theory.id,
                "target_start_time": next_week.isoformat(),
                "conflict_strategy": "ask",
            },
            format="json",
        )
        self.assertEqual(res.status_code, 201)
        new_session = AttendanceSession.objects.get(id=res.data["target_session_id"])
        self.assertEqual(new_session.start_time, next_week)
        self.assertLess(new_session.expiry_time, timezone.now())
        self.assertTrue(new_session.is_replicated)

    def test_historical_date_conflict_lookup(self):
        past_dt = self.now - timedelta(days=5)
        past_lab = AttendanceSession.objects.create(
            course=self.lab,
            start_time=past_dt,
            expiry_time=past_dt - timedelta(seconds=10),
        )
        self.client.force_authenticate(user=self.teacher)
        # Replicating onto past_dt conflicts with past_lab
        res_conflict = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": self.theory_session.id,
                "target_course_id": self.lab.id,
                "target_start_time": past_dt.isoformat(),
                "conflict_strategy": "ask",
            },
            format="json",
        )
        self.assertEqual(res_conflict.status_code, 200)
        self.assertEqual(res_conflict.data["status"], "conflict")
        self.assertEqual(res_conflict.data["existing_sessions"][0]["id"], past_lab.id)

        # Replicating onto today succeeds without seeing past_lab as a conflict
        res_today = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": self.theory_session.id,
                "target_course_id": self.lab.id,
                "conflict_strategy": "ask",
            },
            format="json",
        )
        self.assertEqual(res_today.status_code, 201)

    def test_asia_karachi_midnight_boundary(self):
        """00:30 PKT (19:30 UTC prev day) and 10:00 PKT (05:00 UTC) must be treated as the SAME PKT day."""
        pkt = ZoneInfo("Asia/Karachi")
        early_pkt = datetime(2026, 12, 10, 0, 30, tzinfo=pkt)
        later_pkt = datetime(2026, 12, 10, 10, 0, tzinfo=pkt)

        early_lab = AttendanceSession.objects.create(
            course=self.lab,
            start_time=early_pkt,
            expiry_time=early_pkt - timedelta(seconds=10),
        )
        self.client.force_authenticate(user=self.teacher)
        res = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": self.theory_session.id,
                "target_course_id": self.lab.id,
                "target_start_time": later_pkt.isoformat(),
                "conflict_strategy": "ask",
            },
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["status"], "conflict")
        self.assertEqual(res.data["target_date"], "2026-12-10")
        self.assertEqual(res.data["existing_sessions"][0]["id"], early_lab.id)

    # ── Angle 4: Live Panel Isolation, QR Guards & Reports Integration ────

    def test_replicated_session_never_active_in_sessions_api_or_qr(self):
        # Start a genuinely active live session on Lab
        live_lab = AttendanceSession.objects.create(
            course=self.lab,
            start_time=self.now,
            expiry_time=self.now + timedelta(minutes=45),
        )
        self.client.force_authenticate(user=self.teacher)

        # Create a future-dated replicated session on Theory (+7 days)
        next_week = self.now + timedelta(days=7)
        rep = self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": self.theory_session.id,
                "target_course_id": self.theory.id,
                "target_start_time": next_week.isoformat(),
                "conflict_strategy": "create_new",
            },
            format="json",
        )
        self.assertEqual(rep.status_code, 201)
        rep_id = rep.data["target_session_id"]

        # GET /api/sessions/ lists rep_id first (-start_time), but it must NOT be active
        list_res = self.client.get("/api/sessions/")
        self.assertEqual(list_res.status_code, 200)
        by_id = {item["id"]: item for item in list_res.data}
        self.assertFalse(by_id[rep_id]["is_active"])
        self.assertIsNone(by_id[rep_id]["token_uuid"])
        self.assertIsNone(by_id[rep_id]["qr_code"])
        # Meanwhile, the real live session still reports active
        self.assertTrue(by_id[live_lab.id]["is_active"])

        # QR endpoint rejects replicated sessions
        qr_res = self.client.get(f"/api/sessions/{rep_id}/qr/")
        self.assertEqual(qr_res.status_code, 200)
        self.assertTrue(qr_res.data["session_expired"])
        self.assertIsNone(qr_res.data["qr_code"])
        self.assertIsNone(qr_res.data["token_uuid"])

    def test_student_cannot_mark_attendance_into_replicated_session(self):
        self.client.force_authenticate(user=self.teacher)
        rep = self.client.post(
            "/api/sessions/replicate/",
            {"source_session_id": self.theory_session.id, "target_course_id": self.lab.id},
            format="json",
        )
        rep_session = AttendanceSession.objects.get(id=rep.data["target_session_id"])
        # Even if a token existed, session.expiry_time is in the past
        token = QRToken.objects.create(
            session=rep_session,
            expiry_time=timezone.now() + timedelta(seconds=30),
        )
        self.client.force_authenticate(user=self.student2)
        mark_res = self.client.post("/api/attendance/mark/", {"token_uuid": str(token.token_uuid)}, format="json")
        self.assertEqual(mark_res.status_code, 400)
        self.assertEqual(mark_res.data["error"], "This attendance session has ended.")

    def test_reports_include_replicated_sessions_and_flags(self):
        self.client.force_authenticate(user=self.teacher)
        self.client.post(
            "/api/sessions/replicate/",
            {
                "source_session_id": self.theory_session.id,
                "target_course_id": self.theory.id,
                "conflict_strategy": "create_new",
            },
            format="json",
        )
        rep_res = self.client.get(f"/api/reports/course/{self.theory.id}/")
        self.assertEqual(rep_res.status_code, 200)
        self.assertEqual(rep_res.data["total_sessions"], 2)
        flags = [s["is_replicated"] for s in rep_res.data["session_list"]]
        self.assertEqual(flags, [False, True])
        # s1 attended both original and replicated -> 100%, s2 attended 0 -> 0%
        by_email = {s["email"]: s for s in rep_res.data["students"]}
        self.assertEqual(by_email["s1@repl.edu"]["attended_count"], 2)
        self.assertEqual(by_email["s1@repl.edu"]["attendance_percentage"], 100.0)
        self.assertEqual(by_email["s2@repl.edu"]["attended_count"], 0)

    # ── Angle 5: Authorization & Multi-Tenant Isolation ───────────────────

    def test_student_and_admin_forbidden_from_replicate_endpoint(self):
        for non_teacher in (self.student1, self.admin):
            self.client.force_authenticate(user=non_teacher)
            res = self.client.post(
                "/api/sessions/replicate/",
                {"source_session_id": self.theory_session.id, "target_course_id": self.lab.id},
                format="json",
            )
            self.assertEqual(res.status_code, 403)

    def test_unauthorized_teacher_rejected(self):
        self.client.force_authenticate(user=self.other_teacher)
        res = self.client.post(
            "/api/sessions/replicate/",
            {"source_session_id": self.theory_session.id, "target_course_id": self.lab.id},
            format="json",
        )
        self.assertEqual(res.status_code, 400)

    def test_different_courses_without_courselink_rejected(self):
        self.client.force_authenticate(user=self.teacher)
        res = self.client.post(
            "/api/sessions/replicate/",
            {"source_session_id": self.theory_session.id, "target_course_id": self.unlinked_course.id},
            format="json",
        )
        self.assertEqual(res.status_code, 400)
        self.assertIn("No course link exists", res.data["error"])

    def test_cross_institution_rejected(self):
        self.client.force_authenticate(user=self.teacher)
        res = self.client.post(
            "/api/sessions/replicate/",
            {"source_session_id": self.theory_session.id, "target_course_id": self.other_inst_course.id},
            format="json",
        )
        self.assertEqual(res.status_code, 400)
