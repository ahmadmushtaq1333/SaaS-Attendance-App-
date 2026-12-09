from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from apps.courses.models import Course, Enrollment
from apps.attendance.models import AttendanceSession, AttendanceRecord
from .email_templates import get_tier_for_percentage, TIER_CONFIG
from shared.attendance_utils import calculate_attendance_percentage, calculate_attendance_safety


class CourseReportView(APIView):
    """
    Returns attendance report for a course.
    Accessible by:
      - The teacher assigned to the course
      - Any admin / staff user
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        user = request.user

        # Flat 403 for students - prevents course-existence enumeration via 404 vs 403 distinction
        if user.role == "student":
            return Response(
                {"error": "You do not have permission to view this report"},
                status=status.HTTP_403_FORBIDDEN
            )

        # Immediate role verification to prevent unauthorized resource enumeration
        if user.role not in ["admin", "teacher"] and not user.is_staff:
            return Response(
                {"error": "You do not have permission to view this report"},
                status=status.HTTP_403_FORBIDDEN
            )

        # Admins can see any course; teachers only see their own
        if user.is_staff or user.role == "admin":
            try:
                course = Course.objects.get(id=pk)
            except Course.DoesNotExist:
                return Response(
                    {"error": "Course not found"},
                    status=status.HTTP_404_NOT_FOUND
                )
        elif user.role == "teacher":
            try:
                course = Course.objects.get(
                    id=pk,
                    course_instructors__instructor=user
                )
            except Course.DoesNotExist:
                return Response(
                    {"error": "Course not found or you do not have access to it"},
                    status=status.HTTP_404_NOT_FOUND
                )
        else:
            return Response(
                {"error": "You do not have permission to view this report"},
                status=status.HTTP_403_FORBIDDEN
            )

        # Sessions for this course
        sessions = list(AttendanceSession.objects.filter(
            course=course
        ).order_by("start_time").only("id", "start_time", "course_id", "is_replicated"))
        total_sessions = len(sessions)
        session_list = [
            {
                "id": s.id,
                "session_number": i + 1,
                "start_time": s.start_time,
                "is_replicated": s.is_replicated,
            }
            for i, s in enumerate(sessions)
        ]

        # All enrollments for this course, sorted by student email (reg number order)
        enrollments = list(Enrollment.objects.filter(
            course=course
        ).select_related("student").order_by("student__email"))

        # Fetch all attendance records at once for O(n) performance
        records = AttendanceRecord.objects.filter(
            session__course=course
        ).values_list("enrollment_id", "session_id")

        attendance_set = set(records)

        students_report = []
        defaulters_list = []

        for enrollment in enrollments:
            student = enrollment.student

            student_sessions = {}
            attended_count = 0
            for session in sessions:
                is_present = (enrollment.id, session.id) in attendance_set
                student_sessions[str(session.id)] = is_present   # str key for JSON safety
                if is_present:
                    attended_count += 1

            attendance_percentage = calculate_attendance_percentage(attended_count, total_sessions)

            student_data = {
                "id": student.id,
                "email": student.email,
                "full_name": student.full_name,
                "attended_count": attended_count,
                "attendance_percentage": attendance_percentage,
                "sessions": student_sessions,
            }

            student_data["tier"] = get_tier_for_percentage(attendance_percentage)
            students_report.append(student_data)

            if student_data["tier"]:
                defaulters_list.append(student_data)

        return Response({
            "course_name": course.name,
            "total_sessions": total_sessions,
            "session_list": session_list,
            "students": students_report,
            "defaulters_list": defaulters_list,
        })


class BulkNotifyTierView(APIView):
    """
    Sends a generic bulk email to all students in a specific attendance tier for a course.
    POST /api/reports/notify-tier/
    Payload: { "course_id": 1, "tier": "CRITICAL" }
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = request.user
        course_id = request.data.get("course_id")
        tier = request.data.get("tier")

        if not course_id or not tier:
            return Response({"error": "course_id and tier are required."}, status=status.HTTP_400_BAD_REQUEST)

        if tier not in TIER_CONFIG:
            return Response({"error": f"Invalid tier: {tier}"}, status=status.HTTP_400_BAD_REQUEST)

        # 1. Authorise
        if user.role not in ["admin", "teacher"] and not user.is_staff:
            return Response({"error": "Permission denied"}, status=status.HTTP_403_FORBIDDEN)

        try:
            if user.role == "teacher":
                course = Course.objects.get(id=course_id, course_instructors__instructor=user)
            else:
                course = Course.objects.get(id=course_id)
        except Course.DoesNotExist:
            return Response({"error": "Course not found or access denied"}, status=status.HTTP_404_NOT_FOUND)

        from apps.reports.services import get_students_in_tier, send_tier_notification
        
        sessions = AttendanceSession.objects.filter(course=course)
        total_sessions = sessions.count()

        if total_sessions == 0:
            return Response({"error": "No sessions recorded for this course yet."}, status=status.HTTP_400_BAD_REQUEST)

        target_student_emails = get_students_in_tier(course, tier)

        if not target_student_emails:
            return Response({"message": f"No students found in the {tier} tier."}, status=status.HTTP_200_OK)

        # Feature 8.2: Async Task Queue (Celery + Redis)
        # Offloads email dispatch from the HTTP cycle with automatic sync fallback
        task_id = None
        try:
            from .tasks import send_tier_notification_async
            task = send_tier_notification_async.delay(course.id, tier, target_student_emails)
            task_id = str(task.id)
        except Exception:
            try:
                send_tier_notification(course, tier, target_student_emails)
                task_id = "sync_fallback"
            except Exception as e:
                return Response({"error": f"Failed to send email: {str(e)}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        return Response({
            "message": f"Successfully notified {len(target_student_emails)} students in the {tier} tier.",
            "task_id": task_id,
            "notified": target_student_emails,  # lets the frontend mark per-row "✓ sent"
        })


class NotifyStudentView(APIView):
    """
    Re-sends an attendance warning email to a single student on demand.
    POST /api/reports/notify-student/
    Payload: { "course_id": 1, "student_id": 42 }
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        from django.contrib.auth import get_user_model
        User = get_user_model()

        user = request.user
        course_id = request.data.get("course_id")
        student_id = request.data.get("student_id")

        if not course_id or not student_id:
            return Response({"error": "course_id and student_id are required."}, status=status.HTTP_400_BAD_REQUEST)

        if user.role not in ["admin", "teacher"] and not user.is_staff:
            return Response({"error": "Permission denied."}, status=status.HTTP_403_FORBIDDEN)

        # Authorise course access
        try:
            if user.role == "teacher":
                course = Course.objects.get(id=course_id, course_instructors__instructor=user)
            else:
                course = Course.objects.get(id=course_id)
        except Course.DoesNotExist:
            return Response({"error": "Course not found or access denied."}, status=status.HTTP_404_NOT_FOUND)

        # Resolve student
        try:
            student = User.objects.get(id=student_id, role="student")
        except User.DoesNotExist:
            return Response({"error": "Student not found."}, status=status.HTTP_404_NOT_FOUND)

        # Feature 8.2: Async Task Queue (Celery + Redis)
        task_id = None
        try:
            from .tasks import notify_student_attendance_async
            task = notify_student_attendance_async.delay(course.id, student.id)
            task_id = str(task.id)
        except Exception:
            from apps.reports.services import notify_student_attendance
            try:
                tier = notify_student_attendance(course, student)
                task_id = "sync_fallback"
            except Exception as e:
                return Response({"error": f"Failed to send email: {str(e)}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        return Response({
            "message": f"Notice queued for {student.email}.",
            "task_id": task_id,
        })


class AsyncTaskStatusView(APIView):
    """
    Checks the status and result of an asynchronous background Celery task.
    GET /api/reports/task-status/<task_id>/
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, task_id):
        if not task_id:
            return Response({"error": "task_id is required"}, status=status.HTTP_400_BAD_REQUEST)

        if task_id == "sync_fallback":
            return Response({
                "task_id": task_id,
                "status": "SUCCESS",
                "ready": True,
                "result": {"success": True, "executed": "synchronously"},
            })

        try:
            from celery.result import AsyncResult
            async_result = AsyncResult(task_id)
            try:
                task_status = async_result.status
                is_ready = async_result.ready()
            except Exception:
                task_status = "UNKNOWN"
                is_ready = True

            response_data = {
                "task_id": task_id,
                "status": task_status,
                "ready": is_ready,
            }

            try:
                if async_result.successful():
                    response_data["result"] = async_result.result
                elif async_result.failed():
                    response_data["error"] = str(async_result.result)
            except Exception:
                pass

            return Response(response_data)
        except Exception as exc:
            # Resilient fallback if Redis backend is temporarily offline
            return Response({
                "task_id": task_id,
                "status": "PENDING",
                "ready": False,
                "detail": "Task status querying fallback (broker offline or task pending)",
            })



class StudentAttendanceReportView(APIView):
    """
    Student self-attendance report.
    GET /api/reports/student/           -> summary for all enrolled courses
    GET /api/reports/student/course/<pk>/ -> session-by-session detail for one course
    """
    permission_classes = [IsAuthenticated]

    def _require_student(self, request):
        if request.user.role != "student":
            return Response(
                {"error": "This endpoint is for students only."},
                status=status.HTTP_403_FORBIDDEN
            )
        return None

    def get(self, request):
        err = self._require_student(request)
        if err:
            return err

        student = request.user
        enrollments = Enrollment.objects.filter(student=student).select_related("course", "course__institution")

        summary = []
        for enrollment in enrollments:
            course = enrollment.course
            sessions = AttendanceSession.objects.filter(course=course).order_by("start_time")
            total_sessions = sessions.count()

            attended_count = AttendanceRecord.objects.filter(
                enrollment=enrollment
            ).count()

            safety = calculate_attendance_safety(attended_count, total_sessions)

            summary.append({
                "course_id": course.id,
                "course_name": course.name,
                "institution_name": course.institution.name if course.institution else None,
                "total_sessions": total_sessions,
                "attended_count": attended_count,
                "attendance_percentage": safety["attendance_percentage"],
                "is_at_risk": safety["attendance_percentage"] < 75.0 and total_sessions > 0,
                "safe_to_miss": safety["safe_to_miss"],
                "needed_to_recover": safety["needed_to_recover"],
                "safety_status": safety["status"],
                "safety_message": safety["message"],
            })

        return Response({"courses": summary})


class StudentCourseDetailView(APIView):
    """
    Session-by-session attendance detail for a student's specific course.
    GET /api/reports/student/course/<pk>/
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        student = request.user
        if student.role != "student":
            return Response(
                {"error": "This endpoint is for students only."},
                status=status.HTTP_403_FORBIDDEN
            )

        try:
            enrollment = Enrollment.objects.select_related("course", "course__institution").get(
                student=student, course_id=pk
            )
        except Enrollment.DoesNotExist:
            return Response(
                {"error": "You are not enrolled in this course."},
                status=status.HTTP_404_NOT_FOUND
            )

        course = enrollment.course
        sessions = AttendanceSession.objects.filter(course=course).order_by("start_time")

        # Fetch this student's records in one query
        attended_session_ids = set(
            AttendanceRecord.objects.filter(enrollment=enrollment).values_list("session_id", flat=True)
        )

        session_log = []
        for i, s in enumerate(sessions):
            session_log.append({
                "session_id": s.id,
                "session_number": i + 1,
                "date": s.start_time.strftime("%Y-%m-%d"),
                "time": s.start_time.strftime("%H:%M"),
                "present": s.id in attended_session_ids,
            })

        total_sessions = sessions.count()
        attended_count = len(attended_session_ids)
        safety = calculate_attendance_safety(attended_count, total_sessions)

        return Response({
            "course_id": course.id,
            "course_name": course.name,
            "institution_name": course.institution.name if course.institution else None,
            "total_sessions": total_sessions,
            "attended_count": attended_count,
            "attendance_percentage": safety["attendance_percentage"],
            "is_at_risk": safety["attendance_percentage"] < 75.0 and total_sessions > 0,
            "safe_to_miss": safety["safe_to_miss"],
            "needed_to_recover": safety["needed_to_recover"],
            "safety_status": safety["status"],
            "safety_message": safety["message"],
            "session_log": session_log,
        })
