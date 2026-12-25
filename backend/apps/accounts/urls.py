from django.urls import path
from rest_framework_simplejwt.views import TokenRefreshView
from .views_auth import (
    MeView,
    DismissPromotionNoticeView,
    CustomTokenObtainPairView,
    CookieTokenRefreshView,
    LogoutView,
)
from .views_otp import SendVerificationCodeView, VerifyEmailView
from .views_password import RequestPasswordResetView, ConfirmPasswordResetView
from .views_device import RequestDeviceRebindView, ConfirmDeviceRebindView, ResetDeviceBindingView, ResetDailyDeviceLockView
from .views_courses import UserCoursesView
from .views_admin_stats import NotificationsView
from .views_teacher import TeacherActivityView
from .views_webauthn import (
    WebAuthnRegistrationChallengeView, WebAuthnRegistrationVerifyView,
    WebAuthnAuthenticationChallengeView, WebAuthnAuthenticationVerifyView,
    WebAuthnCredentialDeleteView
)

urlpatterns = [
    path("login/", CustomTokenObtainPairView.as_view(), name="token_obtain_pair"),
    path("refresh/", CookieTokenRefreshView.as_view(), name="token_refresh"),
    path("logout/", LogoutView.as_view(), name="logout"),
    path("me/", MeView.as_view(), name="user_me"),
    path("promotion-notice/dismiss/", DismissPromotionNoticeView.as_view(), name="dismiss_promotion_notice"),
    path("courses/", UserCoursesView.as_view(), name="user_courses"),
    path("notifications/", NotificationsView.as_view(), name="user_notifications"),
    path("teacher-activity/", TeacherActivityView.as_view(), name="teacher_activity"),
    path("verify-email/", VerifyEmailView.as_view(), name="verify_email"),
    path("send-otp/", SendVerificationCodeView.as_view(), name="send_otp"),
    path("request-password-reset/", RequestPasswordResetView.as_view(), name="request_password_reset"),
    path("confirm-password-reset/", ConfirmPasswordResetView.as_view(), name="confirm_password_reset"),
    path("rebind/request/", RequestDeviceRebindView.as_view(), name="rebind_request"),
    path("rebind/confirm/", ConfirmDeviceRebindView.as_view(), name="rebind_confirm"),
    path("<int:user_id>/reset-device/", ResetDeviceBindingView.as_view(), name="reset_device_binding"),
    path("<int:user_id>/reset-daily-lock/", ResetDailyDeviceLockView.as_view(), name="reset_daily_device_lock"),
    
    # WebAuthn
    path("webauthn/register/challenge/", WebAuthnRegistrationChallengeView.as_view(), name="webauthn_register_challenge"),
    path("webauthn/register/verify/", WebAuthnRegistrationVerifyView.as_view(), name="webauthn_register_verify"),
    path("webauthn/auth/challenge/", WebAuthnAuthenticationChallengeView.as_view(), name="webauthn_auth_challenge"),
    path("webauthn/auth/verify/", WebAuthnAuthenticationVerifyView.as_view(), name="webauthn_auth_verify"),
    path("webauthn/credential/<int:pk>/", WebAuthnCredentialDeleteView.as_view(), name="webauthn_delete"),
]
