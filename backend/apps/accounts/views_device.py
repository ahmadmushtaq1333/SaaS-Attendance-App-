from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated, AllowAny
from rest_framework import status
from django.utils import timezone
from .models import CustomUser, EmailVerificationCode, DeviceBinding, DailyDeviceLock
from shared.admin_scoping import assert_same_admin_scope
from shared.ratelimit import simple_ratelimit
from .views_otp import generate_and_send_otp

class ResetDeviceBindingView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, user_id):
        if request.user.role != "admin" and not getattr(request.user, "is_superuser", False):
            return Response(
                {"error": "Unauthorized: Device binding can only be reset by an administrator."},
                status=status.HTTP_403_FORBIDDEN
            )

        try:
            student = CustomUser.objects.select_related(
                "institution",
                "department",
                "section",
                "section__semester",
                "section__semester__department",
                "section__semester__department__institution",
            ).get(id=user_id, role="student")
            student_inst = student.get_institution
            student_dept = student.get_department
            assert_same_admin_scope(
                request.user,
                institution_id=student_inst.id if student_inst else None,
                department_id=student_dept.id if student_dept else None,
                detail="Unauthorized: Student belongs to another institution or department.",
            )
            DeviceBinding.objects.filter(user=student).delete()
            from apps.accounts.services.audit_service import AuditLogService
            AuditLogService.log(
                actor=request.user,
                action="reset_device",
                target_type="User",
                target_id=student.id,
                target_label=student.email,
                institution=student_inst,
            )
            return Response({"message": f"Device binding reset successfully for {student.email}."})
        except CustomUser.DoesNotExist:
            return Response({"error": "Student not found"}, status=status.HTTP_404_NOT_FOUND)


class ResetDailyDeviceLockView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, user_id):
        if request.user.role != "admin" and not getattr(request.user, "is_superuser", False):
            return Response(
                {"error": "Unauthorized: Daily device lock can only be reset by an administrator."},
                status=status.HTTP_403_FORBIDDEN
            )

        try:
            student = CustomUser.objects.select_related(
                "institution",
                "department",
                "section",
                "section__semester",
                "section__semester__department",
                "section__semester__department__institution",
            ).get(id=user_id, role="student")
            student_inst = student.get_institution
            student_dept = student.get_department
            assert_same_admin_scope(
                request.user,
                institution_id=student_inst.id if student_inst else None,
                department_id=student_dept.id if student_dept else None,
                detail="Unauthorized: Student belongs to another institution or department.",
            )
            today = timezone.localdate()
            DailyDeviceLock.objects.filter(user=student, date=today).delete()
            from apps.accounts.services.audit_service import AuditLogService
            AuditLogService.log(
                actor=request.user,
                action="reset_daily_lock",
                target_type="User",
                target_id=student.id,
                target_label=student.email,
                institution=student_inst,
                metadata={"date": today.isoformat()},
            )
            return Response({"message": f"Daily device lock reset successfully for {student.email}."})
        except CustomUser.DoesNotExist:
            return Response({"error": "Student not found"}, status=status.HTTP_404_NOT_FOUND)


class RequestDeviceRebindView(APIView):
    permission_classes = [AllowAny]

    @simple_ratelimit(rate='5/m')
    def post(self, request):
        email = request.data.get("email")
        if not email:
            return Response({"error": "Email is required"}, status=status.HTTP_400_BAD_REQUEST)
            
        try:
            user = CustomUser.objects.get(email=email.strip().lower(), role="student")
            if DeviceBinding.objects.filter(user=user).exists():
                success, err_msg = generate_and_send_otp(user, purpose="rebind")
                if not success:
                    return Response({"error": f"SMTP email delivery failed: {err_msg}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        except CustomUser.DoesNotExist:
            pass
            
        return Response({"message": "If the account exists and is bound, a verification code has been sent."})


class ConfirmDeviceRebindView(APIView):
    permission_classes = [AllowAny]

    @simple_ratelimit(rate='10/m')
    def post(self, request):
        email = request.data.get("email")
        code = request.data.get("code")
        if not email or not code:
            return Response({"error": "Email and code are required"}, status=status.HTTP_400_BAD_REQUEST)
            
        try:
            user = CustomUser.objects.get(email=email.strip().lower(), role="student")
        except CustomUser.DoesNotExist:
            return Response({"error": "Invalid request"}, status=status.HTTP_400_BAD_REQUEST)
            
        try:
            record = EmailVerificationCode.objects.get(user=user, purpose="rebind")
            if record.failed_attempts >= 5:
                return Response({"error": "Too many failed attempts. Request a new code."}, status=status.HTTP_400_BAD_REQUEST)
            if record.expires_at < timezone.now():
                return Response({"error": "Code has expired"}, status=status.HTTP_400_BAD_REQUEST)
            if record.code != code.strip():
                record.failed_attempts += 1
                record.save()
                return Response({"error": "Invalid verification code"}, status=status.HTTP_400_BAD_REQUEST)
                
            DeviceBinding.objects.filter(user=user).delete()
            record.delete()
            return Response({"message": "Device binding reset successfully. You can now log in."})
        except EmailVerificationCode.DoesNotExist:
            return Response({"error": "Invalid request"}, status=status.HTTP_400_BAD_REQUEST)
