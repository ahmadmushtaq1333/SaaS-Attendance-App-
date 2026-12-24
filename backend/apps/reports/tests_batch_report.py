from datetime import timedelta
from django.contrib.auth import get_user_model
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.attendance.models import AttendanceClearance, AttendanceRecord, AttendanceSession
from apps.courses.models import Course, CourseInstructor, Enrollment
from apps.institutions.models import Department, Institution, Section, Semester

User = get_user_model()


class AdminBatchReportTests(APITestCase):
    """Tests for GET /api/reports/admin/batch/."""

    def setUp(self):
        self.inst_a = Institution.objects.create(name="Alpha University", slug="alpha-batch")
        self.dept_cs = Department.objects.create(name="Computer Science", institution=self.inst_a)
        self.dept_ee = Department.objects.create(name="Electrical Engineering", institution=self.inst_a)
        self.sem_5 = Semester.objects.create(number="Semester 5", department=self.dept_cs)
        self.sec_a = Section.objects.create(name="Section A", semester=self.sem_5)
        self.sec_b = Section.objects.create(name="Section B", semester=self.sem_5)

        self.inst_b = Institution.objects.create(name="Beta College", slug="beta-batch")
        self.dept_b = Department.objects.create(name="Physics", institution=self.inst_b)
        self.sem_b = Semester.objects.create(number="Semester 1", department=self.dept_b)
        self.sec_b_other = Section.objects.create(name="Section X", semester=self.sem_b)

        self.superuser = User.objects.create_superuser(email="super-batch@quorum.edu", password="password123")
        self.admin_a = User.objects.create_user(
            email="admin-a-batch@alpha.edu",
            password="password123",
            role="admin",
            institution=self.inst_a,
        )
        self.admin_ee = User.objects.create_user(
            email="admin-ee-batch@alpha.edu",
            password="password123",
            role="admin",
            institution=self.inst_a,
            department=self.dept_ee,
        )
        self.admin_b = User.objects.create_user(
            email="admin-b-batch@beta.edu",
            password="password123",
            role="admin",
            institution=self.inst_b,
        )
        self.teacher = User.objects.create_user(
            email="teacher-batch@alpha.edu",
            password="password123",
            role="teacher",
            full_name="Dr. Ali",
            institution=self.inst_a,
            department=self.dept_cs,
        )

        # Students in Section A
        self.s1 = User.objects.create_user(
            email="22cs01@alpha.edu",
            password="password123",
            role="student",
            full_name="Ayesha Khan",
            section=self.sec_a,
        )
        self.s2 = User.objects.create_user(
            email="22cs02@alpha.edu",
            password="password123",
            role="student",
            full_name="Bilal Ahmed",
            section=self.sec_a,
        )
        # Student in Section B
        self.s3 = User.objects.create_user(
            email="22cs03@alpha.edu",
            password="password123",
            role="student",
            full_name="Sara Noor",
            section=self.sec_b,
        )

        # Section A courses: DSA (4 sessions), OS (4 sessions), Seminar (0 sessions)
        self.c_dsa_a = Course.objects.create(
            name="Data Structures", institution=self.inst_a, department=self.dept_cs, section=self.sec_a
        )
        self.c_os_a = Course.objects.create(
            name="Operating Systems", institution=self.inst_a, department=self.dept_cs, section=self.sec_a
        )
        self.c_sem_a = Course.objects.create(
            name="Seminar", institution=self.inst_a, department=self.dept_cs, section=self.sec_a
        )
        # Section B course
        self.c_dsa_b = Course.objects.create(
            name="Data Structures", institution=self.inst_a, department=self.dept_cs, section=self.sec_b
        )

        CourseInstructor.objects.create(course=self.c_dsa_a, instructor=self.teacher, is_primary=True)

        # Enrollments
        self.enr_s1_dsa = Enrollment.objects.create(student=self.s1, course=self.c_dsa_a)
        self.enr_s1_os = Enrollment.objects.create(student=self.s1, course=self.c_os_a)
        self.enr_s1_sem = Enrollment.objects.create(student=self.s1, course=self.c_sem_a)

        self.enr_s2_dsa = Enrollment.objects.create(student=self.s2, course=self.c_dsa_a)
        self.enr_s2_os = Enrollment.objects.create(student=self.s2, course=self.c_os_a)
        # s2 intentionally NOT enrolled in c_sem_a to verify enrolled=False

        self.enr_s3_dsa = Enrollment.objects.create(student=self.s3, course=self.c_dsa_b)

        now = timezone.now()
        self.dsa_sessions = [
            AttendanceSession.objects.create(
                course=self.c_dsa_a,
                start_time=now - timedelta(days=10 - i * 2),
                expiry_time=now - timedelta(days=10 - i * 2) + timedelta(hours=1),
            )
            for i in range(4)
        ]
        self.os_sessions = [
            AttendanceSession.objects.create(
                course=self.c_os_a,
                start_time=now - timedelta(days=9 - i * 2),
                expiry_time=now - timedelta(days=9 - i * 2) + timedelta(hours=1),
            )
            for i in range(4)
        ]
        self.dsa_b_sess = AttendanceSession.objects.create(
            course=self.c_dsa_b,
            start_time=now - timedelta(days=1),
            expiry_time=now - timedelta(days=1) + timedelta(hours=1),
        )

        # s1: DSA 4/4 (100%), OS 3/4 (75%), Seminar 0/0 (N/A) -> Overall 87.5%, Clear
        for sess in self.dsa_sessions:
            AttendanceRecord.objects.create(enrollment=self.enr_s1_dsa, session=sess, timestamp=now)
        for sess in self.os_sessions[:3]:
            AttendanceRecord.objects.create(enrollment=self.enr_s1_os, session=sess, timestamp=now)

        # s2: DSA 3/4 (75%), OS 2/4 (50% -> Short)
        for sess in self.dsa_sessions[:3]:
            AttendanceRecord.objects.create(enrollment=self.enr_s2_dsa, session=sess, timestamp=now)
        for sess in self.os_sessions[:2]:
            AttendanceRecord.objects.create(enrollment=self.enr_s2_os, session=sess, timestamp=now)

        # s3: DSA-B 1/1 (100%)
        AttendanceRecord.objects.create(enrollment=self.enr_s3_dsa, session=self.dsa_b_sess, timestamp=now)

    def test_single_section_batch_report_accuracy_and_clearance(self):
        # Clear s2's borderline/short OS enrollment to verify clearance propagation
        AttendanceClearance.objects.create(
            enrollment=self.enr_s2_os,
            cleared_by=self.teacher,
            original_percentage=50.0,
            margin_applied=25.0,
            target_percentage=75.0,
            reason="Medical leave",
        )

        self.client.force_authenticate(user=self.admin_a)
        res = self.client.get(f"/api/reports/admin/batch/?section_id={self.sec_a.id}")
        self.assertEqual(res.status_code, 200)
        data = res.data

        self.assertEqual(data["scope_mode"], "section")
        self.assertEqual(data["total_students"], 2)
        self.assertEqual(data["total_subjects"], 3)
        self.assertEqual(data["students_with_short_attendance"], 0)

        by_email = {s["email"]: s for s in data["students"]}
        s1 = by_email["22cs01@alpha.edu"]
        self.assertEqual(s1["subjects"][str(self.c_dsa_a.id)]["attendance_percentage"], 100.0)
        self.assertEqual(s1["subjects"][str(self.c_os_a.id)]["attendance_percentage"], 75.0)
        self.assertEqual(s1["subjects"][str(self.c_sem_a.id)]["status"], "N/A")
        self.assertEqual(s1["overall_percentage"], 87.5)
        self.assertEqual(s1["overall_status"], "Clear")

        s2 = by_email["22cs02@alpha.edu"]
        self.assertFalse(s2["subjects"][str(self.c_sem_a.id)]["enrolled"])
        self.assertTrue(s2["subjects"][str(self.c_os_a.id)]["is_cleared"])
        self.assertEqual(s2["subjects"][str(self.c_os_a.id)]["attendance_percentage"], 75.0)
        self.assertEqual(s2["subjects"][str(self.c_os_a.id)]["raw_attendance_percentage"], 50.0)
        self.assertEqual(s2["subjects_below_threshold"], 0)
        self.assertEqual(s2["overall_status"], "Clear")

        # Per-subject session matrix included for Excel subject tabs
        dsa_subj = next(sub for sub in data["subjects"] if sub["course_id"] == self.c_dsa_a.id)
        self.assertEqual(len(dsa_subj["session_list"]), 4)
        self.assertEqual(dsa_subj["instructor_names"], ["Dr. Ali"])

    def test_semester_all_sections_combines_sections(self):
        self.client.force_authenticate(user=self.admin_a)
        res = self.client.get(f"/api/reports/admin/batch/?semester_id={self.sem_5.id}")
        self.assertEqual(res.status_code, 200)
        data = res.data

        self.assertEqual(data["scope_mode"], "semester")
        self.assertEqual(data["section_name"], "All Sections")
        self.assertEqual(data["total_students"], 3)
        self.assertEqual(data["total_subjects"], 4)
        self.assertEqual(data["students_with_short_attendance"], 1)  # s2 short in OS

    def test_date_range_preserves_true_session_numbers(self):
        cutoff_date = timezone.localtime(self.dsa_sessions[2].start_time).date().isoformat()
        self.client.force_authenticate(user=self.admin_a)
        res = self.client.get(f"/api/reports/admin/batch/?section_id={self.sec_a.id}&date_from={cutoff_date}")
        self.assertEqual(res.status_code, 200)
        dsa_subj = next(sub for sub in res.data["subjects"] if sub["course_id"] == self.c_dsa_a.id)
        self.assertEqual(len(dsa_subj["session_list"]), 2)
        self.assertEqual([s["session_number"] for s in dsa_subj["session_list"]], [3, 4])

    def test_permissions_and_tenant_isolation(self):
        # Missing params -> 400
        self.client.force_authenticate(user=self.admin_a)
        self.assertEqual(self.client.get("/api/reports/admin/batch/").status_code, 400)
        self.assertEqual(self.client.get("/api/reports/admin/batch/?section_id=abc").status_code, 400)
        self.assertEqual(self.client.get("/api/reports/admin/batch/?section_id=99999").status_code, 404)

        # Cross-institution admin -> 403
        self.client.force_authenticate(user=self.admin_b)
        self.assertEqual(
            self.client.get(f"/api/reports/admin/batch/?section_id={self.sec_a.id}").status_code, 403
        )
        # Department-scoped admin for EE cannot view CS -> 403
        self.client.force_authenticate(user=self.admin_ee)
        self.assertEqual(
            self.client.get(f"/api/reports/admin/batch/?section_id={self.sec_a.id}").status_code, 403
        )
        # Teacher & student -> 403
        self.client.force_authenticate(user=self.teacher)
        self.assertEqual(
            self.client.get(f"/api/reports/admin/batch/?section_id={self.sec_a.id}").status_code, 403
        )
        self.client.force_authenticate(user=self.s1)
        self.assertEqual(
            self.client.get(f"/api/reports/admin/batch/?section_id={self.sec_a.id}").status_code, 403
        )
        # Superuser -> 200
        self.client.force_authenticate(user=self.superuser)
        self.assertEqual(
            self.client.get(f"/api/reports/admin/batch/?section_id={self.sec_a.id}").status_code, 200
        )

    def test_constant_query_count(self):
        self.client.force_authenticate(user=self.admin_a)
        with CaptureQueriesContext(connection) as ctx:
            res = self.client.get(f"/api/reports/admin/batch/?section_id={self.sec_a.id}")
        self.assertEqual(res.status_code, 200)
        # Bounded flat query count regardless of student/subject scaling
        self.assertLessEqual(len(ctx), 12, f"Too many queries: {len(ctx)}")
