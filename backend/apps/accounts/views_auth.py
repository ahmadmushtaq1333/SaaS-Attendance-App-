from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated, AllowAny
from rest_framework import status
from django.conf import settings
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView
from .serializers import UserSerializer, CustomTokenObtainPairSerializer
from shared.ratelimit import simple_ratelimit
from shared.cookie_utils import get_cookie_policy

class MeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        serializer = UserSerializer(request.user)
        return Response(serializer.data)

    def patch(self, request):
        serializer = UserSerializer(request.user, data=request.data, partial=True)
        if serializer.is_valid():
            # Only allow updating specific fields
            if 'full_name' in request.data:
                serializer.save(full_name=request.data['full_name'])
            else:
                serializer.save()
            return Response(serializer.data)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


class DismissPromotionNoticeView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        from apps.institutions.models import StudentPromotionNotice

        notice_id = (request.data or {}).get("notice_id")
        qs = StudentPromotionNotice.objects.filter(
            student=request.user,
            is_dismissed=False,
        )
        if notice_id:
            try:
                qs = qs.filter(id=int(notice_id))
            except (TypeError, ValueError):
                pass
        updated = qs.update(is_dismissed=True, dismissed_at=timezone.now())
        return Response({"dismissed": updated > 0, "count": updated}, status=status.HTTP_200_OK)

class CustomTokenObtainPairView(TokenObtainPairView):
    serializer_class = CustomTokenObtainPairSerializer

    @simple_ratelimit(rate='10/m', key='ip+email')
    def post(self, request, *args, **kwargs):
        response = super().post(request, *args, **kwargs)
        if response.status_code == 200:
            # Student WebAuthn flow: response contains pre_auth_token, not access/refresh.
            # Skip all cookie logic for those responses to avoid setting empty cookies.
            if response.data.get('requires_webauthn'):
                return response

            access_token = response.data.get('access')
            refresh_token = response.data.get('refresh')
            device_token = response.data.pop('_device_token', None)
            is_secure, samesite_policy = get_cookie_policy(request)

            if access_token:
                response.set_cookie(
                    'access_token', access_token, max_age=int(settings.SIMPLE_JWT['ACCESS_TOKEN_LIFETIME'].total_seconds()),
                    httponly=True, samesite=samesite_policy, secure=is_secure, path='/'
                )
            if refresh_token:
                response.set_cookie(
                    'refresh_token', refresh_token, max_age=int(settings.SIMPLE_JWT['REFRESH_TOKEN_LIFETIME'].total_seconds()),
                    httponly=True, samesite=samesite_policy, secure=is_secure, path='/'
                )
            if device_token:
                response.set_cookie(
                    'device_token', str(device_token), max_age=31536000,
                    httponly=True, samesite=samesite_policy, secure=is_secure, path='/'
                )
            response.data['access'] = access_token
            response.data['refresh'] = refresh_token
        return response


class CookieTokenRefreshView(TokenRefreshView):
    @simple_ratelimit(rate='120/m', key='ip')
    def post(self, request, *args, **kwargs):
        refresh_token = request.COOKIES.get('refresh_token')
        if refresh_token and not request.data.get('refresh'):
            # request.data may be an immutable QueryDict (form POST).
            # Make it mutable before injecting the cookie value.
            try:
                request.data['refresh'] = refresh_token
            except AttributeError:
                # Fallback: copy and reassign for immutable QueryDict
                data = request.data.copy()
                data['refresh'] = refresh_token
                request._full_data = data

        try:
            response = super().post(request, *args, **kwargs)
        except get_user_model().DoesNotExist:
            is_secure, samesite_policy = get_cookie_policy(request)
            response = Response(
                {"detail": "Session invalid or user no longer exists."},
                status=status.HTTP_401_UNAUTHORIZED,
            )
            for cookie_name in ['access_token', 'refresh_token']:
                response.set_cookie(
                    cookie_name,
                    '',
                    max_age=0,
                    expires='Thu, 01 Jan 1970 00:00:00 GMT',
                    path='/',
                    httponly=True,
                    samesite=samesite_policy,
                    secure=is_secure,
                )
            return response
        if response.status_code == 200:
            access_token = response.data.get('access')
            is_secure, samesite_policy = get_cookie_policy(request)
            
            if access_token:
                response.set_cookie(
                    'access_token', access_token, max_age=int(settings.SIMPLE_JWT['ACCESS_TOKEN_LIFETIME'].total_seconds()),
                    httponly=True, samesite=samesite_policy, secure=is_secure, path='/'
                )
            response.data['access'] = access_token
            
            new_refresh_token = response.data.get('refresh')
            if new_refresh_token:
                response.set_cookie(
                    'refresh_token', new_refresh_token, max_age=int(settings.SIMPLE_JWT['REFRESH_TOKEN_LIFETIME'].total_seconds()),
                    httponly=True, samesite=samesite_policy, secure=is_secure, path='/'
                )
                response.data['refresh'] = new_refresh_token
        elif response.status_code in [400, 401]:
            # Clear dead/blacklisted cookies so browser doesn't keep sending them
            is_secure, samesite_policy = get_cookie_policy(request)
            for cookie_name in ['access_token', 'refresh_token']:
                response.set_cookie(
                    cookie_name,
                    '',
                    max_age=0,
                    expires='Thu, 01 Jan 1970 00:00:00 GMT',
                    path='/',
                    httponly=True,
                    samesite=samesite_policy,
                    secure=is_secure
                )
        return response


class LogoutView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        refresh_token = request.COOKIES.get('refresh_token') or request.data.get('refresh')
        if refresh_token:
            try:
                from rest_framework_simplejwt.tokens import RefreshToken
                token = RefreshToken(refresh_token)
                token.blacklist()
            except Exception:
                pass

        response = Response({"message": "Successfully logged out."})
        is_secure, samesite_policy = get_cookie_policy(request)

        for cookie_name in ['access_token', 'refresh_token']:
            response.set_cookie(
                cookie_name,
                '',
                max_age=0,
                expires='Thu, 01 Jan 1970 00:00:00 GMT',
                path='/',
                httponly=True,
                samesite=samesite_policy,
                secure=is_secure,
            )

        return response
