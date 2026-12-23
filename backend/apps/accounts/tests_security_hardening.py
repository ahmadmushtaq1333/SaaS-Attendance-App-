from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from apps.courses.models import Course, Enrollment
from apps.institutions.models import Department, Institution, Section, Semester

User = get_user_model()


class SecurityHardeningTests(TestCase):
    def setUp(self):
        self.client = APIClient()

        # Institution A
        self.inst_a = Institution.objects.create(name="Inst A", slug="insta", domain="insta.edu")
        self.dept_a = Department.objects.create(name="CS-A", institution=self.inst_a)
        self.sem_a = Semester.objects.create(number="1", department=self.dept_a)
        self.sec_a = Section.objects.create(name="A1", semester=self.sem_a)
        self.admin_a = User.objects.create_user(
            email="admin@insta.edu", password="pw", role="admin", institution=self.inst_a, is_staff=True
        )
        self.teacher_a = User.objects.create_user(
            email="teacher@insta.edu", password="pw", role="teacher", institution=self.inst_a, department=self.dept_a
        )
        self.student_a = User.objects.create_user(
            email="studenta@insta.edu", password="pw", role="student", section=self.sec_a, registration_number="REG-A-001"
        )
        self.course_a = Course.objects.create(
            name="Algo A", institution=self.inst_a, department=self.dept_a, section=self.sec_a
        )

        # Institution B
        self.inst_b = Institution.objects.create(name="Inst B", slug="instb", domain="instb.edu")
        self.dept_b = Department.objects.create(name="CS-B", institution=self.inst_b)
        self.sem_b = Semester.objects.create(number="1", department=self.dept_b)
        self.sec_b = Section.objects.create(name="B1", semester=self.sem_b)
        self.teacher_b = User.objects.create_user(
            email="teacher@instb.edu", password="pw", role="teacher", institution=self.inst_b, department=self.dept_b
        )
        self.student_b = User.objects.create_user(
            email="studentb@instb.edu", password="pw", role="student", section=self.sec_b, registration_number="REG-B-001"
        )
        self.course_b = Course.objects.create(
            name="Algo B", institution=self.inst_b, department=self.dept_b, section=self.sec_b
        )

    def test_cross_tenant_device_reset_blocked(self):
        self.client.force_authenticate(user=self.admin_a)
        res = self.client.post(f"/api/auth/{self.student_b.id}/reset-device/")
        self.assertEqual(res.status_code, 403)
        res2 = self.client.post(f"/api/auth/{self.student_b.id}/reset-daily-lock/")
        self.assertEqual(res2.status_code, 403)

    def test_scoped_admin_cannot_escalate_or_write_cross_tenant(self):
        self.client.force_authenticate(user=self.admin_a)

        # Cannot create role=admin user
        res = self.client.post("/api/admin/users/", {
            "email": "evil@insta.edu", "role": "admin", "institution": self.inst_a.id
        })
        self.assertEqual(res.status_code, 400)

        # Cannot create user in Institution B
        res = self.client.post("/api/admin/users/", {
            "email": "x@instb.edu", "role": "student", "section": self.sec_b.id
        })
        self.assertEqual(res.status_code, 403)

        # Cannot create course in Institution B
        res = self.client.post("/api/admin/courses/", {
            "name": "Hacked", "institution": self.inst_b.id, "department": self.dept_b.id
        })
        self.assertEqual(res.status_code, 403)

        # Cannot assign Inst B teacher to Inst A course
        res = self.client.post("/api/admin/courses/", {
            "name": "CrossTeach",
            "institution": self.inst_a.id,
            "department": self.dept_a.id,
            "teacher_ids": [self.teacher_b.id],
        })
        self.assertEqual(res.status_code, 400)

        # Cannot enroll Inst B student into Inst A course
        res = self.client.post("/api/admin/enrollments/", {
            "course": self.course_a.id, "student": self.student_b.id
        })
        self.assertEqual(res.status_code, 400)

        # Cannot link Inst A course to Inst B course
        res = self.client.post("/api/admin/course-links/", {
            "source_course": self.course_a.id, "target_course": self.course_b.id
        })
        self.assertEqual(res.status_code, 400)

        # Cannot create department/semester/section in Inst B
        self.assertEqual(
            self.client.post("/api/admin/departments/", {"name": "X", "institution": self.inst_b.id}).status_code, 403
        )
        self.assertEqual(
            self.client.post("/api/admin/semesters/", {"number": "9", "department": self.dept_b.id}).status_code, 403
        )
        self.assertEqual(
            self.client.post("/api/admin/sections/", {"name": "Z", "semester": self.sem_b.id}).status_code, 403
        )

        # bulk_generate cross-institution course rejected
        res = self.client.post("/api/admin/users/bulk-generate/", {
            "section_id": self.sec_a.id, "course_id": self.course_b.id, "count": 1
        })
        self.assertEqual(res.status_code, 400)

    def test_student_cannot_poll_async_task_status(self):
        self.client.force_authenticate(user=self.student_a)
        res = self.client.get("/api/reports/task-status/some-task-id/")
        self.assertEqual(res.status_code, 403)

    def test_file_upload_security_validation(self):
        self.client.force_authenticate(user=self.admin_a)

        # Fake .xlsx with non-ZIP magic bytes rejected
        fake_xlsx = SimpleUploadedFile("fake.xlsx", b"<html>not an excel file</html>")
        res = self.client.post("/api/admin/users/import-file/", {"file": fake_xlsx}, format="multipart")
        self.assertEqual(res.status_code, 400)

        # Legacy .xls rejected
        legacy_xls = SimpleUploadedFile("old.xls", b"\xd0\xcf\x11\xe0")
        res = self.client.post("/api/admin/users/import-file/", {"file": legacy_xls}, format="multipart")
        self.assertEqual(res.status_code, 400)

        # Binary null bytes inside CSV rejected
        bin_csv = SimpleUploadedFile("bad.csv", b"email,name\x00\na@b.com,test")
        res = self.client.post("/api/admin/users/import-file/", {"file": bin_csv}, format="multipart")
        self.assertEqual(res.status_code, 400)

        # Oversized CSV (> 5 MB) rejected
        big_csv = SimpleUploadedFile("big.csv", b"a" * (5 * 1024 * 1024 + 10))
        res = self.client.post("/api/admin/users/import-file/", {"file": big_csv}, format="multipart")
        self.assertEqual(res.status_code, 400)

    def test_schema_requires_global_admin(self):
        # Anonymous rejected
        self.assertIn(self.client.get("/api/schema/").status_code, (401, 403))
        # Student rejected
        self.client.force_authenticate(user=self.student_a)
        self.assertEqual(self.client.get("/api/schema/").status_code, 403)
        # Institution-scoped admin rejected
        self.client.force_authenticate(user=self.admin_a)
        self.assertEqual(self.client.get("/api/schema/").status_code, 403)
