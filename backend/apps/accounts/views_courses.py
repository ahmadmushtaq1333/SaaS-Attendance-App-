from django.db.models import Count, Q
from django.utils import timezone
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from apps.courses.models import Course, CourseLink
from apps.attendance.models import AttendanceSession


class UserCoursesView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if user.role == "teacher":
            courses = Course.objects.filter(course_instructors__instructor=user)
        elif user.role == "student":
            courses = Course.objects.filter(enrollments__student=user)
        elif user.is_staff or user.role == "admin":
            if getattr(user, "is_superuser", False):
                courses = Course.objects.all()
            elif getattr(user, "institution", None):
                courses = Course.objects.filter(institution=user.institution)
            else:
                courses = Course.objects.none()
        else:
            courses = Course.objects.none()

        courses = list(
            courses.select_related(
                "institution",
                "department",
                "section",
                "section__semester",
            ).annotate(
                enrolled_count=Count("enrollments", distinct=True),
            ).distinct()
        )

        course_ids = [c.id for c in courses]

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

        # Build linked course map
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
                "enrolled_count": c.enrolled_count,
                "total_sessions": session_count_map.get(c.id, 0),
                "active_session_id": active_session_map.get(c.id),
                "linked_courses": linked_map.get(c.id, []),
            })
        return Response(data)
