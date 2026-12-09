from rest_framework import serializers
from .models import AttendanceSession, QRToken, AttendanceRecord
from apps.courses.models import Course


class CourseSerializer(serializers.ModelSerializer):
    class Meta:
        model = Course
        fields = ("id", "name", "institution")

class AttendanceSessionSerializer(serializers.ModelSerializer):
    token_uuid = serializers.SerializerMethodField()
    qr_code = serializers.SerializerMethodField()
    session_number = serializers.SerializerMethodField()
    course_name = serializers.CharField(source="course.name", read_only=True)
    present_count = serializers.SerializerMethodField()
    is_active = serializers.SerializerMethodField()

    class Meta:
        model = AttendanceSession
        fields = (
            "id", "course", "course_name", "session_number",
            "start_time", "expiry_time", "token_uuid", "qr_code",
            "is_replicated", "replicated_from", "present_count", "is_active",
        )
        read_only_fields = (
            "id", "course_name", "session_number", "start_time", "expiry_time",
            "token_uuid", "qr_code", "is_replicated", "replicated_from", "present_count", "is_active",
        )

    def get_is_active(self, obj):
        if obj.is_replicated:
            return False
        from django.utils import timezone
        return bool(obj.expiry_time and obj.expiry_time > timezone.now())

    def get_token_uuid(self, obj):
        if obj.is_replicated:
            return None
        from django.utils import timezone
        if obj.expiry_time and obj.expiry_time <= timezone.now():
            return None
        from .qr_service import get_or_create_active_token
        token = get_or_create_active_token(obj)
        return str(token.token_uuid) if token else None

    def get_session_number(self, obj):
        if hasattr(obj, "session_number"):
            return obj.session_number
        return AttendanceSession.objects.filter(
            course_id=obj.course_id,
            start_time__lte=obj.start_time
        ).count()

    def get_present_count(self, obj):
        if hasattr(obj, "present_count"):
            return obj.present_count
        return obj.records.count()

    def get_qr_code(self, obj):
        if obj.is_replicated:
            return None
        from django.utils import timezone
        # Do not generate heavy QR images or new DB tokens for expired sessions
        if obj.expiry_time and obj.expiry_time <= timezone.now():
            return None
        from .qr_service import get_session_qr_code
        return get_session_qr_code(obj)

class AttendanceRecordSerializer(serializers.ModelSerializer):
    class Meta:
        model = AttendanceRecord
        fields = ("id", "enrollment", "session", "timestamp", "sync_status")
        read_only_fields = ("id", "enrollment")
