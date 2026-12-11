from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views_admin_stats import AdminStatsView, AdminAuditLogViewSet

router = DefaultRouter()
router.register("audit-logs", AdminAuditLogViewSet, basename="admin-audit-logs")

urlpatterns = [
    path("stats/", AdminStatsView.as_view(), name="admin-stats"),
    path("", include(router.urls)),
    path("", include("apps.accounts.urls_admin_users")),
    path("", include("apps.institutions.urls_admin")),
    path("", include("apps.courses.urls_admin")),
    path("", include("apps.attendance.urls_admin")),
]

