"""
Atomic, campus-Wi-Fi-safe fixed-window rate limiter backed by Django Cache (Redis in prod).

Improvements over the naive get+set limiter:
  1. Uses fixed time buckets + atomic cache.add() / cache.incr() so concurrent requests
     cannot race and retries never reset the lockout window.
  2. Supports key='ip+email' so brute-forcing a single student account is strictly capped
     while 200+ students sharing one university campus NAT Wi-Fi IP can log in smoothly.
  3. Fails open (logs a warning) if Redis is transiently unreachable, preventing lockouts.
  4. Attaches standard Retry-After headers to HTTP 429 responses.
"""
import hashlib
import logging
import time
from functools import wraps

from django.conf import settings
from django.core.cache import cache
from django.http import JsonResponse

logger = logging.getLogger(__name__)


def _extract_client_ip(request) -> str:
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.META.get("REMOTE_ADDR", "unknown")


def _extract_identity_suffix(request, key_mode: str) -> str:
    ip = _extract_client_ip(request)
    if key_mode == "ip+email":
        raw_email = ""
        try:
            data = getattr(request, "data", None)
            if isinstance(data, dict):
                raw_email = str(data.get("email") or data.get("username") or "").strip().lower()
        except Exception:
            raw_email = ""
        if raw_email:
            email_hash = hashlib.sha256(raw_email.encode("utf-8")).hexdigest()[:16]
            return f"{ip}:{email_hash}"
    return ip


def simple_ratelimit(rate="5/m", key="ip"):
    """
    Fixed-window atomic rate limiter using Django cache.
    rate format: 'N/m' (per minute) or 'N/h' (per hour)
    key format:  'ip' or 'ip+email' (recommended for login/OTP on shared campus Wi-Fi)
    Automatically disabled during test runs (TESTING=True in settings) unless
    RATELIMIT_ENABLE is explicitly set to True in settings.
    """
    parts = rate.split("/")
    limit = int(parts[0])
    period = 60 if parts[1].startswith("m") else 3600

    def decorator(func):
        @wraps(func)
        def wrapper(self, request, *args, **kwargs):
            # Skip rate limiting during automated tests unless explicitly enabled
            if getattr(settings, "TESTING", False) and not getattr(settings, "RATELIMIT_ENABLE", False):
                return func(self, request, *args, **kwargs)

            now = time.time()
            window_bucket = int(now // period)
            retry_after = max(1, int((window_bucket + 1) * period - now))
            identity = _extract_identity_suffix(request, key)
            cache_key = f"ratelimit:{func.__qualname__}:{identity}:{window_bucket}"

            try:
                added = cache.add(cache_key, 1, timeout=period + 5)
                if added:
                    count = 1
                else:
                    try:
                        count = cache.incr(cache_key)
                    except ValueError:
                        # Key expired right between add() and incr()
                        cache.set(cache_key, 1, timeout=period + 5)
                        count = 1
            except Exception as exc:
                # Fail open if Redis is temporarily unreachable — never 500 students
                logger.warning("Rate limiter cache unavailable (failing open): %s", exc)
                return func(self, request, *args, **kwargs)

            if count > limit:
                response = JsonResponse(
                    {
                        "error": "Too many requests. Please try again later.",
                        "retry_after": retry_after,
                    },
                    status=429,
                )
                response["Retry-After"] = str(retry_after)
                return response

            return func(self, request, *args, **kwargs)

        return wrapper

    return decorator
