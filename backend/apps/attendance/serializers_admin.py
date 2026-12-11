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
        return AttendanceSession.objects.filter(
            course_id=obj.course_id,
            start_time__lte=obj.start_time
        ).count()
