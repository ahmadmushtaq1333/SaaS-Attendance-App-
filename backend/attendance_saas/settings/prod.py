from .base import *
from decouple import config
import sentry_sdk
from sentry_sdk.integrations.django import DjangoIntegration
DEBUG = False
ENABLE_API_DOCS = config("ENABLE_API_DOCS", default=False, cast=bool)
ENABLE_DJANGO_ADMIN = config("ENABLE_DJANGO_ADMIN", default=False, cast=bool)
DJANGO_ADMIN_URL = config("DJANGO_ADMIN_URL", default="admin/").strip("/") + "/"

# ── HTTPS / Proxy hardening ───────────────────────────────────────────────────
# Railway terminates TLS at its proxy; this tells Django the request is HTTPS.
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_SSL_REDIRECT = True
# Exempt internal Railway healthcheck endpoint from HTTPS redirect
SECURE_REDIRECT_EXEMPT = [r"^api/health/$"]

# HSTS — instruct browsers to always use HTTPS for 1 year.
SECURE_HSTS_SECONDS = 31536000
SECURE_HSTS_INCLUDE_SUBDOMAINS = True
SECURE_HSTS_PRELOAD = True

# Cookie hardening — required for CookieJWTAuthentication over HTTPS.
SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"

# ── Logging ───────────────────────────────────────────────────────────────────
# Replaces relying solely on Sentry; surfaces slow queries, auth warnings, etc.
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "verbose": {
            "format": "[{levelname}] {asctime} {name}: {message}",
            "style": "{",
        },
    },
    "handlers": {
        "console": {
            "class": "logging.StreamHandler",
            "formatter": "verbose",
        },
    },
    "root": {
        "handlers": ["console"],
        "level": "WARNING",
    },
    "loggers": {
        "django": {
            "handlers": ["console"],
            "level": "INFO",
            "propagate": False,
        },
        # Surface WebAuthn events in Railway logs (INFO=challenge issued, ERROR=failure)
        "apps.accounts.views_webauthn": {
            "handlers": ["console"],
            "level": "INFO",
            "propagate": False,
        },
        "apps.accounts.services.webauthn_service": {
            "handlers": ["console"],
            "level": "INFO",
            "propagate": False,
        },
    },
}

# ── Unified Redis (Embedded $0 Container Redis OR External REDIS_URL) ─────────
from shared.redis_config import (
    build_channel_layer_config,
    build_redis_cache_config,
    resolve_redis_url,
    with_redis_db,
)

REDIS_URL, EMBEDDED_REDIS_ACTIVE = resolve_redis_url(allow_embedded=True)
REDIS_AVAILABLE = bool(REDIS_URL)

if REDIS_AVAILABLE:
    # DB 0: Django Cache (WebAuthn challenges, atomic rate limits, QR hot-path, reports)
    CACHES = {
        "default": build_redis_cache_config(
            REDIS_URL,
            db_index=0,
            max_connections=config("REDIS_MAX_CONNECTIONS", default=64, cast=int),
            key_prefix="quorum",
            default_timeout=300,
        )
    }
    # DB 1: Django Channels WebSocket pub/sub (memory-bounded)
    CHANNEL_LAYERS = {
        "default": build_channel_layer_config(REDIS_URL, db_index=1)
    }
    # DB 2: Celery broker & result backend (only async when CELERY_WORKER_ENABLED=True)
    CELERY_WORKER_ENABLED = config("CELERY_WORKER_ENABLED", default=False, cast=bool)
    if CELERY_WORKER_ENABLED:
        celery_redis_url = with_redis_db(REDIS_URL, 2)
        CELERY_BROKER_URL = config("CELERY_BROKER_URL", default=celery_redis_url)
        CELERY_RESULT_BACKEND = config("CELERY_RESULT_BACKEND", default=celery_redis_url)
        CELERY_TASK_ALWAYS_EAGER = config("CELERY_TASK_ALWAYS_EAGER", default=False, cast=bool)
    else:
        # Save ~60-90 MB RAM on single-container Railway: emails dispatch via
        # shared.background_tasks (bounded ThreadPoolExecutor) while direct Celery
        # calls remain safe in eager mode (never trapped unconsumed in Redis).
        CELERY_BROKER_URL = "memory://"
        CELERY_RESULT_BACKEND = "cache+memory://"
        CELERY_TASK_ALWAYS_EAGER = True
else:
    # Fallback when EMBEDDED_REDIS=0 and no external REDIS_URL is configured
    CHANNEL_LAYERS = {
        "default": {
            "BACKEND": "channels.layers.InMemoryChannelLayer"
        }
    }
    CELERY_WORKER_ENABLED = False
    CELERY_BROKER_URL = "memory://"
    CELERY_RESULT_BACKEND = "cache+memory://"
    CELERY_TASK_ALWAYS_EAGER = True
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.db.DatabaseCache",
            "LOCATION": "django_cache",
        }
    }

# Railway provides the app's public URL automatically
# RAILWAY_PUBLIC_DOMAIN is set by Railway for each service
RAILWAY_DOMAIN = config("RAILWAY_PUBLIC_DOMAIN", default="")
VERCEL_DOMAIN = config("VERCEL_DOMAIN", default="")

ALLOWED_HOSTS = [
    h.strip()
    for h in config("ALLOWED_HOSTS", default="localhost,127.0.0.1").split(",")
    if h.strip()
]

# Allow Railway's internal healthcheck probe host (used for healthcheckPath = "/api/health/")
if "healthcheck.railway.app" not in ALLOWED_HOSTS:
    ALLOWED_HOSTS.append("healthcheck.railway.app")

# Append Railway domain automatically if set
if RAILWAY_DOMAIN and RAILWAY_DOMAIN not in ALLOWED_HOSTS:
    ALLOWED_HOSTS.append(RAILWAY_DOMAIN)

# ── MySQL Database (Railway MySQL plugin env vars) ─────────────────────────────
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.mysql",
        "NAME": config("MYSQLDATABASE", default=config("DB_NAME", default="attendance_db")),
        "USER": config("MYSQLUSER", default=config("DB_USER", default="root")),
        "PASSWORD": config("MYSQLPASSWORD", default=config("DB_PASSWORD", default="rootpassword")),
        "HOST": config("MYSQLHOST", default=config("DB_HOST", default="db")),
        "PORT": config("MYSQLPORT", default=config("DB_PORT", default="3306")),
        "CONN_MAX_AGE": config("CONN_MAX_AGE", default=60, cast=int),
        "CONN_HEALTH_CHECKS": True,
        "OPTIONS": {
            "charset": "utf8mb4",
            "connect_timeout": 10,
        },
    }
}

# ── WhiteNoise for static file serving ─────────────────────────────────────────
# Insert WhiteNoise middleware right after SecurityMiddleware
MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",   # <── serves /static/ files
    "django.middleware.gzip.GZipMiddleware",         # <── compresses API responses
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

STORAGES = {
    "default": {
        "BACKEND": "django.core.files.storage.FileSystemStorage",
    },
    "staticfiles": {
        "BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage",
    },
}

# ── CORS: allow Vercel frontend ────────────────────────────────────────────────
CORS_ALLOWED_ORIGINS = config(
    "CORS_ALLOWED_ORIGINS",
    default="http://localhost,http://localhost:80,http://localhost:5173",
    cast=lambda v: [s.strip() for s in v.split(",")],
)

# Append Vercel domain automatically if set
if VERCEL_DOMAIN:
    vercel_https = f"https://{VERCEL_DOMAIN}"
    if vercel_https not in CORS_ALLOWED_ORIGINS:
        CORS_ALLOWED_ORIGINS.append(vercel_https)

# ── CSRF trusted origins ───────────────────────────────────────────────────────
# Required for cross-origin cookie auth (Vercel frontend → Railway backend).
# Django 4.0+ requires this for any cross-origin POST that sends a CSRF cookie.
CSRF_TRUSTED_ORIGINS = config(
    "CSRF_TRUSTED_ORIGINS",
    default="",
    cast=lambda v: [s.strip() for s in v.split(",") if s.strip()],
)
if VERCEL_DOMAIN:
    vercel_https = f"https://{VERCEL_DOMAIN}"
    if vercel_https not in CSRF_TRUSTED_ORIGINS:
        CSRF_TRUSTED_ORIGINS.append(vercel_https)
if RAILWAY_DOMAIN:
    railway_https = f"https://{RAILWAY_DOMAIN}"
    if railway_https not in CSRF_TRUSTED_ORIGINS:
        CSRF_TRUSTED_ORIGINS.append(railway_https)

# ── Email: Brevo HTTP API via django-anymail ──────────────────────────────────
# Uses HTTPS port 443 — immune to Railway's raw SMTP port blocks.
# Allows sending to arbitrary recipients on free tier.
EMAIL_BACKEND = "anymail.backends.brevo.EmailBackend"
ANYMAIL = {
    "BREVO_API_KEY": config("BREVO_API_KEY", default=""),
}
DEFAULT_FROM_EMAIL = config("DEFAULT_FROM_EMAIL", default="Quorum <muhammadahmadmushtaq11@gmail.com>")

#Sentry configuration for error tracking and performance monitoring
sentry_sdk.init(
    dsn=config("SENTRY_DSN", default=""),
    integrations=[DjangoIntegration()],
    traces_sample_rate=0.1,  # 10% of requests tracked for performance monitoring
    send_default_pii=False,  # Don't send personal user data automatically
    environment="production",
)