from rest_framework import serializers, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import IsAdminUser
from apps.institutions.models import BatchPromotion
from apps.institutions.services.promotion_service import (
    PromotionConflictError,
    build_promotion_preview,
    execute_batch_promotion,
    rollback_batch_promotion,
)
from shared.admin_scoping import scope_for_admin


class BatchPromotionSerializer(serializers.ModelSerializer):
    institution_name = serializers.CharField(source="institution.name", read_only=True)
    department_name = serializers.CharField(source="department.name", read_only=True)
    promoted_by_name = serializers.SerializerMethodField()
    rolled_back_by_name = serializers.SerializerMethodField()

    class Meta:
        model = BatchPromotion
        fields = [
            "id",
            "institution",
            "institution_name",
            "department",
            "department_name",
            "source_semester",
            "source_semester_label",
            "target_semester",
            "target_semester_label",
            "is_graduation",
            "promoted_by",
            "promoted_by_name",
            "status",
            "rolled_back_at",
            "rolled_back_by",
            "rolled_back_by_name",
            "student_count",
            "archived_enrollments_count",
            "created_enrollments_count",
            "unassigned_instructors_count",
            "section_mapping",
            "unassigned_instructors",
            "student_message",
            "notes",
            "created_at",
        ]

    def get_promoted_by_name(self, obj):
        if not obj.promoted_by:
            return "System"
        return obj.promoted_by.full_name or obj.promoted_by.email

    def get_rolled_back_by_name(self, obj):
        if not obj.rolled_back_by:
            return None
        return obj.rolled_back_by.full_name or obj.rolled_back_by.email


class BatchPromotionListView(APIView):
    permission_classes = [IsAuthenticated, IsAdminUser]

    def get(self, request):
        qs = BatchPromotion.objects.select_related(
            "institution",
            "department",
            "promoted_by",
            "rolled_back_by",
        ).all()
        qs = scope_for_admin(request.user, qs)

        dept_id = request.query_params.get("department")
        if dept_id:
            qs = qs.filter(department_id=dept_id)
        inst_id = request.query_params.get("institution")
        if inst_id:
            qs = qs.filter(institution_id=inst_id)

        limit = min(max(int(request.query_params.get("limit", 50)), 1), 200)
        serializer = BatchPromotionSerializer(qs[:limit], many=True)
        return Response({"results": serializer.data, "count": qs.count()})


class BatchPromotionPreviewView(APIView):
    permission_classes = [IsAuthenticated, IsAdminUser]

    def post(self, request):
        data = request.data or {}
        preview = build_promotion_preview(
            request.user,
            source_semester_id=data.get("source_semester_id"),
            is_graduation=bool(data.get("is_graduation", False)),
            target_semester_id=data.get("target_semester_id"),
            new_target_semester_number=data.get("new_target_semester_number"),
            excluded_student_ids=data.get("excluded_student_ids"),
        )
        return Response(preview, status=status.HTTP_200_OK)


class BatchPromotionExecuteView(APIView):
    permission_classes = [IsAuthenticated, IsAdminUser]

    def post(self, request):
        data = request.data or {}
        try:
            promotion = execute_batch_promotion(
                request.user,
                source_semester_id=data.get("source_semester_id"),
                is_graduation=bool(data.get("is_graduation", False)),
                target_semester_id=data.get("target_semester_id"),
                new_target_semester_number=data.get("new_target_semester_number"),
                excluded_student_ids=data.get("excluded_student_ids"),
                section_course_ids=data.get("section_course_ids"),
                confirm_collision=bool(data.get("confirm_collision", False)),
                student_message=data.get("student_message"),
                notes=data.get("notes"),
            )
        except PromotionConflictError as exc:
            return Response(
                {"detail": exc.detail, "code": exc.code, **exc.extra},
                status=status.HTTP_409_CONFLICT,
            )

        return Response(
            BatchPromotionSerializer(promotion).data,
            status=status.HTTP_201_CREATED,
        )


class BatchPromotionRollbackView(APIView):
    permission_classes = [IsAuthenticated, IsAdminUser]

    def post(self, request, pk):
        promotion = (
            BatchPromotion.objects.select_related(
                "institution",
                "department",
                "promoted_by",
                "rolled_back_by",
            )
            .filter(pk=pk)
            .first()
        )
        if not promotion:
            return Response(
                {"detail": "Promotion record not found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        force = bool((request.data or {}).get("force", False))
        try:
            updated = rollback_batch_promotion(promotion, request.user, force=force)
        except PromotionConflictError as exc:
            return Response(
                {"detail": exc.detail, "code": exc.code, **exc.extra},
                status=status.HTTP_409_CONFLICT,
            )

        return Response(BatchPromotionSerializer(updated).data, status=status.HTTP_200_OK)
