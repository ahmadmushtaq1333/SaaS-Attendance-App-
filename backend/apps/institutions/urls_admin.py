from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views_admin import (
    AdminInstitutionViewSet,
    AdminDepartmentViewSet,
    AdminSemesterViewSet,
    AdminSectionViewSet
)
from .views_promotion import (
    BatchPromotionListView,
    BatchPromotionPreviewView,
    BatchPromotionExecuteView,
    BatchPromotionRollbackView,
)

router = DefaultRouter()
router.register("institutions", AdminInstitutionViewSet, basename="admin-institutions")
router.register("departments", AdminDepartmentViewSet, basename="admin-departments")
router.register("semesters", AdminSemesterViewSet, basename="admin-semesters")
router.register("sections", AdminSectionViewSet, basename="admin-sections")

urlpatterns = [
    path("promotions/", BatchPromotionListView.as_view(), name="admin-promotions-list"),
    path("promotions/preview/", BatchPromotionPreviewView.as_view(), name="admin-promotions-preview"),
    path("promotions/execute/", BatchPromotionExecuteView.as_view(), name="admin-promotions-execute"),
    path("promotions/<int:pk>/rollback/", BatchPromotionRollbackView.as_view(), name="admin-promotions-rollback"),
    path("", include(router.urls)),
]
