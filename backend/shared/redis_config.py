"""
Centralized Redis configuration & URL resolution for Quorum.

Supports zero-cost embedded Redis (127.0.0.1:6379 started inside the single Railway
container) as well as zero-code-change upgrades to external Redis services
(Railway Redis add-on, Upstash TLS rediss://, or Redis Cloud).
"""
from __future__ import annotations

import logging
from urllib.parse import urlsplit, urlunsplit
from decouple import config

logger = logging.getLogger(__name__)

EMBEDDED_REDIS_DEFAULT_URL = "redis://127.0.0.1:6379/0"


def resolve_redis_url(*, allow_embedded: bool = True) -> tuple[str, bool]:
    """
    Resolves the active Redis connection URL and whether it uses embedded Redis.

    Resolution priority:
      1. REDIS_PRIVATE_URL (Railway private network — zero egress)
      2. REDIS_URL (external Upstash / Redis Cloud / Railway public / Docker Compose)
      3. REDISHOST + optional REDISUSER/REDISPASSWORD/REDISPORT
      4. Embedded localhost Redis (redis://127.0.0.1:6379/0) when allow_embedded=True
         and EMBEDDED_REDIS is not explicitly disabled ("0"/"false").

    Returns:
        (redis_url, is_embedded)
    """
    explicit_url = (
        config("REDIS_PRIVATE_URL", default="").strip()
        or config("REDIS_URL", default="").strip()
    )

    if not explicit_url:
        redis_host = config("REDISHOST", default="").strip()
        if redis_host:
            redis_user = config("REDISUSER", default="default").strip()
            redis_password = config("REDISPASSWORD", default="").strip()
            redis_port = config("REDISPORT", default="6379").strip()
            auth_part = f"{redis_user}:{redis_password}@" if redis_password else ""
            explicit_url = f"redis://{auth_part}{redis_host}:{redis_port}/0"

    if explicit_url:
        is_local = any(h in explicit_url for h in ("127.0.0.1", "localhost"))
        return explicit_url, is_local

    embedded_enabled = config("EMBEDDED_REDIS", default=True, cast=bool)
    if allow_embedded and embedded_enabled:
        return EMBEDDED_REDIS_DEFAULT_URL, True

    return "", False


def with_redis_db(url: str, db_index: int) -> str:
    """
    Returns a copy of `url` targeting logical Redis DB `db_index` (0, 1, 2, ...).
    Preserves scheme (redis:// or rediss://), auth credentials, host, port, and query params.
    """
    if not url:
        return ""
    parts = urlsplit(url)
    return urlunsplit((parts.scheme, parts.netloc, f"/{int(db_index)}", parts.query, parts.fragment))


def build_redis_cache_config(
    redis_url: str,
    *,
    db_index: int = 0,
    max_connections: int = 64,
    key_prefix: str = "quorum",
    default_timeout: int = 300,
) -> dict:
    """
    Builds a production-hardened Django 4.2+ built-in RedisCache configuration
    tuned for 200+ concurrent student scan bursts on slow networks.
    """
    cache_url = with_redis_db(redis_url, db_index)
    options = {
        "max_connections": max_connections,
        "socket_connect_timeout": 3,
        "socket_timeout": 3,
        "retry_on_timeout": True,
        "health_check_interval": 30,
    }
    return {
        "BACKEND": "django.core.cache.backends.redis.RedisCache",
        "LOCATION": cache_url,
        "KEY_PREFIX": key_prefix,
        "TIMEOUT": default_timeout,
        "OPTIONS": options,
    }


def build_channel_layer_config(redis_url: str, *, db_index: int = 1) -> dict:
    """
    Builds a memory-bounded channels_redis RedisChannelLayer configuration.

    IMPORTANT (redis-py 8.x compatibility):
      channels_redis.RedisChannelLayer waits on blocking BZPOPMIN with brpop_timeout=5s,
      while redis==8.1.0 changed the default async socket_timeout from None to 5s — causing
      exact 5s TimeoutError races on idle WebSockets. Explicitly setting socket_timeout=15
      (3x brpop_timeout) ensures BZPOPMIN returns cleanly while still catching dead sockets.
    """
    channels_url = with_redis_db(redis_url, db_index)
    return {
        "BACKEND": "channels_redis.core.RedisChannelLayer",
        "CONFIG": {
            "hosts": [
                {
                    "address": channels_url,
                    "socket_timeout": 15,
                    "socket_connect_timeout": 5,
                    "health_check_interval": 30,
                }
            ],
            "capacity": 200,
            "expiry": 60,
            "group_expiry": 7200,
        },
    }


def ping_redis(redis_url: str, timeout: float = 1.0) -> bool:
    """
    Checks live Redis connectivity with a strict short timeout.
    Never raises — returns True if PONG received, False otherwise.
    """
    if not redis_url:
        return False
    try:
        import redis

        client = redis.Redis.from_url(
            redis_url,
            socket_connect_timeout=timeout,
            socket_timeout=timeout,
        )
        try:
            return bool(client.ping())
        finally:
            client.close()
    except Exception as exc:
        logger.debug("Redis ping failed for %s: %s", redis_url.split("@")[-1], exc)
        return False
