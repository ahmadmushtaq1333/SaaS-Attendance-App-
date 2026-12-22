import base64
from datetime import datetime, timedelta
import io
import logging
import qrcode
from django.utils import timezone

from shared.cache_utils import (
    safe_cache_add,
    safe_cache_delete_many,
    safe_cache_get,
    safe_cache_get_many,
    safe_cache_set,
)
from .models import QRToken

logger = logging.getLogger(__name__)

# Must stay >= QR_GRACE_SECONDS in views_marking.py so forced rotations
# immediately invalidate photographed QR codes.
FORCE_EXPIRE_OFFSET_SECONDS = 10

# Safe retention buffer for offline SyncAttendanceView before pruning old QRToken rows
QR_PRUNE_RETENTION_HOURS = 48
QR_PRUNE_INTERVAL_SECONDS = 6 * 3600  # Run at most once every 6 hours
QR_PRUNE_BATCH_SIZE = 1000


def _token_cache_key(token_uuid: str) -> str:
    return f"qr:token:{str(token_uuid)}"


def _session_active_token_key(session_id: int) -> str:
    return f"qr:session_active:{session_id}"


def _session_state_key(session_id: int) -> str:
    return f"qr:session_state:{session_id}"


def cache_session_state(session) -> dict:
    """Caches mutable session security flags under a dedicated key for 0-ms pause/stop enforcement."""
    course = getattr(session, "course", None)
    state = {
        "session_id": session.id,
        "course_id": session.course_id,
        "institution_id": getattr(course, "institution_id", None) if course is not None else None,
        "expiry_ts": session.expiry_time.timestamp() if session.expiry_time else 0.0,
        "is_paused": bool(getattr(session, "is_paused", False)),
        "deleted": getattr(session, "deleted_at", None) is not None,
    }
    now_ts = timezone.now().timestamp()
    ttl = max(30, min(3600, int(state["expiry_ts"] - now_ts) + 30)) if state["expiry_ts"] > now_ts else 30
    safe_cache_set(_session_state_key(session.id), state, timeout=ttl)
    return state


def cache_qr_token(token, session, interval: int = 10) -> None:
    """Warms Redis with both token metadata and session security state."""
    token_uuid_str = str(token.token_uuid)
    now_ts = timezone.now().timestamp()
    token_exp_ts = token.expiry_time.timestamp()
    # Keep token cached through expiry + grace buffer (+15s) so late-arriving 3G scans hit Redis
    token_ttl = max(15, int(token_exp_ts - now_ts) + 20)

    safe_cache_set(
        _token_cache_key(token_uuid_str),
        {
            "token_uuid": token_uuid_str,
            "session_id": session.id,
            "expiry_ts": token_exp_ts,
        },
        timeout=token_ttl,
    )
    active_ttl = max(1, int(token_exp_ts - now_ts))
    safe_cache_set(
        _session_active_token_key(session.id),
        {
            "token_uuid": token_uuid_str,
            "expiry_ts": token_exp_ts,
        },
        timeout=active_ttl,
    )
    cache_session_state(session)


def invalidate_session_qr_cache(session_id: int) -> None:
    """
    Immediately purges cached QR token & mutable session state from Redis.
    Called on force-rotate, pause, stop, extend, or delete for a 0-ms security window.
    """
    keys_to_delete = [
        _session_active_token_key(session_id),
        _session_state_key(session_id),
    ]
    active_meta = safe_cache_get(_session_active_token_key(session_id))
    if isinstance(active_meta, dict) and active_meta.get("token_uuid"):
        keys_to_delete.append(_token_cache_key(active_meta["token_uuid"]))
    safe_cache_delete_many(keys_to_delete)


def get_cached_qr_validation(token_uuid: str) -> tuple[dict, dict] | None:
    """
    Fetches cached QR token metadata + live session security state from Redis.
    Returns (token_meta, session_state) ONLY when BOTH keys are present (cache hit);
    returns None on any miss so the caller falls back cleanly to MySQL.
    """
    token_meta = safe_cache_get(_token_cache_key(token_uuid))
    if not isinstance(token_meta, dict):
        return None
    session_id = token_meta.get("session_id")
    if not session_id:
        return None
    session_state = safe_cache_get(_session_state_key(session_id))
    if not isinstance(session_state, dict):
        return None
    return token_meta, session_state


def prune_expired_qr_tokens_throttled() -> int:
    """
    Periodically prunes expired QRToken rows older than 48 hours in bounded batches.
    Throttled via a Redis lock key so MySQL never bloats and zero cron service is needed.
    """
    if not safe_cache_add("qr:prune_lock", 1, timeout=QR_PRUNE_INTERVAL_SECONDS):
        return 0
    try:
        cutoff = timezone.now() - timedelta(hours=QR_PRUNE_RETENTION_HOURS)
        stale_ids = list(
            QRToken.objects.filter(expiry_time__lt=cutoff).values_list("id", flat=True)[:QR_PRUNE_BATCH_SIZE]
        )
        if not stale_ids:
            return 0
        deleted, _ = QRToken.objects.filter(id__in=stale_ids).delete()
        if deleted:
            logger.info("Pruned %d expired QRToken rows older than %dh", deleted, QR_PRUNE_RETENTION_HOURS)
        return deleted
    except Exception as exc:
        logger.warning("QRToken pruning skipped: %s", exc)
        return 0


def get_or_create_active_token(session, interval=10, force=False):
    """Returns the current active QR token, creating one if needed (and warming Redis)."""
    if getattr(session, "is_paused", False) or getattr(session, "deleted_at", None) is not None:
        return None

    now = timezone.now()
    active_qs = session.qr_tokens.filter(expiry_time__gt=now)
    if force:
        invalidate_session_qr_cache(session.id)
        active_qs.update(expiry_time=now - timedelta(seconds=FORCE_EXPIRE_OFFSET_SECONDS))
        active_qs = active_qs.none()

    token = active_qs.order_by("-expiry_time").first()
    if not token:
        token = QRToken.objects.create(
            session=session,
            expiry_time=now + timedelta(seconds=interval),
        )
        # Opportunistically keep QRToken table lean without a separate cron container
        prune_expired_qr_tokens_throttled()

    cache_qr_token(token, session, interval=interval)
    return token


def generate_qr_data_uri(token_uuid: str) -> str:
    """Generates a base64-encoded PNG QR code data URI for the given token UUID."""
    qr = qrcode.QRCode(version=1, box_size=10, border=5)
    qr.add_data(str(token_uuid))
    qr.make(fit=True)

    img = qr.make_image(fill_color="black", back_color="white")
    buffered = io.BytesIO()
    img.save(buffered, format="PNG")
    img_str = base64.b64encode(buffered.getvalue()).decode()
    return f"data:image/png;base64,{img_str}"


def get_session_qr_code(session) -> str:
    """Public API: returns a fresh QR data URI for a session."""
    token = get_or_create_active_token(session)
    return generate_qr_data_uri(token.token_uuid)


def get_session_qr_code_with_ttl(session):
    """Public API: returns (qr_data_uri, token_expiry_datetime)."""
    token = get_or_create_active_token(session)
    return generate_qr_data_uri(token.token_uuid), token.expiry_time
