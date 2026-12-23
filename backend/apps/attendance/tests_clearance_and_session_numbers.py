from datetime import timedelta

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models.audit import AdminAuditLog
from apps.attendance.models import AttendanceClearance, AttendanceRecord, AttendanceSession
from apps.courses.models import Course, CourseInstructor, CourseLink, Enrollment
from apps.institutions.models import Department, Institution, Section, Semester
from shared.attendance_utils import is_borderline_eligible, resolve_effective_attendance

User = get_user_model()


class BorderlineClearanceAndSessionNumbersTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.inst = Institution.objects.create(name="Test Univ", slug="tuniv", domain="tuniv.edu")
        self.dept = Department.objects.create(name="CS", institution=self.inst)
        self.sem = Semester.objects.create(number="1", department=self.dept)
        self.sec = Section.objects.create(name="A", semester=self.sem)

        self.admin = User.objects.create_user(
            email="admin@tuniv.edu", password="pw", role="admin", institution=self.inst, is_staff=True
        )
        self.teacher = User.objects.create_user(
            email="teacher@tuniv.edu", password="pw", role="teacher", institution=self.inst, department=self.dept
        )
        self.other_teacher = User.objects.create_user(
            email="other@tuniv.edu", password="pw", role="teacher", institution=self.inst, department=self.dept
        )

        self.course_a = Course.objects.create(name="Algorithms", institution=self.inst, department=self.dept, section=self.sec)
        self.course_b = Course.objects.create(name="Databases", institution=self.inst, department=self.dept, section=self.sec)
        CourseInstructor.objects.create(course=self.course_a, instructor=self.teacher)
        CourseInstructor.objects.create(course=self.course_b, instructor=self.teacher)
        CourseLink.objects.create(source_course=self.course_a, target_course=self.course_b)

        # Create 20 past sessions for Course A (so each class = 5%, wait -> 100 sessions or 25 sessions for fine %)
        # Use 100? Too slow. Use 20 for 70/75 + custom counts: with 25 sessions each class = 4% -> 18=72%, 17=68%, 19=76%.
        # Actually use 50 sessions? Bulk_create makes 50 sessions instant (<2ms)! Each class = 2%: 35=70%, 36=72%, 37=74%, 38=76%, 34=68%.
        now = timezone.now()
        self.sessions_a = AttendanceSession.objects.bulk_create([
            AttendanceSession(
                course=self.course_a,
                start_time=now - timedelta(hours=100 - i),
                expiry_time=now - timedelta(hours=99 - i),
            )
            for i in range(50)
        ])

        self.s_70 = User.objects.create_user(email="s70@tuniv.edu", password="pw", role="student", section=self.sec)
        self.s_72 = User.objects.create_user(email="s72@tuniv.edu", password="pw", role="student", section=self.sec)
        self.s_74 = User.objects.create_user(email="s74@tuniv.edu", password="pw", role="student", section=self.sec)
        self.s_68 = User.objects.create_user(email="s68@tuniv.edu", password="pw", role="student", section=self.sec)
        self.s_76 = User.objects.create_user(email="s76@tuniv.edu", password="pw", role="student", section=self.sec)

        self.enr_70 = Enrollment.objects.create(student=self.s_70, course=self.course_a)
        self.enr_72 = Enrollment.objects.create(student=self.s_72, course=self.course_a)
        self.enr_74 = Enrollment.objects.create(student=self.s_74, course=self.course_a)
        self.enr_68 = Enrollment.objects.create(student=self.s_68, course=self.course_a)
        self.enr_76 = Enrollment.objects.create(student=self.s_76, course=self.course_a)

        def _mark(enr, count):
            AttendanceRecord.objects.bulk_create([
                AttendanceRecord(enrollment=enr, session=s, timestamp=s.start_time)
                for s in self.sessions_a[:count]
            ])

        _mark(self.enr_70, 35)  # 70.0%
        _mark(self.enr_72, 36)  # 72.0%
        _mark(self.enr_74, 37)  # 74.0%
        _mark(self.enr_68, 34)  # 68.0%
        _mark(self.enr_76, 38)  # 76.0%

    def test_borderline_eligibility_helper_boundaries(self):
        self.assertFalse(is_borderline_eligible(69.9, 100, margin=5.0))
        self.assertTrue(is_borderline_eligible(70.0, 100, margin=5.0))
        self.assertTrue(is_borderline_eligible(72.0, 100, margin=3.0))
        self.assertFalse(is_borderline_eligible(72.0, 100, margin=2.0))
        self.assertFalse(is_borderline_eligible(75.0, 100, margin=5.0))
        self.assertFalse(is_borderline_eligible(72.0, 0, margin=5.0))

    def test_clearance_margin_validation_and_authorization(self):
        # Student cannot clear
        self.client.force_authenticate(user=self.s_74)
        res = self.client.post("/api/attendance/clearance/", {"course_id": self.course_a.id, "student_id": self.s_74.id})
        self.assertEqual(res.status_code, 403)

        # Unassigned teacher cannot clear
        self.client.force_authenticate(user=self.other_teacher)
        res = self.client.post("/api/attendance/clearance/", {"course_id": self.course_a.id, "student_id": self.s_74.id})
        self.assertEqual(res.status_code, 404)

        self.client.force_authenticate(user=self.teacher)
        # Margin > 5% rejected
        res = self.client.post("/api/attendance/clearance/", {
            "course_id": self.course_a.id, "student_id": self.s_68.id, "margin": 8
        })
        self.assertEqual(res.status_code, 400)

        # 68% rejected at max 5% margin
        res = self.client.post("/api/attendance/clearance/", {
            "course_id": self.course_a.id, "student_id": self.s_68.id, "margin": 5
        })
        self.assertEqual(res.status_code, 400)

        # 72% rejected at 2% margin, accepted at 3% margin
        res = self.client.post("/api/attendance/clearance/", {
            "course_id": self.course_a.id, "student_id": self.s_72.id, "margin": 2
        })
        self.assertEqual(res.status_code, 400)

        res = self.client.post("/api/attendance/clearance/", {
            "course_id": self.course_a.id, "student_id": self.s_72.id, "margin": 3, "reason": "Medical note"
        })
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["cleared_count"], 1)

        # Already >=75% rejected
        res = self.client.post("/api/attendance/clearance/", {
            "course_id": self.course_a.id, "student_id": self.s_76.id, "margin": 5
        })
        self.assertEqual(res.status_code, 400)

    def test_bulk_clear_cross_view_consistency_and_revoke(self):
        self.client.force_authenticate(user=self.teacher)
        res = self.client.post("/api/attendance/clearance/", {
            "course_id": self.course_a.id,
            "clear_all_eligible": True,
            "margin": 5,
            "reason": "Borderline grace",
        })
        self.assertEqual(res.status_code, 200)
        # s_70, s_72, s_74 cleared (s_68 outside margin, s_76 already >=75%)
        self.assertEqual(res.data["cleared_count"], 3)
        self.assertEqual(set(res.data["cleared_student_ids"]), {self.s_70.id, self.s_72.id, self.s_74.id})

        # Course report reflects clearance cleanly
        rep = self.client.get(f"/api/reports/course/{self.course_a.id}/")
        self.assertEqual(rep.status_code, 200)
        self.assertEqual(rep.data["cleared_count"], 3)
        self.assertEqual(len(rep.data["defaulters_list"]), 1)
        self.assertEqual(rep.data["defaulters_list"][0]["id"], self.s_68.id)

        by_id = {st["id"]: st for st in rep.data["students"]}
        self.assertTrue(by_id[self.s_72.id]["is_cleared"])
        self.assertEqual(by_id[self.s_72.id]["attendance_percentage"], 75.0)
        self.assertEqual(by_id[self.s_72.id]["raw_attendance_percentage"], 72.0)
        self.assertIsNone(by_id[self.s_72.id]["tier"])

        # Direct warning notice to cleared student rejected
        notify_res = self.client.post("/api/reports/notify-student/", {
            "course_id": self.course_a.id, "student_id": self.s_72.id
        })
        self.assertEqual(notify_res.status_code, 400)

        # Teacher overview excludes cleared students from at_risk_count
        ov = self.client.get("/api/reports/teacher/overview/")
        self.assertEqual(ov.status_code, 200)
        self.assertEqual(ov.data["at_risk_count"], 1)

        # Student portal reflects cleared status & suppresses threshold warning
        self.client.force_authenticate(user=self.s_72)
        stu_sum = self.client.get("/api/reports/student/")
        self.assertEqual(stu_sum.status_code, 200)
        c_row = stu_sum.data["courses"][0]
        self.assertTrue(c_row["is_cleared"])
        self.assertEqual(c_row["attendance_percentage"], 75.0)
        self.assertEqual(c_row["raw_attendance_percentage"], 72.0)
        self.assertFalse(c_row["is_at_risk"])
        self.assertEqual(c_row["safety_status"], "cleared")

        stu_det = self.client.get(f"/api/reports/student/course/{self.course_a.id}/")
        self.assertTrue(stu_det.data["is_cleared"])
        self.assertEqual(stu_det.data["attendance_percentage"], 75.0)

        stu_notif = self.client.get("/api/auth/notifications/")
        self.assertEqual(stu_notif.data["unread_count"], 0)

        # Admin stats excludes cleared students from at_risk_students
        self.client.force_authenticate(user=self.admin)
        admin_stats = self.client.get("/api/admin/stats/")
        self.assertEqual(admin_stats.status_code, 200)
        self.assertEqual(admin_stats.data["needs_attention"]["at_risk_students"], 1)

        # Revoke clearance restores student to at-risk
        self.client.force_authenticate(user=self.teacher)
        rev = self.client.post("/api/attendance/clearance/revoke/", {
            "course_id": self.course_a.id, "student_id": self.s_72.id
        })
        self.assertEqual(rev.status_code, 200)
        self.assertEqual(rev.data["revoked_count"], 1)

        rep2 = self.client.get(f"/api/reports/course/{self.course_a.id}/")
        self.assertEqual(rep2.data["cleared_count"], 2)
        self.assertEqual(len(rep2.data["defaulters_list"]), 2)

    def test_natural_recovery_supersedes_clearance(self):
        clearance = AttendanceClearance.objects.create(
            enrollment=self.enr_74,
            cleared_by=self.teacher,
            original_percentage=74.0,
            target_percentage=75.0,
            margin_applied=1.0,
        )
        # Student reaches 38/50 = 76%
        eff = resolve_effective_attendance(38, 50, clearance=clearance)
        self.assertFalse(eff["is_cleared"])
        self.assertEqual(eff["attendance_percentage"], 76.0)

    def test_subject_pov_session_numbers_vs_admin_global_ids(self):
        # Create interleaved sessions in course_c and course_d
        course_c = Course.objects.create(name="Physics", institution=self.inst, department=self.dept, section=self.sec)
        course_d = Course.objects.create(name="Chemistry", institution=self.inst, department=self.dept, section=self.sec)
        CourseInstructor.objects.create(course=course_c, instructor=self.teacher)
        CourseInstructor.objects.create(course=course_d, instructor=self.teacher)

        now = timezone.now()
        c1 = AttendanceSession.objects.create(course=course_c, start_time=now - timedelta(hours=5), expiry_time=now - timedelta(hours=4))
        d1 = AttendanceSession.objects.create(course=course_d, start_time=now - timedelta(hours=4), expiry_time=now - timedelta(hours=3))
        c2 = AttendanceSession.objects.create(course=course_c, start_time=now - timedelta(hours=3), expiry_time=now - timedelta(hours=2))
        d2 = AttendanceSession.objects.create(course=course_d, start_time=now - timedelta(hours=2), expiry_time=now + timedelta(hours=1))

        # Teacher roster endpoint returns per-course session_number (2 for d2, NOT its global id)
        self.client.force_authenticate(user=self.teacher)
        roster_res = self.client.get(f"/api/sessions/{d2.id}/roster/")
        self.assertEqual(roster_res.status_code, 200)
        self.assertEqual(roster_res.data["session_number"], 2)

        # Teacher overview returns active_session.session_number = 2
        ov_res = self.client.get("/api/reports/teacher/overview/")
        self.assertEqual(ov_res.data["active_session"]["session_number"], 2)

        # Delete c2 and verify audit log uses subject-POV "Session 2"
        del_res = self.client.delete(f"/api/sessions/{c2.id}/")
        self.assertEqual(del_res.status_code, 200)

        # Also create a legacy audit entry referencing global ID d1.id
        AdminAuditLog.objects.create(
            actor=self.teacher,
            institution=self.inst,
            action="session_stopped",
            target_type="AttendanceSession",
            target_id=d1.id,
            target_label=f"Chemistry · Session #{d1.id}",
        )

        act_res = self.client.get("/api/auth/teacher-activity/")
        self.assertEqual(act_res.status_code, 200)
        labels = [item["target_label"] for item in act_res.data["items"]]
        self.assertTrue(any("Physics · Session 2" in lbl for lbl in labels), labels)
        self.assertTrue(any("Chemistry · Session 1" in lbl for lbl in labels), labels)
        self.assertFalse(any(f"Session #{d1.id}" in lbl for lbl in labels), labels)

        # Admin endpoint preserves global id alongside metadata
        self.client.force_authenticate(user=self.admin)
        admin_res = self.client.get("/api/admin/sessions/")
        self.assertEqual(admin_res.status_code, 200)
        rows = admin_res.data.get("results", admin_res.data)
        self.assertTrue(any(r["id"] == d2.id for r in rows))
