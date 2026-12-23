from django.conf import settings
from django.contrib import admin
from django.urls import include, path

from apps.accounts.permissions import IsGlobalAdmin
from .health import HealthCheckView

urlpatterns = [
    path("api/health/", HealthCheckView.as_view(), name="health-check"),
    path("api/auth/", include("apps.accounts.urls")),
    path("api/sessions/", include("apps.attendance.urls_sessions")),
    path("api/attendance/", include("apps.attendance.urls_marking")),
    path("api/reports/", include("apps.reports.urls")),
    path("api/admin/", include("apps.accounts.urls_admin")),
]

# Gate Django Admin behind explicit configuration (off by default in production)
if getattr(settings, "ENABLE_DJANGO_ADMIN", False):
    admin_url = getattr(settings, "DJANGO_ADMIN_URL", "admin/").lstrip("/")
    urlpatterns.append(path(admin_url, admin.site.urls))

# Gate OpenAPI schema & Swagger UI (off by default in production; Global Admin only when enabled)
if getattr(settings, "ENABLE_API_DOCS", False):
    from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView

    urlpatterns += [
        path(
            "api/schema/",
            SpectacularAPIView.as_view(permission_classes=[IsGlobalAdmin]),
            name="schema",
        ),
        path(
            "api/schema/swagger-ui/",
            SpectacularSwaggerView.as_view(url_name="schema", permission_classes=[IsGlobalAdmin]),
            name="swagger-ui",
        ),
    ]
