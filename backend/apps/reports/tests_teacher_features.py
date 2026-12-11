from datetime import timedelta
from django.contrib.auth import get_user_model
from django.core import mail
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.attendance.models import AttendanceRecord, AttendanceSession
from apps.courses.models import Course, CourseInstructor, Enrollment
from apps.institutions.models import Department, Institution, Section, Semester
from apps.reports.models import NotificationLog
from apps.reports.tasks import send_weekly_teacher_digests

User = get_user_model()


class TeacherReportsAndAlertsTests(APITestCase):
    def setUp(self):
        self.institution = Institution.objects.create(name="Horizon University", slug="horizon")
        self.dept = Department.objects.create(name="Data Science", institution=self.institution)
        self.semester = Semester.objects.create(number="Fall 2026", department=self.dept)
        self.section = Section.objects.create(name="Section A", semester=self.semester)

        self.teacher = User.objects.create_user(
            email="dr.sara@horizon.edu",
            password="password123",
            role="teacher",
            full_name="Dr. Sara Ali",
            institution=self.institution,
        )
        self.student_good = User.objects.create_user(
            email="22ds01@horizon.edu",
            password="password123",
            role="student",
            full_name="Zainab Noor",
            registration_number="22-DS-01",
            institution=self.institution,
        )
        self.student_risk = User.objects.create_user(
            email="22ds02@horizon.edu",
            password="password123",
            role="student",
            full_name="Hamza Tariq",
            registration_number="22-DS-02",
            institution=self.institution,
        )
        self.course = Course.objects.create(
            name="Machine Learning",
            institution=self.institution,
            department=self.dept,
            section=self.section,
        )
        CourseInstructor.objects.create(course=self.course, instructor=self.teacher, is_primary=True)
        self.enr_good = Enrollment.objects.create(student=self.student_good, course=self.course)
        self.enr_risk = Enrollment.objects.create(student=self.student_risk, course=self.course)

        now = timezone.now()
        self.s1 = AttendanceSession.objects.create(
            course=self.course, topic="Linear Regression", start_time=now - timedelta(days=3), expiry_time=now - timedelta(days=3)
        )
        self.s2 = AttendanceSession.objects.create(
            course=self.course, topic="Logistic Regression", start_time=now - timedelta(days=1), expiry_time=now - timedelta(days=1)
        )
        AttendanceRecord.objects.create(enrollment=self.enr_good, session=self.s1, timestamp=now)
        AttendanceRecord.objects.create(enrollment=self.enr_good, session=self.s2, timestamp=now)
        # student_risk attended 0/2 -> 0% CRITICAL

    def test_course_report_has_multitenant_meta_and_registration_numbers(self):
        self.client.force_authenticate(user=self.teacher)
        res = self.client.get(f"/api/reports/course/{self.course.id}/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["institution_name"], "Horizon University")
        self.assertEqual(res.data["department_name"], "Data Science")
        self.assertEqual(res.data["semester_name"], "Fall 2026")
        self.assertEqual(res.data["section_name"], "Section A")
        self.assertEqual(res.data["instructor_names"], ["Dr. Sara Ali"])
        self.assertEqual(res.data["threshold"], 75.0)

        by_email = {s["email"]: s for s in res.data["students"]}
        self.assertEqual(by_email["22ds01@horizon.edu"]["registration_number"], "22-DS-01")
        self.assertEqual(by_email["22ds02@horizon.edu"]["registration_number"], "22-DS-02")
        self.assertEqual(by_email["22ds02@horizon.edu"]["tier"], "CRITICAL")
        self.assertEqual(by_email["22ds02@horizon.edu"]["needed_to_recover"], 6)

    def test_teacher_overview_and_student_360_profile(self):
        self.client.force_authenticate(user=self.teacher)
        ov = self.client.get("/api/reports/teacher/overview/")
        self.assertEqual(ov.status_code, 200)
        self.assertEqual(ov.data["courses_count"], 1)
        self.assertEqual(ov.data["at_risk_count"], 1)
        self.assertEqual(ov.data["total_sessions"], 2)
        self.assertEqual(len(ov.data["course_summaries"][0]["recent_rates"]), 2)

        prof = self.client.get(f"/api/reports/course/{self.course.id}/student/{self.student_risk.id}/")
        self.assertEqual(prof.status_code, 200)
        self.assertEqual(prof.data["student"]["registration_number"], "22-DS-02")
        self.assertEqual(len(prof.data["session_log"]), 2)
        self.assertEqual(prof.data["session_log"][0]["topic"], "Linear Regression")

    def test_custom_note_and_24h_cooldown_on_notifications(self):
        self.client.force_authenticate(user=self.teacher)
        mail.outbox = []
        res1 = self.client.post(
            "/api/reports/notify-tier/",
            {
                "course_id": self.course.id,
                "tier": "CRITICAL",
                "custom_note": "Please meet me in Office 204 before Friday.",
            },
            format="json",
        )
        self.assertEqual(res1.status_code, 200)
        self.assertEqual(res1.data["notified"], [self.student_risk.email])
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("Office 204 before Friday", mail.outbox[0].body)
        self.assertIn("0.0%", mail.outbox[0].body)
        self.assertNotIn("recover", mail.outbox[0].body.lower())
        self.assertNotIn("consecutive", mail.outbox[0].body.lower())
        html_alt = mail.outbox[0].alternatives[0][0]
        self.assertIn("0.0%", html_alt)
        self.assertNotIn("recover", html_alt.lower())
        self.assertNotIn("consecutive", html_alt.lower())
        self.assertEqual(NotificationLog.objects.filter(course=self.course, status="sent").count(), 1)

        # Second bulk send within 24h hits 429 cooldown
        res2 = self.client.post(
            "/api/reports/notify-tier/",
            {"course_id": self.course.id, "tier": "CRITICAL"},
            format="json",
        )
        self.assertEqual(res2.status_code, 429)

        # Single-student resend within 24h returns 429 unless force=True
        res_single = self.client.post(
            "/api/reports/notify-student/",
            {"course_id": self.course.id, "student_id": self.student_risk.id},
            format="json",
        )
        self.assertEqual(res_single.status_code, 429)

    def test_weekly_digest_task_and_preferences(self):
        self.client.force_authenticate(user=self.teacher)
        pref_res = self.client.get("/api/reports/teacher/digest-preferences/")
        self.assertEqual(pref_res.status_code, 200)
        self.assertTrue(pref_res.data["weekly_digest_enabled"])

        mail.outbox = []
        digest_res = send_weekly_teacher_digests.apply(args=[self.teacher.id]).get()
        self.assertEqual(digest_res["teachers_notified"], 1)
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("Machine Learning", mail.outbox[0].body)
