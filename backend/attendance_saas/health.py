"""
Lightweight zero-auth healthcheck endpoint for Railway zero-downtime deploys
and production Redis / MySQL diagnostics.
"""
from django.conf import settings
from django.db import connection
from django.http import JsonResponse
from django.views import View

from shared.redis_config import ping_redis


class HealthCheckView(View):
    """
    GET /api/health/
    Exempt from SSL redirect and DRF throttling so Railway internal probes
    and uptime monitors run in <5ms with minimal CPU/RAM overhead.
    """

    def get(self, request):
        db_ok = False
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1")
                cursor.fetchone()
            db_ok = True
        except Exception:
            db_ok = False

        cache_backend = settings.CACHES.get("default", {}).get("BACKEND", "")
        using_redis_cache = "RedisCache" in cache_backend
        redis_url = getattr(settings, "REDIS_URL", "")
        redis_ok = ping_redis(redis_url, timeout=1.0) if using_redis_cache else False

        payload = {
            "status": "ok" if db_ok else "degraded",
            "database": "ok" if db_ok else "error",
            "redis": "ok" if redis_ok else ("unavailable" if using_redis_cache else "fallback"),
            "cache_backend": cache_backend.rsplit(".", 1)[-1],
            "embedded_redis": bool(getattr(settings, "EMBEDDED_REDIS_ACTIVE", False)),
            "celery_worker_enabled": bool(getattr(settings, "CELERY_WORKER_ENABLED", False)),
        }
        status_code = 200 if db_ok else 503
        resp = JsonResponse(payload, status=status_code)
        resp["Cache-Control"] = "no-store"
        return resp
