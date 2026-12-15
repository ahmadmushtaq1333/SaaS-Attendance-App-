from django.db.models import Q
from rest_framework import serializers
from apps.attendance.models import AttendanceSession

class SessionAdminSerializer(serializers.ModelSerializer):
    course_name = serializers.CharField(source="course.name", read_only=True)
    present_count = serializers.IntegerField(read_only=True, default=0)
    enrolled_count = serializers.IntegerField(read_only=True, default=0)
    session_number = serializers.SerializerMethodField()

    class Meta:
        model = AttendanceSession
        fields = (
            "id", "course", "course_name", "session_number",
            "start_time", "expiry_time", "is_replicated", "replicated_from",
            "present_count", "enrolled_count",
        )
        read_only_fields = (
            "id", "course_name", "session_number", "start_time",
            "is_replicated", "replicated_from", "present_count", "enrolled_count",
        )

    def get_session_number(self, obj):
        num_map = self.context.get("session_number_map")
        if num_map and obj.id in num_map:
            return num_map[obj.id]
        return AttendanceSession.objects.filter(
            course_id=obj.course_id,
        ).filter(
            Q(start_time__lt=obj.start_time) | Q(start_time=obj.start_time, id__lte=obj.id)
        ).count()
