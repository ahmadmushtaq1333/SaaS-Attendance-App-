from .base import *
from decouple import config

DEBUG = True
ENABLE_API_DOCS = True
ENABLE_DJANGO_ADMIN = True

ALLOWED_HOSTS = ["*"]
CORS_ALLOW_ALL_ORIGINS = True

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": BASE_DIR / "db.sqlite3",
    }
}

# Opt-in local Redis for development / live benchmarking (keeps CI zero-dependency by default)
USE_LOCAL_REDIS = config("USE_LOCAL_REDIS", default=False, cast=bool)
if USE_LOCAL_REDIS and not TESTING:
    from shared.redis_config import (
        build_channel_layer_config,
        build_redis_cache_config,
        resolve_redis_url,
    )

    _dev_redis_url, _ = resolve_redis_url(allow_embedded=True)
    if _dev_redis_url:
        CACHES = {
            "default": build_redis_cache_config(
                _dev_redis_url,
                db_index=0,
                max_connections=32,
                key_prefix="quorum_dev",
                default_timeout=300,
            )
        }
        CHANNEL_LAYERS = {
            "default": build_channel_layer_config(_dev_redis_url, db_index=1)
        }
