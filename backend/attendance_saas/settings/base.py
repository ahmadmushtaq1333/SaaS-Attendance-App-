"""
Django base settings for attendance_saas project.
"""
from pathlib import Path
from datetime import timedelta
from decouple import config
import sys

BASE_DIR = Path(__file__).resolve().parent.parent.parent

# Detect if we're running tests
TESTING = len(sys.argv) > 1 and sys.argv[1] == 'test'

SECRET_KEY = config("SECRET_KEY", default="change-me-in-production")

INSTALLED_APPS = [
    # Channels for WebSockets
    "channels",
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    # Third-party
    "rest_framework",
    "rest_framework_simplejwt",
    "rest_framework_simplejwt.token_blacklist",
    "corsheaders",
    "django_filters",
    "drf_spectacular",
    "anymail",
    # Local apps
    "apps.accounts",
    "apps.institutions",
    "apps.courses",
    "apps.attendance",
    "apps.reports",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "attendance_saas.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "attendance_saas.wsgi.application"
ASGI_APPLICATION = "attendance_saas.asgi.application"

# ── Default Cache (overridden by Redis in prod.py, optional local Redis in dev.py) ──
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "quorum-default-locmem",
    }
}

# ── Channels / WebSocket Settings ──────────────────────────────────────────────
CHANNEL_LAYERS = {
    "default": {
        "BACKEND": "channels.layers.InMemoryChannelLayer"
    }
}

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = "Asia/Karachi"
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
MEDIA_URL = "/media/"
MEDIA_ROOT = BASE_DIR / "media"

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

AUTH_USER_MODEL = "accounts.CustomUser"

# ── Django REST Framework ──────────────────────────────────────────────────────
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": (
        "apps.accounts.authentication.CookieJWTAuthentication",
    ),
    "DEFAULT_PERMISSION_CLASSES": (
        "rest_framework.permissions.IsAuthenticated",
    ),
    "DEFAULT_RENDERER_CLASSES": (
        "rest_framework.renderers.JSONRenderer",
    ),
    "DEFAULT_FILTER_BACKENDS": (
        "django_filters.rest_framework.DjangoFilterBackend",
    ),
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 50,
    # Campus-Wi-Fi-safe global anti-abuse throttles (disabled during automated tests).
    # 1000/min anon lets 200-300+ students on a shared campus NAT IP log in together
    # while blocking automated scraper/DDoS traffic that would inflate Railway bills.
    "DEFAULT_THROTTLE_CLASSES": () if TESTING else (
        "rest_framework.throttling.AnonRateThrottle",
        "rest_framework.throttling.UserRateThrottle",
    ),
    "DEFAULT_THROTTLE_RATES": {
        "anon": config("DRF_THROTTLE_ANON", default="1000/min"),
        "user": config("DRF_THROTTLE_USER", default="300/min"),
    },
}

SPECTACULAR_SETTINGS = {
    "TITLE": "Attendance SaaS API",
    "DESCRIPTION": "API schema for the Attendance application",
    "VERSION": "1.0.0",
    "SERVE_INCLUDE_SCHEMA": False,
    "SERVE_PERMISSIONS": ["apps.accounts.permissions.IsGlobalAdmin"],
}

# ── Security Surface Toggles ──────────────────────────────────────────────────
# Disabled by default in production; enabled in dev.py.
ENABLE_API_DOCS = config("ENABLE_API_DOCS", default=False, cast=bool)
ENABLE_DJANGO_ADMIN = config("ENABLE_DJANGO_ADMIN", default=False, cast=bool)
DJANGO_ADMIN_URL = config("DJANGO_ADMIN_URL", default="admin/").strip("/") + "/"

# ── JWT Settings ───────────────────────────────────────────────────────────────
SIMPLE_JWT = {
    # Access token short-lived; refreshed silently via HTTPOnly cookie
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=15),
    # Refresh token lasts 30 days (persistent login)
    "REFRESH_TOKEN_LIFETIME": timedelta(days=30),
    # Rotate refresh tokens AND blacklist old ones (Flaw #6 fix)
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "AUTH_HEADER_TYPES": ("Bearer",),
    "USER_ID_FIELD": "id",
    "USER_ID_CLAIM": "user_id",
}

# ── CORS ───────────────────────────────────────────────────────────────────────
CORS_ALLOW_ALL_ORIGINS = False
CORS_ALLOWED_ORIGINS = config(
    "CORS_ALLOWED_ORIGINS",
    default="http://localhost,http://localhost:80,http://localhost:5173,http://localhost:3000,http://127.0.0.1,http://127.0.0.1:8000",
    cast=lambda v: [s.strip() for s in v.split(",")],
)
CORS_ALLOW_CREDENTIALS = True
CORS_ALLOW_HEADERS = [
    "accept",
    "accept-encoding",
    "authorization",
    "content-type",
    "dnt",
    "origin",
    "user-agent",
    "x-csrftoken",
    "x-requested-with",
]

# ── Email Settings ─────────────────────────────────────────────────────────────
# Dev fallback: print emails to console. Overridden in prod.py via Resend HTTP API.
EMAIL_BACKEND = "django.core.mail.backends.console.EmailBackend"
DEFAULT_FROM_EMAIL = config("DEFAULT_FROM_EMAIL", default="Quorum <muhammadahmadmushtaq11@gmail.com>")

# ── Public Web Origin (for Native Camera QR Universal Links) ──────────────────
# Optional override (e.g. https://quorum.example.com). When blank, qr_service
# falls back to EXPECTED_ORIGIN (ignoring placeholder) or https://{VERCEL_DOMAIN}.
PUBLIC_WEB_URL = config("PUBLIC_WEB_URL", default="")

# ── Celery & Redis Settings ────────────────────────────────────────────────────
REDIS_URL = config("REDIS_URL", default="redis://127.0.0.1:6379/0")
# Keep CELERY_WORKER_ENABLED=False by default on single-container Railway to save
# ~60-90 MB continuous RAM; emails dispatch via lightweight ThreadPoolExecutor instead.
# Flip CELERY_WORKER_ENABLED=True whenever you deploy a dedicated Celery worker.
CELERY_WORKER_ENABLED = config("CELERY_WORKER_ENABLED", default=False, cast=bool)
CELERY_BROKER_URL = config("CELERY_BROKER_URL", default=REDIS_URL)
CELERY_RESULT_BACKEND = config("CELERY_RESULT_BACKEND", default=REDIS_URL)
CELERY_ACCEPT_CONTENT = ["json"]
CELERY_TASK_SERIALIZER = "json"
CELERY_RESULT_SERIALIZER = "json"
CELERY_TIMEZONE = TIME_ZONE
CELERY_TASK_TRACK_STARTED = True
CELERY_TASK_TIME_LIMIT = 30 * 60  # 30 minutes
CELERY_RESULT_EXPIRES = 3600  # 1 hour — prevents Redis RAM bloat
CELERY_BROKER_POOL_LIMIT = 2
CELERY_BROKER_CONNECTION_RETRY_ON_STARTUP = True
# When True, Celery tasks execute eagerly in-process (synchronously),
# providing a 100% reliable fallback in development environments where Redis isn't running.
CELERY_TASK_ALWAYS_EAGER = config("CELERY_TASK_ALWAYS_EAGER", default=not CELERY_WORKER_ENABLED, cast=bool)
CELERY_TASK_EAGER_PROPAGATES = True

# Optional Celery Beat schedule for weekly teacher at-risk attendance digests
from celery.schedules import crontab
CELERY_BEAT_SCHEDULE = {
    "weekly-teacher-attendance-digest": {
        "task": "apps.reports.tasks.send_weekly_teacher_digests",
        "schedule": crontab(hour=8, minute=0, day_of_week="mon"),
    },
}


