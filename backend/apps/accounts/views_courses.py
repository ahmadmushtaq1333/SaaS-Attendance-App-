from django.db.models import Count, Q
from django.utils import timezone
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from apps.courses.models import Course, CourseInstructor, CourseLink, Enrollment
from apps.attendance.models import AttendanceSession


class UserCoursesView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        is_teacher = user.role == "teacher"
        if is_teacher:
            assigned_ids = list(
                CourseInstructor.objects.filter(instructor=user).values_list("course_id", flat=True)
            )
            courses_qs = Course.objects.filter(id__in=assigned_ids)
        elif user.role == "student":
            enrolled_ids = list(
                Enrollment.objects.filter(student=user, is_active=True).values_list("course_id", flat=True)
            )
            courses_qs = Course.objects.filter(id__in=enrolled_ids)
        elif user.is_staff or user.role == "admin":
            if getattr(user, "is_superuser", False):
                courses_qs = Course.objects.all()
            elif getattr(user, "institution", None):
                courses_qs = Course.objects.filter(institution=user.institution)
            else:
                courses_qs = Course.objects.none()
        else:
            courses_qs = Course.objects.none()

        courses = list(
            courses_qs.select_related(
                "institution",
                "department",
                "section",
                "section__semester",
            )
        )

        if not courses:
            return Response([])

        course_ids = [c.id for c in courses]
        course_id_set = set(course_ids)

        # Enrolled student counts in 1 flat aggregate query (avoids 5-table GROUP BY + DISTINCT)
        enrolled_count_map = dict(
            Enrollment.objects.filter(course_id__in=course_ids, is_active=True)
            .values("course_id")
            .annotate(cnt=Count("student_id", distinct=True))
            .values_list("course_id", "cnt")
        )

        # Session counts (excluding soft-deleted via default manager)
        session_count_map = dict(
            AttendanceSession.objects.filter(course_id__in=course_ids)
            .values("course_id")
            .annotate(cnt=Count("id"))
            .values_list("course_id", "cnt")
        )

        # Active live sessions per course
        now = timezone.now()
        active_session_map = {}
        for sess_id, c_id in AttendanceSession.objects.filter(
            course_id__in=course_ids,
            is_replicated=False,
            expiry_time__gt=now,
        ).order_by("-start_time").values_list("id", "course_id"):
            active_session_map.setdefault(c_id, sess_id)

        # Build linked course map (for teachers, only include linked targets the teacher is authorized to teach)
        all_links = CourseLink.objects.filter(
            Q(source_course_id__in=course_ids) | Q(target_course_id__in=course_ids)
        ).select_related("source_course", "target_course")

        linked_map: dict[int, list] = {}
        seen_pairs: set[tuple[int, int]] = set()
        for link in all_links:
            src_id = link.source_course_id
            tgt_id = link.target_course_id
            if src_id == tgt_id:
                continue
            if is_teacher and (src_id not in course_id_set or tgt_id not in course_id_set):
                continue
            if (src_id, tgt_id) not in seen_pairs:
                seen_pairs.add((src_id, tgt_id))
                linked_map.setdefault(src_id, []).append(
                    {"id": link.target_course.id, "name": link.target_course.name}
                )
            if (tgt_id, src_id) not in seen_pairs:
                seen_pairs.add((tgt_id, src_id))
                linked_map.setdefault(tgt_id, []).append(
                    {"id": link.source_course.id, "name": link.source_course.name}
                )

        data = []
        for c in courses:
            section_name = c.section.name if c.section else None
            semester_name = c.section.semester.number if c.section and c.section.semester else None
            data.append({
                "id": c.id,
                "name": c.name,
                "institution": c.institution.name,
                "department": c.department.name if c.department else None,
                "section_name": section_name,
                "semester_name": semester_name,
                "enrolled_count": enrolled_count_map.get(c.id, 0),
                "total_sessions": session_count_map.get(c.id, 0),
                "active_session_id": active_session_map.get(c.id),
                "linked_courses": linked_map.get(c.id, []),
            })
        return Response(data)
