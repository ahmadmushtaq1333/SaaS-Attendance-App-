"""
Crash-proof Redis/Django cache utilities, O(1) multi-tenant epoch invalidation,
and lightweight HTTP ETag / 304 Not Modified helpers for slow-network bandwidth savings.
"""
from __future__ import annotations

import hashlib
import logging
from typing import Any, Iterable

from django.core.cache import cache
from django.http import HttpResponse

logger = logging.getLogger(__name__)

# Epoch keys live 7 days (cheap integers; evicted safely by LRU if needed)
EPOCH_TTL_SECONDS = 7 * 24 * 3600


def safe_cache_get(key: str, default: Any = None) -> Any:
    try:
        return cache.get(key, default)
    except Exception as exc:
        logger.warning("Cache GET failed for %s: %s", key, exc)
        return default


def safe_cache_get_many(keys: Iterable[str]) -> dict[str, Any]:
    key_list = list(keys)
    if not key_list:
        return {}
    try:
        return cache.get_many(key_list)
    except Exception as exc:
        logger.warning("Cache MGET failed: %s", exc)
        return {}


def safe_cache_set(key: str, value: Any, timeout: int | None = 300) -> bool:
    try:
        cache.set(key, value, timeout=timeout)
        return True
    except Exception as exc:
        logger.warning("Cache SET failed for %s: %s", key, exc)
        return False


def safe_cache_add(key: str, value: Any, timeout: int | None = 300) -> bool:
    try:
        return bool(cache.add(key, value, timeout=timeout))
    except Exception as exc:
        logger.warning("Cache ADD failed for %s: %s", key, exc)
        return False


def safe_cache_incr(key: str, delta: int = 1) -> int | None:
    try:
        return cache.incr(key, delta)
    except ValueError:
        return None
    except Exception as exc:
        logger.warning("Cache INCR failed for %s: %s", key, exc)
        return None


def safe_cache_delete(key: str) -> None:
    try:
        cache.delete(key)
    except Exception as exc:
        logger.warning("Cache DELETE failed for %s: %s", key, exc)


def safe_cache_delete_many(keys: Iterable[str]) -> None:
    key_list = [k for k in keys if k]
    if not key_list:
        return
    try:
        cache.delete_many(key_list)
    except Exception as exc:
        logger.warning("Cache DELETE_MANY failed: %s", exc)


# ── O(1) Namespace Epoch Invalidation (zero slow KEYS/SCAN) ──────────────────

def _epoch_key(namespace: str) -> str:
    return f"epoch:{namespace}"


def get_epoch(namespace: str) -> int:
    val = safe_cache_get(_epoch_key(namespace))
    return int(val) if isinstance(val, int) else 1


def get_epochs_many(namespaces: Iterable[str]) -> dict[str, int]:
    """Fetches multiple namespace epochs in a single Redis MGET round-trip."""
    ns_list = list(dict.fromkeys(namespaces))
    if not ns_list:
        return {}
    key_map = {_epoch_key(ns): ns for ns in ns_list}
    raw = safe_cache_get_many(key_map.keys())
    return {
        ns: int(raw.get(_epoch_key(ns), 1)) if isinstance(raw.get(_epoch_key(ns)), int) else 1
        for ns in ns_list
    }


def bump_epoch(namespace: str) -> int:
    """Atomically advances a namespace epoch so all derived cache keys instantly miss."""
    key = _epoch_key(namespace)
    new_val = safe_cache_incr(key, 1)
    if new_val is not None:
        return new_val
    # Key did not exist yet — initialize to 2 so it strictly differs from default 1
    if safe_cache_add(key, 2, timeout=EPOCH_TTL_SECONDS):
        return 2
    retry_val = safe_cache_incr(key, 1)
    if retry_val is not None:
        return retry_val
    safe_cache_set(key, 2, timeout=EPOCH_TTL_SECONDS)
    return 2


def invalidate_course_caches(course_id: int | None, institution_id: int | None = None) -> None:
    """
    Invalidates reports, teacher overviews, and admin stats scoped to this course/institution.
    Unrelated courses, teachers, and other institutions keep 100% cache hits.
    """
    if course_id is not None:
        bump_epoch(f"course:{course_id}")
    invalidate_admin_caches(institution_id=institution_id)


def invalidate_admin_caches(institution_id: int | None = None) -> None:
    """
    Multi-tenant admin cache invalidation:
      - When institution_id is known: bumps only that institution's epoch + superuser epoch
        so unrelated institutions keep 100% cache hits.
      - When institution_id is None: bumps global fallback epoch `admin:all`.
    """
    if institution_id is not None:
        bump_epoch(f"admin:inst:{institution_id}")
        bump_epoch("admin:superuser")
    else:
        bump_epoch("admin:all")


def invalidate_course_enrolled_count(course_id: int | None) -> None:
    if course_id is not None:
        safe_cache_delete(f"course:enrolled_count:{course_id}")


def invalidate_session_present_count(session_id: int | None) -> None:
    if session_id is not None:
        safe_cache_delete(f"session:present_count:{session_id}")


# ── HTTP ETag / 304 Not Modified Helpers (Zero-Byte Slow-3G Re-Fetches) ──────

def build_weak_etag(seed: str) -> str:
    digest = hashlib.sha256(seed.encode("utf-8")).hexdigest()[:16]
    return f'W/"{digest}"'


def request_matches_etag(request, etag: str) -> bool:
    if_none_match = request.META.get("HTTP_IF_NONE_MATCH", "").strip()
    if not if_none_match or not etag:
        return False
    if if_none_match == "*":
        return True
    target_norm = etag.removeprefix("W/").strip()
    for part in if_none_match.split(","):
        candidate = part.strip()
        if candidate == etag or candidate.removeprefix("W/").strip() == target_norm:
            return True
    return False


def build_not_modified_response(etag: str) -> HttpResponse:
    resp = HttpResponse(status=304)
    resp["ETag"] = etag
    resp["Cache-Control"] = "private, max-age=0, must-revalidate"
    resp["Vary"] = "Authorization, Cookie"
    return resp


def attach_etag_headers(response, etag: str):
    response["ETag"] = etag
    response["Cache-Control"] = "private, max-age=0, must-revalidate"
    response["Vary"] = "Authorization, Cookie"
    return response
