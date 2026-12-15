"""
Custom JWT authentication that reads the access token from an HTTPOnly cookie
instead of (or in addition to) the Authorization header.
Falls back to the Authorization header so DRF Browsable API and Postman still work.
"""
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import InvalidToken


class CookieJWTAuthentication(JWTAuthentication):
    """
    Authenticate via:
      1. Authorization: Bearer <token> header (explicit client-managed token takes precedence
         so a stale cross-site cookie can never shadow a newly authenticated user)
      2. access_token HTTPOnly cookie (fallback for cookie-only browser clients)
    """

    def authenticate(self, request):
        # --- Prefer explicit Authorization header when present ---
        header = self.get_header(request)
        if header is not None:
            return super().authenticate(request)

        # --- Fall back to HTTPOnly cookie ---
        raw_token = request.COOKIES.get("access_token")
        if raw_token:
            try:
                validated = self.get_validated_token(raw_token)
                return self.get_user(validated), validated
            except InvalidToken:
                return None

        return None
