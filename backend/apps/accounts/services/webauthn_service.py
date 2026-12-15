import base64
import hmac
import json
import os
from django.conf import settings
from django.core.cache import cache
from webauthn import generate_registration_options, verify_registration_response
from webauthn import generate_authentication_options, verify_authentication_response
from webauthn.helpers.structs import (
    RegistrationCredential,
    AuthenticationCredential,
    AuthenticatorSelectionCriteria,
    AuthenticatorAttachment,
    ResidentKeyRequirement,
    UserVerificationRequirement,
    PublicKeyCredentialDescriptor,
)
from ..models.webauthn import WebAuthnCredential
from django.db import transaction

# Environment configuration for WebAuthn
# RP_ID must be the bare domain (no scheme, no port) that students visit.
# EXPECTED_ORIGIN must be the full origin (scheme + domain) students visit.
# If not explicitly set, fall back to deriving them from VERCEL_DOMAIN (the
# frontend domain already required for CORS), so Railway only needs one var.
_vercel_domain = os.environ.get("VERCEL_DOMAIN", "")
RP_ID = os.environ.get("RP_ID") or _vercel_domain or "localhost"
RP_NAME = os.environ.get("RP_NAME", "Quorum Attendance")
ORIGIN = os.environ.get("EXPECTED_ORIGIN") or (f"https://{_vercel_domain}" if _vercel_domain else "http://localhost:5173")

# NIST SP 800-63B compliant session TTL (5 minutes) for student accessibility and retries
CHALLENGE_TIMEOUT_SECONDS = 300
# Keep up to 3 recent active challenges per ceremony/user so an overlapping challenge fetch
# (e.g. mobile tap + auto-trigger or flaky-network retry) does not invalidate an open biometric prompt.
MAX_PENDING_CHALLENGES = 3


def _b64url_decode(val: str) -> bytes:
    padded = val + "=" * ((4 - len(val) % 4) % 4)
    return base64.urlsafe_b64decode(padded)


def _extract_client_challenge(response_data) -> bytes | None:
    """Safely extracts the raw challenge bytes from response_data['response']['clientDataJSON']."""
    if not isinstance(response_data, dict):
        return None
    resp = response_data.get("response")
    if not isinstance(resp, dict):
        return None
    raw_cdj = resp.get("clientDataJSON")
    if not raw_cdj or not isinstance(raw_cdj, str):
        return None
    try:
        client_data = json.loads(_b64url_decode(raw_cdj).decode("utf-8"))
        challenge_b64 = client_data.get("challenge")
        if isinstance(challenge_b64, str) and challenge_b64:
            return _b64url_decode(challenge_b64)
    except Exception:
        return None
    return None


def _challenge_keys(kind: str, user_id: int, jti: str | None = None):
    primary_key = f"webauthn_{kind}_challenge_{user_id}"
    pool_key = f"webauthn_{kind}_challenges_{user_id}"
    jti_pool_key = f"webauthn_{kind}_challenges_{user_id}_{jti}" if jti else None
    return primary_key, pool_key, jti_pool_key


def _store_challenge(kind: str, user_id: int, challenge: bytes, jti: str | None = None):
    primary_key, pool_key, jti_pool_key = _challenge_keys(kind, user_id, jti)
    # Keep primary key storing latest bytes directly (backwards-compatible with direct cache readers)
    cache.set(primary_key, challenge, timeout=CHALLENGE_TIMEOUT_SECONDS)

    for key in (pool_key, jti_pool_key):
        if not key:
            continue
        existing = cache.get(key)
        pool = list(existing) if isinstance(existing, list) else []
        pool = [c for c in pool if isinstance(c, (bytes, bytearray)) and not hmac.compare_digest(c, challenge)]
        pool.append(challenge)
        if len(pool) > MAX_PENDING_CHALLENGES:
            pool = pool[-MAX_PENDING_CHALLENGES:]
        cache.set(key, pool, timeout=CHALLENGE_TIMEOUT_SECONDS)


def _resolve_expected_challenge(kind: str, user_id: int, response_data, jti: str | None = None) -> bytes | None:
    """
    Returns the matching active server-issued challenge for this user/ceremony.
    If clientDataJSON contains a challenge that matches any unexpired server-issued
    challenge in the bounded pool, returns that exact challenge; otherwise returns
    the latest stored challenge so py_webauthn performs full rejection checks.
    """
    primary_key, pool_key, jti_pool_key = _challenge_keys(kind, user_id, jti)

    candidates = []
    # Prefer jti-scoped challenges first, then user-scoped pool, then primary key
    for key in (jti_pool_key, pool_key):
        if not key:
            continue
        val = cache.get(key)
        if isinstance(val, list):
            for item in reversed(val):
                if isinstance(item, (bytes, bytearray)):
                    candidates.append(bytes(item))

    primary = cache.get(primary_key)
    if isinstance(primary, (bytes, bytearray)):
        candidates.append(bytes(primary))

    if not candidates:
        return None

    client_challenge = _extract_client_challenge(response_data)
    if client_challenge:
        for cand in candidates:
            if hmac.compare_digest(cand, client_challenge):
                return cand

    # Fallback to latest challenge (preserves exact py_webauthn mismatch error for unissued/forged challenges)
    return bytes(primary) if isinstance(primary, (bytes, bytearray)) else candidates[0]


def _clear_challenges(kind: str, user_id: int, jti: str | None = None):
    primary_key, pool_key, jti_pool_key = _challenge_keys(kind, user_id, jti)
    cache.delete(primary_key)
    cache.delete(pool_key)
    if jti_pool_key:
        cache.delete(jti_pool_key)


class WebAuthnService:
    @staticmethod
    def generate_registration_challenge(user, jti=None):
        options = generate_registration_options(
            rp_id=RP_ID,
            rp_name=RP_NAME,
            user_id=str(user.id).encode("utf-8"),
            user_name=user.email,
            authenticator_selection=AuthenticatorSelectionCriteria(
                user_verification=UserVerificationRequirement.PREFERRED,
            ),
            timeout=120000,
        )
        # Store challenge in cache for 5 minutes (300 seconds)
        _store_challenge("register", user.id, options.challenge, jti=jti)
        return options

    @staticmethod
    def verify_registration(user, response_data, jti=None):
        expected_challenge = _resolve_expected_challenge("register", user.id, response_data, jti=jti)
        if not expected_challenge:
            raise ValueError("Registration challenge expired or not found.")

        verification = verify_registration_response(
            credential=response_data,
            expected_challenge=expected_challenge,
            expected_origin=ORIGIN,
            expected_rp_id=RP_ID,
            require_user_verification=False
        )

        # Delete all pending challenges only after successful verification (strict single-use)
        _clear_challenges("register", user.id, jti=jti)

        return verification

    @staticmethod
    def generate_authentication_challenge(user, jti=None):
        # Fetch user's credentials ordered with most recently used first
        credentials = WebAuthnCredential.objects.filter(user=user).order_by("-last_used", "-created_at")
        allow_credentials = [
            PublicKeyCredentialDescriptor(id=bytes.fromhex(cred.credential_id))
            for cred in credentials
        ]

        options = generate_authentication_options(
            rp_id=RP_ID,
            allow_credentials=allow_credentials,
            user_verification=UserVerificationRequirement.PREFERRED,
            timeout=120000,
        )

        # Store challenge in cache for 5 minutes (300 seconds)
        _store_challenge("auth", user.id, options.challenge, jti=jti)
        return options

    @staticmethod
    def verify_authentication(user, response_data, jti=None):
        expected_challenge = _resolve_expected_challenge("auth", user.id, response_data, jti=jti)
        if not expected_challenge:
            raise ValueError("Authentication challenge expired or not found.")

        credential_id = response_data.get("id")
        if not credential_id:
            raise ValueError("Missing credential ID")

        with transaction.atomic():
            # Lock the row for update to prevent replay attacks via race condition
            cred_id_hex = _b64url_decode(credential_id).hex()

            cred = WebAuthnCredential.objects.select_for_update().filter(
                user=user, credential_id=cred_id_hex
            ).first()

            if not cred:
                raise ValueError("WebAuthn credential not found for this user.")

            # Pass credential_current_sign_count=0 to py_webauthn so multi-device platform
            # passkeys (which return sign_count = 0 per W3C WebAuthn Level 3) do not trigger
            # false replay rejections. Strict monotonic check is handled below.
            verification = verify_authentication_response(
                credential=response_data,
                expected_challenge=expected_challenge,
                expected_origin=ORIGIN,
                expected_rp_id=RP_ID,
                credential_public_key=bytes.fromhex(cred.public_key),
                credential_current_sign_count=0,
                require_user_verification=False
            )

            # Monotonic counter check: only enforced if authenticator actually uses hardware counters
            # (i.e. both counts are positive). Platform passkeys returning 0 are always permitted.
            if verification.new_sign_count > 0 and cred.sign_count > 0:
                if verification.new_sign_count <= cred.sign_count:
                    raise ValueError("Sign count is less than or equal to stored sign count. Potential replay attack.")

            # Delete all pending challenges only after successful verification (strict single-use)
            _clear_challenges("auth", user.id, jti=jti)

            # Update sign count and last used timestamp
            if verification.new_sign_count > 0:
                cred.sign_count = verification.new_sign_count
            cred.save(update_fields=['sign_count', 'last_used'])

        return verification

