from datetime import timedelta
from django.contrib.auth import get_user_model
from django.db import connection
from django.test import override_settings
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APITestCase
from rest_framework_simplejwt.tokens import RefreshToken

from apps.attendance.models import AttendanceRecord, AttendanceSession, QRToken
from apps.courses.models import Course, CourseInstructor, CourseLink, Enrollment
from apps.institutions.models import Department, Institution, Section, Semester

User = get_user_model()


class TeacherAccessDualAuthAndScopingTests(APITestCase):
    """
    Multi-angle regression tests for:
      1. Cross-site dual-auth precedence (Authorization Bearer vs stale HTTPOnly cookie)
      2. HTTPS LogoutView cookie-clearing headers
      3. Teacher / co-instructor / unassigned teacher / student / multi-tenant admin permissions
      4. Malformed course_id resilience & atomic duplicate teacher_ids admin sync
    """

    def setUp(self):
        self.inst_a = Institution.objects.create(name="Alpha University", slug="alpha-uni")
        self.dept_a = Department.objects.create(name="Computer Science", institution=self.inst_a)
        self.sem_a = Semester.objects.create(number="Fall 2026", department=self.dept_a)
        self.sec_a = Section.objects.create(name="Section A", semester=self.sem_a)

        self.inst_b = Institution.objects.create(name="Beta University", slug="beta-uni")
        self.dept_b = Department.objects.create(name="Electrical Eng", institution=self.inst_b)

        self.teacher_a = User.objects.create_user(
            email="teacher.a@alpha.edu",
            password="password123",
            role="teacher",
            full_name="Dr. Alpha Primary",
            institution=self.inst_a,
            is_email_verified=True,
        )
        self.co_teacher_a = User.objects.create_user(
            email="co.teacher.a@alpha.edu",
            password="password123",
            role="teacher",
            full_name="Dr. Alpha Co",
            institution=self.inst_a,
            is_email_verified=True,
        )
        self.teacher_b = User.objects.create_user(
            email="teacher.b@alpha.edu",
            password="password123",
            role="teacher",
            full_name="Dr. Beta",
            institution=self.inst_a,
            is_email_verified=True,
        )
        self.teacher_empty = User.objects.create_user(
            email="teacher.empty@alpha.edu",
            password="password123",
            role="teacher",
            full_name="Dr. Unassigned",
            institution=self.inst_a,
            is_email_verified=True,
        )
        self.student = User.objects.create_user(
            email="24cs01@alpha.edu",
            password="password123",
            role="student",
            full_name="Student One",
            institution=self.inst_a,
            is_email_verified=True,
        )
        self.admin_a = User.objects.create_user(
            email="admin.a@alpha.edu",
            password="password123",
            role="admin",
            institution=self.inst_a,
            is_email_verified=True,
        )
        self.superuser = User.objects.create_superuser(
            email="super@quorum.edu",
            password="password123",
        )

        self.course_a = Course.objects.create(
            name="Operating Systems",
            institution=self.inst_a,
            department=self.dept_a,
            section=self.sec_a,
        )
        self.course_b = Course.objects.create(
            name="Compiler Construction",
            institution=self.inst_a,
            department=self.dept_a,
            section=self.sec_a,
        )
        self.course_inst_b = Course.objects.create(
            name="Power Systems",
            institution=self.inst_b,
            department=self.dept_b,
        )

        CourseInstructor.objects.create(course=self.course_a, instructor=self.teacher_a, is_primary=True)
        CourseInstructor.objects.create(course=self.course_a, instructor=self.co_teacher_a, is_primary=False)
        CourseInstructor.objects.create(course=self.course_b, instructor=self.teacher_b, is_primary=True)

        self.enr_a = Enrollment.objects.create(student=self.student, course=self.course_a)
        self.enr_b = Enrollment.objects.create(student=self.student, course=self.course_b)

        now = timezone.now()
        self.sess_a = AttendanceSession.objects.create(
            course=self.course_a,
            topic="Processes",
            start_time=now - timedelta(days=2),
            expiry_time=now - timedelta(days=2) + timedelta(hours=1),
        )
        self.sess_b = AttendanceSession.objects.create(
            course=self.course_b,
            topic="Lexing",
            start_time=now - timedelta(days=1),
            expiry_time=now - timedelta(days=1) + timedelta(hours=1),
        )

    def test_bearer_header_overrides_stale_access_token_cookie(self):
        """
        Production cross-site dual-auth regression:
        When Teacher A's stale cookie lingers in the browser while Teacher B sends
        an explicit Authorization: Bearer header, every teacher endpoint must
        authenticate as Teacher B — never returning 404 on Teacher B's own course.
        """
        token_a = str(RefreshToken.for_user(self.teacher_a).access_token)
        token_b = str(RefreshToken.for_user(self.teacher_b).access_token)

        self.client.cookies["access_token"] = token_a
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {token_b}")

        me_res = self.client.get("/api/auth/me/")
        self.assertEqual(me_res.status_code, 200)
        self.assertEqual(me_res.data["email"], self.teacher_b.email)
        self.assertIn("is_staff", me_res.data)

        courses_res = self.client.get("/api/auth/courses/")
        self.assertEqual(courses_res.status_code, 200)
        self.assertEqual([c["id"] for c in courses_res.data], [self.course_b.id])

        report_res = self.client.get(f"/api/reports/course/{self.course_b.id}/")
        self.assertEqual(report_res.status_code, 200)
        self.assertEqual(report_res.data["course_id"], self.course_b.id)

        history_res = self.client.get("/api/sessions/?page=1&page_size=12")
        self.assertEqual(history_res.status_code, 200)
        self.assertEqual(history_res.data["count"], 1)
        self.assertEqual(history_res.data["results"][0]["id"], self.sess_b.id)

    def test_cookie_only_authentication_still_works(self):
        token_a = str(RefreshToken.for_user(self.teacher_a).access_token)
        self.client.credentials()
        self.client.cookies["access_token"] = token_a

        res = self.client.get(f"/api/reports/course/{self.course_a.id}/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["course_id"], self.course_a.id)

    @override_settings(DEBUG=False)
    def test_logout_sets_secure_samesite_none_expiring_cookies_in_production(self):
        res = self.client.post("/api/auth/logout/", secure=True)
        self.assertEqual(res.status_code, 200)
        for name in ("access_token", "refresh_token"):
            self.assertIn(name, res.cookies)
            cookie = res.cookies[name]
            self.assertEqual(str(cookie["max-age"]), "0")
            self.assertTrue(cookie["secure"])
            self.assertTrue(cookie["httponly"])
            self.assertEqual(cookie["samesite"], "None")

    def test_primary_and_co_instructor_full_access_without_duplicates(self):
        for instructor in (self.teacher_a, self.co_teacher_a):
            self.client.force_authenticate(user=instructor)

            courses_res = self.client.get("/api/auth/courses/")
            self.assertEqual(courses_res.status_code, 200)
            self.assertEqual([c["id"] for c in courses_res.data], [self.course_a.id])

            rep_res = self.client.get(f"/api/reports/course/{self.course_a.id}/")
            self.assertEqual(rep_res.status_code, 200)
            self.assertEqual(rep_res.data["total_sessions"], 1)

            prof_res = self.client.get(f"/api/reports/course/{self.course_a.id}/student/{self.student.id}/")
            self.assertEqual(prof_res.status_code, 200)

            hist_res = self.client.get("/api/sessions/?page=1&page_size=12")
            self.assertEqual(hist_res.status_code, 200)
            self.assertEqual(hist_res.data["count"], 1)
            self.assertEqual(len(hist_res.data["results"]), 1)

    def test_unassigned_teacher_and_student_permission_boundaries(self):
        self.client.force_authenticate(user=self.teacher_b)

        rep_res = self.client.get(f"/api/reports/course/{self.course_a.id}/")
        self.assertEqual(rep_res.status_code, 404)
        self.assertEqual(rep_res.data["error"], "Course not found or you do not have access to it")

        prof_res = self.client.get(f"/api/reports/course/{self.course_a.id}/student/{self.student.id}/")
        self.assertEqual(prof_res.status_code, 404)

        notify_res = self.client.post(
            "/api/reports/notify-tier/",
            {"course_id": self.course_a.id, "tier": "CRITICAL"},
            format="json",
        )
        self.assertEqual(notify_res.status_code, 404)

        # Malformed non-integer course_id must return clean 404 instead of 500
        bad_id_res = self.client.post(
            "/api/reports/notify-tier/",
            {"course_id": "not-an-int", "tier": "CRITICAL"},
            format="json",
        )
        self.assertEqual(bad_id_res.status_code, 404)

        bad_single_res = self.client.post(
            "/api/reports/notify-student/",
            {"course_id": "bad", "student_id": self.student.id},
            format="json",
        )
        self.assertEqual(bad_single_res.status_code, 404)

        # History filtered to unassigned course returns 0 rows safely
        hist_res = self.client.get(f"/api/sessions/?page=1&page_size=12&course={self.course_a.id}")
        self.assertEqual(hist_res.status_code, 200)
        self.assertEqual(hist_res.data["count"], 0)
        self.assertEqual(hist_res.data["results"], [])

        # Student gets flat 403 regardless of course existence
        self.client.force_authenticate(user=self.student)
        student_res = self.client.get(f"/api/reports/course/{self.course_a.id}/")
        self.assertEqual(student_res.status_code, 403)

    def test_multi_tenant_admin_scoping_on_course_reports(self):
        self.client.force_authenticate(user=self.admin_a)
        own_res = self.client.get(f"/api/reports/course/{self.course_a.id}/")
        self.assertEqual(own_res.status_code, 200)

        other_res = self.client.get(f"/api/reports/course/{self.course_inst_b.id}/")
        self.assertEqual(other_res.status_code, 404)

        # Superuser retains access to both institutions
        self.client.force_authenticate(user=self.superuser)
        self.assertEqual(self.client.get(f"/api/reports/course/{self.course_a.id}/").status_code, 200)
        self.assertEqual(self.client.get(f"/api/reports/course/{self.course_inst_b.id}/").status_code, 200)

    def test_teacher_with_zero_courses_and_untaught_linked_courses(self):
        # Link course_a (teacher_a) with course_b (teacher_b) — neither teaches both
        CourseLink.objects.create(source_course=self.course_a, target_course=self.course_b)

        self.client.force_authenticate(user=self.teacher_a)
        courses_a = self.client.get("/api/auth/courses/").data
        self.assertEqual(len(courses_a), 1)
        self.assertEqual(courses_a[0]["linked_courses"], [])

        # Teacher with zero courses gets clean empty payloads everywhere
        self.client.force_authenticate(user=self.teacher_empty)
        self.assertEqual(self.client.get("/api/auth/courses/").data, [])
        self.assertEqual(self.client.get("/api/sessions/").data, [])
        paged = self.client.get("/api/sessions/?page=1&page_size=12")
        self.assertEqual(paged.status_code, 200)
        self.assertEqual(paged.data["count"], 0)
        self.assertEqual(paged.data["results"], [])
        ov = self.client.get("/api/reports/teacher/overview/")
        self.assertEqual(ov.status_code, 200)
        self.assertEqual(ov.data["courses_count"], 0)

    def test_admin_course_update_with_duplicate_teacher_ids_is_atomic(self):
        self.client.force_authenticate(user=self.superuser)
        res = self.client.put(
            f"/api/admin/courses/{self.course_a.id}/",
            {
                "name": self.course_a.name,
                "institution": self.inst_a.id,
                "department": self.dept_a.id,
                "section": self.sec_a.id,
                "teacher_ids": [self.teacher_a.id, self.teacher_a.id, self.co_teacher_a.id],
            },
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        assigned = list(
            CourseInstructor.objects.filter(course=self.course_a).order_by("-is_primary", "id")
        )
        self.assertEqual([ci.instructor_id for ci in assigned], [self.teacher_a.id, self.co_teacher_a.id])
        self.assertTrue(assigned[0].is_primary)
        self.assertFalse(assigned[1].is_primary)


class SessionHistoryAccuracyAndPerformanceTests(APITestCase):
    """
    Tests session numbering accuracy (timestamp ties, date filters, soft-deletes)
    and verifies O(1) constant query scaling across hot teacher, student, and admin APIs.
    """

    def setUp(self):
        self.inst = Institution.objects.create(name="Perf University", slug="perf-uni")
        self.dept1 = Department.objects.create(name="Dept 1", institution=self.inst)
        self.teacher = User.objects.create_user(
            email="perf.teacher@perf.edu",
            password="password123",
            role="teacher",
            full_name="Prof. Perf",
            institution=self.inst,
            is_email_verified=True,
        )
        self.admin = User.objects.create_superuser(
            email="perf.admin@perf.edu",
            password="password123",
        )
        self.student = User.objects.create_user(
            email="24perf01@perf.edu",
            password="password123",
            role="student",
            full_name="Perf Student",
            institution=self.inst,
            is_email_verified=True,
        )

    def _create_course_with_sessions(self, name, dept, session_count=2, enroll_student=True):
        course = Course.objects.create(name=name, institution=self.inst, department=dept)
        CourseInstructor.objects.create(course=course, instructor=self.teacher, is_primary=True)
        enr = Enrollment.objects.create(student=self.student, course=course) if enroll_student else None
        now = timezone.now()
        sessions = []
        for idx in range(session_count):
            s = AttendanceSession.objects.create(
                course=course,
                topic=f"{name} Lecture {idx + 1}",
                start_time=now - timedelta(days=session_count - idx),
                expiry_time=now - timedelta(days=session_count - idx) + timedelta(hours=1),
            )
            sessions.append(s)
            if enr and idx == 0:
                AttendanceRecord.objects.create(enrollment=enr, session=s, timestamp=now)
        return course, sessions, enr

    def test_same_timestamp_replicated_sessions_have_distinct_sequential_numbers(self):
        course = Course.objects.create(name="Databases", institution=self.inst, department=self.dept1)
        CourseInstructor.objects.create(course=course, instructor=self.teacher, is_primary=True)
        enr = Enrollment.objects.create(student=self.student, course=course)

        shared_time = timezone.now() - timedelta(days=2)
        s1 = AttendanceSession.objects.create(
            course=course, start_time=shared_time - timedelta(days=1), expiry_time=shared_time - timedelta(days=1)
        )
        s2 = AttendanceSession.objects.create(
            course=course, start_time=shared_time, expiry_time=shared_time
        )
        s3 = AttendanceSession.objects.create(
            course=course, start_time=shared_time, expiry_time=shared_time, is_replicated=True, replicated_from=s2
        )
        AttendanceRecord.objects.create(enrollment=enr, session=s2, timestamp=shared_time)

        self.client.force_authenticate(user=self.teacher)
        hist = self.client.get(f"/api/sessions/?page=1&page_size=12&course={course.id}")
        self.assertEqual(hist.status_code, 200)
        self.assertEqual(hist.data["count"], 3)
        by_id = {row["id"]: row["session_number"] for row in hist.data["results"]}
        self.assertEqual(by_id, {s1.id: 1, s2.id: 2, s3.id: 3})

        # Single-session PATCH uses AttendanceSessionSerializer.get_session_number — must also tie-break
        patch_s2 = self.client.patch(f"/api/sessions/{s2.id}/", {"topic": "Original"}, format="json")
        patch_s3 = self.client.patch(f"/api/sessions/{s3.id}/", {"topic": "Replicated"}, format="json")
        self.assertEqual(patch_s2.data["session_number"], 2)
        self.assertEqual(patch_s3.data["session_number"], 3)

        # Admin sessions list must also assign distinct 1, 2, 3
        self.client.force_authenticate(user=self.admin)
        admin_res = self.client.get(f"/api/admin/sessions/?course={course.id}")
        self.assertEqual(admin_res.status_code, 200)
        admin_rows = admin_res.data.get("results", admin_res.data)
        admin_by_id = {row["id"]: row["session_number"] for row in admin_rows}
        self.assertEqual(admin_by_id, {s1.id: 1, s2.id: 2, s3.id: 3})

        # Student detail endpoint must also have deterministic 1, 2, 3
        self.client.force_authenticate(user=self.student)
        stu_res = self.client.get(f"/api/reports/student/course/{course.id}/")
        self.assertEqual(stu_res.status_code, 200)
        self.assertEqual([r["session_number"] for r in stu_res.data["session_log"]], [1, 2, 3])
        self.assertEqual([r["session_id"] for r in stu_res.data["session_log"]], [s1.id, s2.id, s3.id])

    def test_date_filtered_course_report_preserves_true_session_numbers(self):
        course = Course.objects.create(name="Networking", institution=self.inst, department=self.dept1)
        CourseInstructor.objects.create(course=course, instructor=self.teacher, is_primary=True)
        now = timezone.now()
        AttendanceSession.objects.create(course=course, start_time=now - timedelta(days=10), expiry_time=now - timedelta(days=10))
        AttendanceSession.objects.create(course=course, start_time=now - timedelta(days=8), expiry_time=now - timedelta(days=8))
        recent = AttendanceSession.objects.create(course=course, start_time=now - timedelta(days=1), expiry_time=now - timedelta(days=1))

        self.client.force_authenticate(user=self.teacher)
        from_str = timezone.localtime(now - timedelta(days=2)).strftime("%Y-%m-%d")
        rep = self.client.get(f"/api/reports/course/{course.id}/?date_from={from_str}")
        self.assertEqual(rep.status_code, 200)
        self.assertEqual(rep.data["total_sessions"], 1)
        self.assertEqual(rep.data["session_list"][0]["id"], recent.id)
        self.assertEqual(rep.data["session_list"][0]["session_number"], 3)

    def test_soft_deleted_sessions_excluded_from_admin_stats_and_student_notifications(self):
        course, sessions, enr = self._create_course_with_sessions("Security", self.dept1, session_count=2)
        now = timezone.now()
        # Student attended s1 (created in helper) and s2
        AttendanceRecord.objects.create(enrollment=enr, session=sessions[1], timestamp=now)

        # Soft-delete s1 (leaving only s2 active: 1/1 = 100%, NOT 2/1 = 200%!)
        sessions[0].deleted_at = now
        sessions[0].save(update_fields=["deleted_at"])

        self.client.force_authenticate(user=self.admin)
        stats = self.client.get("/api/admin/stats/")
        self.assertEqual(stats.status_code, 200)
        dept_card = stats.data["department_health"][0]
        self.assertEqual(dept_card["records_count"], 1)
        self.assertEqual(dept_card["attendance_rate"], 100.0)
        self.assertEqual(stats.data["needs_attention"]["at_risk_students"], 0)

        self.client.force_authenticate(user=self.student)
        stu_rep = self.client.get("/api/reports/student/")
        self.assertEqual(stu_rep.status_code, 200)
        self.assertEqual(stu_rep.data["courses"][0]["total_sessions"], 1)
        self.assertEqual(stu_rep.data["courses"][0]["attended_count"], 1)
        self.assertEqual(stu_rep.data["courses"][0]["attendance_percentage"], 100.0)

        notifs = self.client.get("/api/auth/notifications/")
        self.assertEqual(notifs.status_code, 200)
        self.assertEqual(notifs.data["items"], [])

    def test_teacher_overview_scales_in_constant_queries(self):
        self._create_course_with_sessions("Course 1", self.dept1, session_count=2)
        self.client.force_authenticate(user=self.teacher)

        with CaptureQueriesContext(connection) as q_one:
            res1 = self.client.get("/api/reports/teacher/overview/")
        self.assertEqual(res1.status_code, 200)
        self.assertEqual(res1.data["courses_count"], 1)

        for i in range(2, 5):
            self._create_course_with_sessions(f"Course {i}", self.dept1, session_count=2)

        with CaptureQueriesContext(connection) as q_four:
            res4 = self.client.get("/api/reports/teacher/overview/")
        self.assertEqual(res4.status_code, 200)
        self.assertEqual(res4.data["courses_count"], 4)
        self.assertEqual(res4.data["total_sessions"], 8)
        self.assertEqual(
            len(q_one),
            len(q_four),
            f"TeacherOverviewView regressed to N+1: 1 course={len(q_one)} queries, 4 courses={len(q_four)} queries",
        )

    def test_student_reports_and_notifications_scale_in_constant_queries(self):
        self._create_course_with_sessions("Sub 1", self.dept1, session_count=2)
        self.client.force_authenticate(user=self.student)

        with CaptureQueriesContext(connection) as q_rep_1:
            self.assertEqual(self.client.get("/api/reports/student/").status_code, 200)
        with CaptureQueriesContext(connection) as q_notif_1:
            self.assertEqual(self.client.get("/api/auth/notifications/").status_code, 200)

        for i in range(2, 5):
            self._create_course_with_sessions(f"Sub {i}", self.dept1, session_count=2)

        with CaptureQueriesContext(connection) as q_rep_4:
            res_rep_4 = self.client.get("/api/reports/student/")
        with CaptureQueriesContext(connection) as q_notif_4:
            res_notif_4 = self.client.get("/api/auth/notifications/")

        self.assertEqual(len(res_rep_4.data["courses"]), 4)
        self.assertEqual(res_notif_4.status_code, 200)
        self.assertEqual(len(q_rep_1), len(q_rep_4), "StudentAttendanceReportView regressed to N+1")
        self.assertEqual(len(q_notif_1), len(q_notif_4), "Student NotificationsView regressed to N+1")

    def test_session_history_and_admin_sessions_scale_in_constant_queries(self):
        course, _, _ = self._create_course_with_sessions("History Scale", self.dept1, session_count=2)
        self.client.force_authenticate(user=self.teacher)
        with CaptureQueriesContext(connection) as q_hist_2:
            res_2 = self.client.get("/api/sessions/?page=1&page_size=12")
        self.assertEqual(res_2.data["count"], 2)

        self.client.force_authenticate(user=self.admin)
        with CaptureQueriesContext(connection) as q_admin_2:
            self.assertEqual(self.client.get("/api/admin/sessions/").status_code, 200)

        now = timezone.now()
        for i in range(8):
            AttendanceSession.objects.create(
                course=course,
                start_time=now - timedelta(hours=i + 1),
                expiry_time=now - timedelta(hours=i),
            )

        self.client.force_authenticate(user=self.teacher)
        with CaptureQueriesContext(connection) as q_hist_10:
            res_10 = self.client.get("/api/sessions/?page=1&page_size=12")
        self.assertEqual(res_10.data["count"], 10)
        self.assertEqual(len(q_hist_2), len(q_hist_10), "Teacher session history regressed to N+1")

        self.client.force_authenticate(user=self.admin)
        with CaptureQueriesContext(connection) as q_admin_10:
            self.assertEqual(self.client.get("/api/admin/sessions/").status_code, 200)
        self.assertEqual(len(q_admin_2), len(q_admin_10), "AdminSessionViewSet regressed to N+1")

    def test_admin_stats_scales_in_constant_queries_across_departments(self):
        self._create_course_with_sessions("Dept1 Course", self.dept1, session_count=2)
        self.client.force_authenticate(user=self.admin)
        with CaptureQueriesContext(connection) as q_1dept:
            res1 = self.client.get("/api/admin/stats/")
        self.assertEqual(res1.status_code, 200)
        self.assertEqual(len(res1.data["department_health"]), 1)

        for i in range(2, 5):
            dept = Department.objects.create(name=f"Dept {i}", institution=self.inst)
            self._create_course_with_sessions(f"Dept{i} Course", dept, session_count=2)

        with CaptureQueriesContext(connection) as q_4depts:
            res4 = self.client.get("/api/admin/stats/")
        self.assertEqual(res4.status_code, 200)
        self.assertEqual(len(res4.data["department_health"]), 4)
        self.assertEqual(
            len(q_1dept),
            len(q_4depts),
            f"AdminStatsView regressed to N+1: 1 dept={len(q_1dept)}, 4 depts={len(q_4depts)}",
        )

    def test_mark_attendance_scan_uses_lean_queries_and_handles_duplicates(self):
        course = Course.objects.create(name="High Concurrency", institution=self.inst, department=self.dept1)
        CourseInstructor.objects.create(course=course, instructor=self.teacher, is_primary=True)
        Enrollment.objects.create(student=self.student, course=course)

        now = timezone.now()
        session = AttendanceSession.objects.create(
            course=course,
            start_time=now,
            expiry_time=now + timedelta(minutes=30),
        )
        token = QRToken.objects.create(session=session, expiry_time=now + timedelta(seconds=10))

        self.client.force_authenticate(user=self.student)
        with CaptureQueriesContext(connection) as q_mark:
            first = self.client.post("/api/attendance/mark/", {"token_uuid": str(token.token_uuid)}, format="json")
        self.assertEqual(first.status_code, 201)
        # Verify save() skips full_clean()'s redundant FK/unique SELECTs (bounded <= 6 queries total)
        self.assertLessEqual(len(q_mark), 6, f"Expected lean scan queries (<=6), got {len(q_mark)}")

        # Duplicate scan returns 200 already_recorded cleanly
        dup = self.client.post("/api/attendance/mark/", {"token_uuid": str(token.token_uuid)}, format="json")
        self.assertEqual(dup.status_code, 200)
        self.assertTrue(dup.data["already_recorded"])

        # Mismatched enrollment/session course invariant is still enforced by AttendanceRecord.save()
        from django.core.exceptions import ValidationError
        other_course = Course.objects.create(name="Other Course", institution=self.inst, department=self.dept1)
        other_session = AttendanceSession.objects.create(
            course=other_course, start_time=now, expiry_time=now + timedelta(minutes=30)
        )
        enr = Enrollment.objects.get(student=self.student, course=course)
        with self.assertRaises(ValidationError):
            AttendanceRecord.objects.create(enrollment=enr, session=other_session, timestamp=now)
