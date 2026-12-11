from django.urls import path
from .views_sessions import (
    AttendanceSessionCreateView,
    AttendanceSessionQRView,
    AttendanceSessionStopView,
    AttendanceSessionDetailView,
    AttendanceSessionRestoreView,
    AttendanceSessionRosterView,
)
from .views_replication import ReplicateAttendanceView

urlpatterns = [
    path("",                        AttendanceSessionCreateView.as_view(),  name="session_create"),
    path("<int:pk>/",               AttendanceSessionDetailView.as_view(),  name="session_detail"),
    path("<int:pk>/restore/",       AttendanceSessionRestoreView.as_view(), name="session_restore"),
    path("<int:pk>/roster/",        AttendanceSessionRosterView.as_view(),  name="session_roster"),
    path("<int:pk>/qr/",            AttendanceSessionQRView.as_view(),      name="session_qr"),
    path("<int:pk>/stop/",          AttendanceSessionStopView.as_view(),    name="session_stop"),
    path("replicate/",              ReplicateAttendanceView.as_view(),      name="session_replicate"),
]
