"""
Lightweight, zero-extra-RAM background task dispatcher for Quorum.

Why this exists:
  Running a separate 24/7 Celery worker process on Railway consumes ~60-90 MB of
  continuous RAM solely to send occasional teacher warning emails. By default
  (CELERY_WORKER_ENABLED=False), this module executes email tasks on a bounded
  2-worker ThreadPoolExecutor (~0 MB idle RAM), stores status in Redis/Django cache
  for AsyncTaskStatusView polling, closes Django DB connections cleanly, and drains
  in-flight sends on container SIGTERM via atexit.

  When Quorum scales to a dedicated Celery worker (CELERY_WORKER_ENABLED=True),
  dispatch transparently delegates to Celery `.delay()` with zero view changes.
"""
from __future__ import annotations

import atexit
from concurrent.futures import ThreadPoolExecutor
import logging
import uuid
from typing import Any, Callable

from django.conf import settings
from django.db import close_old_connections

from shared.cache_utils import safe_cache_get, safe_cache_set

logger = logging.getLogger(__name__)

TASK_STATUS_TTL_SECONDS = 600  # 10 minutes
_EXECUTOR: ThreadPoolExecutor | None = None


def _get_executor() -> ThreadPoolExecutor:
    global _EXECUTOR
    if _EXECUTOR is None:
        _EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="quorum-bg")
    return _EXECUTOR


def _shutdown_executor() -> None:
    global _EXECUTOR
    if _EXECUTOR is not None:
        try:
            _EXECUTOR.shutdown(wait=True)
        except Exception:
            pass
        _EXECUTOR = None


atexit.register(_shutdown_executor)


def _status_cache_key(task_id: str) -> str:
    return f"bg_task:{task_id}"


def _set_task_status(task_id: str, status: str, *, ready: bool, result: Any = None, error: str | None = None) -> None:
    payload: dict[str, Any] = {
        "task_id": task_id,
        "status": status,
        "ready": ready,
    }
    if result is not None:
        payload["result"] = result
    if error is not None:
        payload["error"] = error
    safe_cache_set(_status_cache_key(task_id), payload, timeout=TASK_STATUS_TTL_SECONDS)


def get_background_task_status(task_id: str) -> dict[str, Any] | None:
    """Returns cached status payload for a ThreadPool-dispatched task, or None if unknown."""
    val = safe_cache_get(_status_cache_key(task_id))
    return val if isinstance(val, dict) else None


def dispatch_celery_or_thread(
    celery_task,
    sync_runner: Callable[[], Any],
    *celery_args,
    **celery_kwargs,
) -> str:
    """
    Dispatches work either to Celery (when CELERY_WORKER_ENABLED=True) or to our
    lightweight ThreadPoolExecutor (default $0 Railway mode).

    In automated tests (settings.TESTING=True), executes inline synchronously so
    SQLite test databases never experience thread-lock races.

    Returns:
        task_id (str) trackable via GET /api/reports/task-status/<task_id>/
    """
    if getattr(settings, "CELERY_WORKER_ENABLED", False) and not getattr(settings, "TESTING", False):
        async_res = celery_task.delay(*celery_args, **celery_kwargs)
        return str(async_res.id)

    task_id = f"bg-{uuid.uuid4().hex[:16]}"
    _set_task_status(task_id, "PENDING", ready=False)

    def _run():
        close_old_connections()
        try:
            res = sync_runner()
            _set_task_status(task_id, "SUCCESS", ready=True, result=res)
            return res
        except Exception as exc:
            logger.error("Background task %s failed: %s", task_id, exc)
            _set_task_status(task_id, "FAILURE", ready=True, error=str(exc))
            return None
        finally:
            close_old_connections()

    if getattr(settings, "TESTING", False):
        _run()
    else:
        _get_executor().submit(_run)

    return task_id
