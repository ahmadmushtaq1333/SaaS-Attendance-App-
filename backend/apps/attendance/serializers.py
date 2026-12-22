from django.db.models import Q
from rest_framework import serializers
from .models import AttendanceSession, QRToken, AttendanceRecord
from apps.courses.models import Course


class CourseSerializer(serializers.ModelSerializer):
    class Meta:
        model = Course
        fields = ("id", "name", "institution")

class AttendanceSessionSerializer(serializers.ModelSerializer):
    token_uuid = serializers.SerializerMethodField()
    scan_url = serializers.SerializerMethodField()
    qr_code = serializers.SerializerMethodField()
    session_number = serializers.SerializerMethodField()
    course_name = serializers.CharField(source="course.name", read_only=True)
    present_count = serializers.SerializerMethodField()
    is_active = serializers.SerializerMethodField()

    class Meta:
        model = AttendanceSession
        fields = (
            "id", "course", "course_name", "session_number", "topic", "is_paused",
            "start_time", "expiry_time", "token_uuid", "scan_url", "qr_code",
            "is_replicated", "replicated_from", "present_count", "is_active",
        )
        read_only_fields = (
            "id", "course_name", "session_number", "start_time", "expiry_time",
            "token_uuid", "scan_url", "qr_code", "is_replicated", "replicated_from", "present_count", "is_active",
        )

    def get_is_active(self, obj):
        if obj.is_replicated or obj.deleted_at is not None:
            return False
        from django.utils import timezone
        return bool(obj.expiry_time and obj.expiry_time > timezone.now())

    def _resolve_active_token(self, obj):
        if obj.is_replicated or obj.is_paused or obj.deleted_at is not None:
            return None
        from django.utils import timezone
        if obj.expiry_time and obj.expiry_time <= timezone.now():
            return None
        cache_attr = "_resolved_active_qr_token"
        if not hasattr(obj, cache_attr):
            from .qr_service import get_or_create_active_token
            setattr(obj, cache_attr, get_or_create_active_token(obj))
        return getattr(obj, cache_attr)

    def get_token_uuid(self, obj):
        token = self._resolve_active_token(obj)
        return str(token.token_uuid) if token else None

    def get_scan_url(self, obj):
        token = self._resolve_active_token(obj)
        if not token:
            return None
        from .qr_service import build_qr_scan_url
        return build_qr_scan_url(str(token.token_uuid))

    def get_session_number(self, obj):
        if hasattr(obj, "session_number"):
            return obj.session_number
        return AttendanceSession.objects.filter(
            course_id=obj.course_id,
        ).filter(
            Q(start_time__lt=obj.start_time) | Q(start_time=obj.start_time, id__lte=obj.id)
        ).count()

    def get_present_count(self, obj):
        if hasattr(obj, "present_count"):
            return obj.present_count
        return obj.records.count()

    def get_qr_code(self, obj):
        # Omit server-side base64 PNG rendering when client renders QR locally on <canvas>
        if self.context.get("lightweight"):
            return None
        token = self._resolve_active_token(obj)
        if not token:
            return None
        from .qr_service import generate_qr_data_uri
        return generate_qr_data_uri(token.token_uuid)


class AttendanceSessionListSerializer(serializers.ModelSerializer):
    """Lightweight session serializer for history/list views (no PNG QR rendering)."""

    token_uuid = serializers.SerializerMethodField()
    scan_url = serializers.SerializerMethodField()
    qr_code = serializers.SerializerMethodField()
    session_number = serializers.SerializerMethodField()
    course_name = serializers.CharField(source="course.name", read_only=True)
    present_count = serializers.SerializerMethodField()
    enrolled_count = serializers.SerializerMethodField()
    is_active = serializers.SerializerMethodField()

    class Meta:
        model = AttendanceSession
        fields = (
            "id", "course", "course_name", "session_number", "topic", "is_paused",
            "start_time", "expiry_time", "token_uuid", "scan_url", "qr_code",
            "is_replicated", "replicated_from",
            "present_count", "enrolled_count", "is_active",
        )

    def get_is_active(self, obj):
        if obj.is_replicated or obj.deleted_at is not None:
            return False
        from django.utils import timezone
        return bool(obj.expiry_time and obj.expiry_time > timezone.now())

    def _resolve_active_token(self, obj):
        if obj.is_replicated or obj.is_paused or obj.deleted_at is not None:
            return None
        from django.utils import timezone
        if obj.expiry_time and obj.expiry_time <= timezone.now():
            return None
        cache_attr = "_resolved_active_qr_token"
        if not hasattr(obj, cache_attr):
            from .qr_service import get_or_create_active_token
            setattr(obj, cache_attr, get_or_create_active_token(obj))
        return getattr(obj, cache_attr)

    def get_token_uuid(self, obj):
        token = self._resolve_active_token(obj)
        return str(token.token_uuid) if token else None

    def get_scan_url(self, obj):
        token = self._resolve_active_token(obj)
        if not token:
            return None
        from .qr_service import build_qr_scan_url
        return build_qr_scan_url(str(token.token_uuid))

    def get_qr_code(self, obj):
        # Omit server-side PNG rendering in list payloads; clients render QR from token_uuid.
        return None

    def get_session_number(self, obj):
        if hasattr(obj, "session_number"):
            return obj.session_number
        num_map = self.context.get("session_number_map")
        if num_map and obj.id in num_map:
            return num_map[obj.id]
        return AttendanceSession.objects.filter(
            course_id=obj.course_id,
        ).filter(
            Q(start_time__lt=obj.start_time) | Q(start_time=obj.start_time, id__lte=obj.id)
        ).count()

    def get_present_count(self, obj):
        if hasattr(obj, "present_count"):
            return obj.present_count
        return obj.records.count()

    def get_enrolled_count(self, obj):
        if hasattr(obj, "enrolled_count"):
            return obj.enrolled_count
        enrolled_map = self.context.get("enrolled_count_map")
        if enrolled_map is not None:
            return enrolled_map.get(obj.course_id, 0)
        return obj.course.enrollments.count()

class AttendanceRecordSerializer(serializers.ModelSerializer):
    class Meta:
        model = AttendanceRecord
        fields = ("id", "enrollment", "session", "timestamp", "sync_status")
        read_only_fields = ("id", "enrollment")
