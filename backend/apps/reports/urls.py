from django.urls import path
from .views import (
    AdminBatchReportView,
    CourseReportView,
    TeacherOverviewView,
    StudentCourseProfileView,
    StudentAttendanceReportView,
    StudentCourseDetailView,
    BulkNotifyTierView,
    NotifyStudentView,
    AsyncTaskStatusView,
    TeacherDigestPreferenceView,
    TeacherDigestSendView,
)

urlpatterns = [
    path("admin/batch/", AdminBatchReportView.as_view(), name="admin_batch_report"),
    path("course/<int:pk>/", CourseReportView.as_view(), name="course_report"),
    path("course/<int:pk>/student/<int:student_id>/", StudentCourseProfileView.as_view(), name="student_course_profile"),
    path("teacher/overview/", TeacherOverviewView.as_view(), name="teacher_overview"),
    path("teacher/digest-preferences/", TeacherDigestPreferenceView.as_view(), name="teacher_digest_preferences"),
    path("teacher/digest-send/", TeacherDigestSendView.as_view(), name="teacher_digest_send"),
    path("notify-tier/", BulkNotifyTierView.as_view(), name="bulk_notify_tier"),
    path("notify-student/", NotifyStudentView.as_view(), name="notify_student"),
    path("task-status/<str:task_id>/", AsyncTaskStatusView.as_view(), name="async_task_status"),
    path("student/", StudentAttendanceReportView.as_view(), name="student_attendance_summary"),
    path("student/course/<int:pk>/", StudentCourseDetailView.as_view(), name="student_course_detail"),
]
