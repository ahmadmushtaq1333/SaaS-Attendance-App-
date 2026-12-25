from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from apps.accounts.models.audit import AdminAuditLog
from apps.accounts.models.webauthn import WebAuthnCredential
from apps.attendance.models import AttendanceRecord, AttendanceSession, QRToken
from apps.courses.models import Course, CourseInstructor, Enrollment
from apps.institutions.models import (
    BatchPromotion,
    Department,
    Institution,
    Section,
    Semester,
    StudentPromotionNotice,
)

User = get_user_model()


class BatchPromotionLifecycleTests(TestCase):
    def setUp(self):
        self.inst = Institution.objects.create(
            name="Tech University", slug="techuni", domain="techuni.edu"
        )
        self.dept = Department.objects.create(name="Computer Science", institution=self.inst)
        self.sem1 = Semester.objects.create(number="Semester 1", department=self.dept)
        self.sem2 = Semester.objects.create(number="Semester 2", department=self.dept)

        self.sec1a = Section.objects.create(name="Section A", semester=self.sem1)
        self.sec1b = Section.objects.create(name="Section B", semester=self.sem1)
        # Only create Section A in Sem 2 so Section B tests auto-creation
        self.sec2a = Section.objects.create(name="Section A", semester=self.sem2)

        self.admin = User.objects.create_user(
            email="admin@techuni.edu",
            password="pass",
            role="admin",
            institution=self.inst,
            is_email_verified=True,
        )
        self.teacher_a = User.objects.create_user(
            email="teacher_a@techuni.edu",
            password="pass",
            role="teacher",
            institution=self.inst,
            department=self.dept,
            is_email_verified=True,
        )
        self.teacher_b = User.objects.create_user(
            email="teacher_b@techuni.edu",
            password="pass",
            role="teacher",
            institution=self.inst,
            department=self.dept,
            is_email_verified=True,
        )

        # Students in Sem 1 Sec A (2 students) & Sec B (1 student)
        self.s1 = User.objects.create_user(
            email="s1@techuni.edu",
            password="pass",
            role="student",
            section=self.sec1a,
            full_name="Student One",
            is_email_verified=True,
        )
        self.s2 = User.objects.create_user(
            email="s2@techuni.edu",
            password="pass",
            role="student",
            section=self.sec1a,
            full_name="Student Two",
            is_email_verified=True,
        )
        self.s3 = User.objects.create_user(
            email="s3@techuni.edu",
            password="pass",
            role="student",
            section=self.sec1b,
            full_name="Student Three",
            is_email_verified=True,
        )

        # Source courses
        self.c1a = Course.objects.create(
            name="CS-101 Intro",
            institution=self.inst,
            department=self.dept,
            section=self.sec1a,
        )
        self.c1b = Course.objects.create(
            name="CS-101 Intro B",
            institution=self.inst,
            department=self.dept,
            section=self.sec1b,
        )
        CourseInstructor.objects.create(course=self.c1a, instructor=self.teacher_a, is_primary=True)
        CourseInstructor.objects.create(course=self.c1b, instructor=self.teacher_b, is_primary=True)

        # Target course already in Sem 2 Sec A
        self.c2a = Course.objects.create(
            name="CS-201 Data Structures",
            institution=self.inst,
            department=self.dept,
            section=self.sec2a,
        )
        CourseInstructor.objects.create(course=self.c2a, instructor=self.teacher_a, is_primary=True)

        # Active enrollments in Sem 1
        self.e_s1 = Enrollment.objects.create(student=self.s1, course=self.c1a)
        self.e_s2 = Enrollment.objects.create(student=self.s2, course=self.c1a)
        self.e_s3 = Enrollment.objects.create(student=self.s3, course=self.c1b)

        # Historical attendance session + record in c1a
        now = timezone.now()
        self.old_session = AttendanceSession.objects.create(
            course=self.c1a,
            start_time=now - timedelta(days=2),
            expiry_time=now + timedelta(minutes=30),
        )
        self.old_token = QRToken.objects.create(
            session=self.old_session,
            expiry_time=now + timedelta(minutes=10),
        )
        AttendanceRecord.objects.create(
            enrollment=self.e_s1,
            session=self.old_session,
            timestamp=now - timedelta(days=2),
        )

        self.client = APIClient()
        self.client.force_authenticate(user=self.admin)

    def test_preview_maps_sections_and_flags_auto_create_and_unassigns(self):
        res = self.client.post(
            "/api/admin/promotions/preview/",
            {
                "source_semester_id": self.sem1.id,
                "target_semester_id": self.sem2.id,
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        data = res.data
        self.assertEqual(data["summary"]["total_students"], 3)
        self.assertEqual(data["summary"]["promoted_students"], 3)
        self.assertEqual(data["summary"]["sections_to_auto_create"], 1)  # Section B
        self.assertEqual(data["summary"]["teachers_to_unassign_count"], 2)
        self.assertFalse(data["collision"]["has_collision"])
        self.assertEqual(len(data["live_sessions"]), 1)

        sec_a = next(s for s in data["sections"] if s["source_section_id"] == self.sec1a.id)
        sec_b = next(s for s in data["sections"] if s["source_section_id"] == self.sec1b.id)
        self.assertFalse(sec_a["will_auto_create"])
        self.assertEqual(sec_a["default_course_ids"], [self.c2a.id])
        self.assertTrue(sec_b["will_auto_create"])

    def test_full_promotion_with_held_back_student_teacher_unassign_and_archival(self):
        # Hold back s2 in Sec A -> c1a keeps 1 active student (teacher_a stays assigned to c1a),
        # while c1b hits 0 active students (teacher_b is automatically unassigned from c1b).
        res = self.client.post(
            "/api/admin/promotions/execute/",
            {
                "source_semester_id": self.sem1.id,
                "target_semester_id": self.sem2.id,
                "excluded_student_ids": [self.s2.id],
                "section_course_ids": {
                    str(self.sec1a.id): [self.c2a.id],
                    str(self.sec1b.id): [],
                },
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        promo = BatchPromotion.objects.get(id=res.data["id"])
        self.assertEqual(promo.student_count, 2)
        self.assertEqual(promo.archived_enrollments_count, 2)
        self.assertEqual(promo.created_enrollments_count, 1)
        self.assertEqual(promo.unassigned_instructors_count, 1)

        # s1 moved to Sem 2 Sec A; s2 stayed in Sem 1 Sec A; s3 moved to auto-created Sem 2 Sec B
        self.s1.refresh_from_db()
        self.s2.refresh_from_db()
        self.s3.refresh_from_db()
        self.assertEqual(self.s1.section_id, self.sec2a.id)
        self.assertEqual(self.s2.section_id, self.sec1a.id)
        self.assertEqual(self.s3.section.semester_id, self.sem2.id)
        self.assertEqual(self.s3.section.name, "Section B")

        # Old enrollment soft-archived (not deleted) & historical AttendanceRecord intact
        self.e_s1.refresh_from_db()
        self.e_s2.refresh_from_db()
        self.assertFalse(self.e_s1.is_active)
        self.assertEqual(self.e_s1.archived_by_promotion_id, promo.id)
        self.assertTrue(self.e_s2.is_active)
        self.assertTrue(AttendanceRecord.objects.filter(enrollment=self.e_s1).exists())

        # Teacher A remains on c1a (s2 is still active); Teacher B removed from c1b (0 active students)
        self.assertTrue(CourseInstructor.objects.filter(course=self.c1a, instructor=self.teacher_a).exists())
        self.assertFalse(CourseInstructor.objects.filter(course=self.c1b, instructor=self.teacher_b).exists())

        # Promoted student s1 cannot mark attendance on old course QR token
        student_client = APIClient()
        student_client.force_authenticate(user=self.s1)
        mark_old = student_client.post(
            "/api/attendance/mark/",
            {"token_uuid": str(self.old_token.token_uuid)},
            format="json",
        )
        self.assertEqual(mark_old.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("not enrolled", mark_old.data["error"].lower())

        # s1 only sees new course c2a on /api/reports/student/ and /api/auth/courses/
        rep_res = student_client.get("/api/reports/student/")
        self.assertEqual(rep_res.status_code, status.HTTP_200_OK)
        self.assertEqual([c["course_id"] for c in rep_res.data["courses"]], [self.c2a.id])

        courses_res = student_client.get("/api/auth/courses/")
        self.assertEqual([c["id"] for c in courses_res.data], [self.c2a.id])

        # One-time promotion notice returned in /api/auth/me/ and cleared by dismiss endpoint
        me_res = student_client.get("/api/auth/me/")
        self.assertIsNotNone(me_res.data["pending_promotion_notice"])
        self.assertIn("Semester 2", me_res.data["pending_promotion_notice"]["title"])

        dismiss_res = student_client.post("/api/auth/promotion-notice/dismiss/", format="json")
        self.assertEqual(dismiss_res.status_code, status.HTTP_200_OK)
        self.assertTrue(dismiss_res.data["dismissed"])

        me_after = student_client.get("/api/auth/me/")
        self.assertIsNone(me_after.data["pending_promotion_notice"])

        # Previous Semester Attendance view on CourseReportView
        active_rep = self.client.get(f"/api/reports/course/{self.c1a.id}/")
        self.assertEqual(active_rep.status_code, status.HTTP_200_OK)
        self.assertEqual(active_rep.data["archived_count"], 1)
        self.assertEqual([s["id"] for s in active_rep.data["students"]], [self.s2.id])

        archived_rep = self.client.get(f"/api/reports/course/{self.c1a.id}/?scope=archived")
        self.assertEqual(archived_rep.status_code, status.HTTP_200_OK)
        self.assertTrue(archived_rep.data["is_archived_view"])
        self.assertEqual([s["id"] for s in archived_rep.data["students"]], [self.s1.id])
        self.assertEqual(archived_rep.data["students"][0]["attended_count"], 1)

        # AdminBatchReportView?include_archived=1 returns promoted students with preserved section name
        batch_arch = self.client.get(f"/api/reports/admin/batch/?semester_id={self.sem1.id}&include_archived=1")
        self.assertEqual(batch_arch.status_code, status.HTTP_200_OK)
        self.assertTrue(batch_arch.data["include_archived"])
        batch_student_ids = {s["id"] for s in batch_arch.data["students"]}
        self.assertEqual(batch_student_ids, {self.s1.id, self.s2.id, self.s3.id})

        # Audit log recorded
        self.assertTrue(
            AdminAuditLog.objects.filter(action="batch_promoted", target_id=promo.id).exists()
        )

    def test_target_collision_guard_blocks_until_confirmed(self):
        # Put an existing student in Sem 2 Sec A
        User.objects.create_user(
            email="existing_s2@techuni.edu",
            password="pass",
            role="student",
            section=self.sec2a,
            is_email_verified=True,
        )
        res = self.client.post(
            "/api/admin/promotions/execute/",
            {
                "source_semester_id": self.sem1.id,
                "target_semester_id": self.sem2.id,
                "confirm_collision": False,
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(res.data["code"], "TARGET_COLLISION")
        self.assertEqual(res.data["existing_student_count"], 1)

        res_ok = self.client.post(
            "/api/admin/promotions/execute/",
            {
                "source_semester_id": self.sem1.id,
                "target_semester_id": self.sem2.id,
                "confirm_collision": True,
            },
            format="json",
        )
        self.assertEqual(res_ok.status_code, status.HTTP_201_CREATED)

    def test_graduation_flow_preserves_tenant_scoping_and_archives(self):
        res = self.client.post(
            "/api/admin/promotions/execute/",
            {
                "source_semester_id": self.sem1.id,
                "is_graduation": True,
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.s1.refresh_from_db()
        self.assertTrue(self.s1.is_graduated)
        self.assertIsNone(self.s1.section_id)
        self.assertEqual(self.s1.institution_id, self.inst.id)
        self.assertEqual(self.s1.department_id, self.dept.id)
        self.assertFalse(Enrollment.objects.filter(student=self.s1, is_active=True).exists())
        self.assertTrue(
            StudentPromotionNotice.objects.filter(student=self.s1, notice_type="graduated").exists()
        )
        # Both teachers unassigned because both old courses hit 0 active students
        self.assertFalse(CourseInstructor.objects.filter(course=self.c1a).exists())
        self.assertFalse(CourseInstructor.objects.filter(course=self.c1b).exists())

    def test_rollback_restores_all_state_and_guards_new_attendance(self):
        exec_res = self.client.post(
            "/api/admin/promotions/execute/",
            {
                "source_semester_id": self.sem1.id,
                "target_semester_id": self.sem2.id,
            },
            format="json",
        )
        self.assertEqual(exec_res.status_code, status.HTTP_201_CREATED)
        promo_id = exec_res.data["id"]

        # Mark attendance on a new Sem 2 course to test 409 guard
        new_enr = Enrollment.objects.get(student=self.s1, course=self.c2a)
        new_sess = AttendanceSession.objects.create(
            course=self.c2a,
            expiry_time=timezone.now() + timedelta(minutes=30),
        )
        AttendanceRecord.objects.create(
            enrollment=new_enr, session=new_sess, timestamp=timezone.now()
        )

        rb_blocked = self.client.post(
            f"/api/admin/promotions/{promo_id}/rollback/",
            {"force": False},
            format="json",
        )
        self.assertEqual(rb_blocked.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(rb_blocked.data["code"], "ATTENDANCE_EXISTS")

        rb_forced = self.client.post(
            f"/api/admin/promotions/{promo_id}/rollback/",
            {"force": True},
            format="json",
        )
        self.assertEqual(rb_forced.status_code, status.HTTP_200_OK)
        self.assertEqual(rb_forced.data["status"], "rolled_back")

        # Students, old enrollments, unassigned teachers, and notices restored cleanly
        self.s1.refresh_from_db()
        self.s3.refresh_from_db()
        self.assertEqual(self.s1.section_id, self.sec1a.id)
        self.assertEqual(self.s3.section_id, self.sec1b.id)
        self.assertTrue(Enrollment.objects.filter(student=self.s1, course=self.c1a, is_active=True).exists())
        self.assertFalse(Enrollment.objects.filter(student=self.s1, course=self.c2a).exists())
        self.assertTrue(CourseInstructor.objects.filter(course=self.c1a, instructor=self.teacher_a).exists())
        self.assertTrue(CourseInstructor.objects.filter(course=self.c1b, instructor=self.teacher_b).exists())
        self.assertFalse(StudentPromotionNotice.objects.filter(promotion_id=promo_id).exists())

    def test_cross_tenant_admin_cannot_access_other_institution_promotion(self):
        other_inst = Institution.objects.create(name="Other Uni", slug="otheruni", domain="other.edu")
        other_admin = User.objects.create_user(
            email="admin@other.edu",
            password="pass",
            role="admin",
            institution=other_inst,
            is_email_verified=True,
        )
        other_client = APIClient()
        other_client.force_authenticate(user=other_admin)

        res = other_client.post(
            "/api/admin/promotions/preview/",
            {"source_semester_id": self.sem1.id, "target_semester_id": self.sem2.id},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

        exec_res = other_client.post(
            "/api/admin/promotions/execute/",
            {"source_semester_id": self.sem1.id, "target_semester_id": self.sem2.id},
            format="json",
        )
        self.assertEqual(exec_res.status_code, status.HTTP_403_FORBIDDEN)

    def test_admin_users_directory_annotations_and_mark_attendance_course_id(self):
        # Archive s2 enrollment and add a passkey for s1 to verify DB annotations
        self.e_s2.is_active = False
        self.e_s2.save(update_fields=["is_active"])
        WebAuthnCredential.objects.create(
            user=self.s1,
            credential_id=b"cred-test-1",
            public_key=b"pk-test-1",
            sign_count=0,
        )

        res = self.client.get("/api/admin/users/?role=student")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        rows = {row["id"]: row for row in res.data["results"]}
        self.assertEqual(rows[self.s1.id]["enrolled_courses_count"], 1)
        self.assertTrue(rows[self.s1.id]["has_passkey"])
        self.assertEqual(rows[self.s2.id]["enrolled_courses_count"], 0)
        self.assertFalse(rows[self.s2.id]["has_passkey"])

        # Mark attendance returns course_id on both 201 and 200 already_recorded
        student_client = APIClient()
        student_client.force_authenticate(user=self.s1)
        # s1 already has a record in old_session -> 200 already_recorded
        dup_res = student_client.post(
            "/api/attendance/mark/",
            {"token_uuid": str(self.old_token.token_uuid)},
            format="json",
        )
        self.assertEqual(dup_res.status_code, status.HTTP_200_OK)
        self.assertTrue(dup_res.data["already_recorded"])
        self.assertEqual(dup_res.data["course_id"], self.c1a.id)

        # Fresh session -> 201 Created with course_id
        fresh_sess = AttendanceSession.objects.create(
            course=self.c1a,
            expiry_time=timezone.now() + timedelta(minutes=30),
        )
        fresh_tok = QRToken.objects.create(
            session=fresh_sess,
            expiry_time=timezone.now() + timedelta(minutes=5),
        )
        ok_res = student_client.post(
            "/api/attendance/mark/",
            {"token_uuid": str(fresh_tok.token_uuid)},
            format="json",
        )
        self.assertEqual(ok_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(ok_res.data["course_id"], self.c1a.id)
        self.assertEqual(ok_res.data["course_name"], self.c1a.name)
