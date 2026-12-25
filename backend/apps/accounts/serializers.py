from rest_framework import serializers
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer
from .models import CustomUser
from .models.webauthn import WebAuthnCredential
from django.core.cache import cache
import uuid
import jwt
from django.conf import settings
from datetime import datetime, timedelta, timezone

class WebAuthnCredentialSerializer(serializers.ModelSerializer):
    class Meta:
        model = WebAuthnCredential
        fields = ("id", "last_used", "created_at")

class UserSerializer(serializers.ModelSerializer):
    institution_name = serializers.CharField(source="institution.name", read_only=True)
    webauthn_credentials = WebAuthnCredentialSerializer(many=True, read_only=True)
    pending_promotion_notice = serializers.SerializerMethodField()

    class Meta:
        model = CustomUser
        fields = (
            "id",
            "email",
            "full_name",
            "role",
            "institution",
            "institution_name",
            "date_joined",
            "is_staff",
            "is_superuser",
            "is_graduated",
            "registration_number",
            "is_email_verified",
            "webauthn_credentials",
            "pending_promotion_notice",
        )
        read_only_fields = ("id", "date_joined", "is_staff", "is_superuser", "is_graduated")

    def get_pending_promotion_notice(self, obj):
        if obj.role != "student":
            return None
        from apps.institutions.models import StudentPromotionNotice

        notice = (
            StudentPromotionNotice.objects.filter(student=obj, is_dismissed=False)
            .order_by("-created_at", "-id")
            .first()
        )
        if not notice:
            return None
        return {
            "id": notice.id,
            "notice_type": notice.notice_type,
            "title": notice.title,
            "message": notice.message,
            "created_at": notice.created_at.isoformat(),
        }


class CustomTokenObtainPairSerializer(TokenObtainPairSerializer):
    def validate(self, attrs):
        # Normalize email/username before authentication
        username_field = self.username_field
        if username_field in attrs and isinstance(attrs[username_field], str):
            attrs[username_field] = attrs[username_field].strip()

        # Check authentication first
        data = super().validate(attrs)
        
        # Enforce email verification on login (exempting superusers and administrators)
        if not self.user.is_superuser and self.user.role != "admin" and not self.user.is_email_verified:
            raise serializers.ValidationError({
                "email_unverified": True,
                "detail": "Email address not verified yet. Please check your inbox for the activation OTP code."
            })
            
        # Student Authentication & Device Binding Logic
        if self.user.role == "student":
            raw_data = getattr(self, "initial_data", {}) or {}
            request = self.context.get("request")
            user_agent = request.META.get("HTTP_USER_AGENT", "") if request else ""
            client_platform = (
                attrs.get("client_platform")
                or raw_data.get("client_platform")
                or (request.headers.get("x-client-platform", "").lower() if request and hasattr(request, "headers") else "")
                or (request.META.get("HTTP_X_CLIENT_PLATFORM", "").lower() if request and hasattr(request, "META") else "")
            )
            is_mobile = (
                client_platform == "mobile"
                or "okhttp" in user_agent.lower()
                or "quorum" in user_agent.lower()
            )

            # Mobile app flow: physical device binding & daily anti-proxy lock.
            # Directly grants tokens upon credential + device check without WebAuthn passkey ceremony.
            if is_mobile:
                device_fingerprint = attrs.get("device_fingerprint") or raw_data.get("device_fingerprint")
                device_token = attrs.get("device_token") or raw_data.get("device_token")

                if device_fingerprint:
                    from .daily_device_lock import DailyDeviceLockService
                    DailyDeviceLockService.verify(self.user, device_fingerprint)

                from .device_binding import DeviceBindingService
                canonical_device_token = DeviceBindingService.verify_or_bind(
                    self.user, device_token, user_agent=user_agent or "Quorum Mobile"
                )
                data["device_token"] = canonical_device_token
                data["_device_token"] = canonical_device_token
                return data

            # Web flow: enforce WebAuthn passkey ceremony for browser logins.
            # Web sessions do not conflict with or modify mobile hardware device bindings.
            # Strip standard access and refresh tokens
            data.pop("access", None)
            data.pop("refresh", None)
            
            # Generate pre-auth JWT
            jti = str(uuid.uuid4())
            exp = datetime.now(timezone.utc) + timedelta(seconds=300)
            payload = {
                "token_type": "pre_auth",
                "user_id": self.user.id,
                "jti": jti,
                "exp": exp
            }
            pre_auth_token = jwt.encode(payload, settings.SECRET_KEY, algorithm="HS256")
            
            # Store JTI in cache for single-use verification
            cache.set(f"pre_auth_jti_{jti}", True, timeout=300)
            
            data["pre_auth_token"] = pre_auth_token
            data["requires_webauthn"] = True
            data["is_registered"] = WebAuthnCredential.objects.filter(user=self.user).exists()

        return data
