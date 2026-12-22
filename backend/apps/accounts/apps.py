from django.apps import AppConfig


class AccountsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.accounts"

    def ready(self):
        from django.db.models.signals import post_delete, post_save
        from apps.accounts.models import CustomUser
        from shared.cache_utils import invalidate_admin_caches

        def _on_user_change(sender, instance, **kwargs):
            # Uses raw FK column institution_id directly — 0 extra SQL queries
            invalidate_admin_caches(institution_id=instance.institution_id)

        post_save.connect(_on_user_change, sender=CustomUser, dispatch_uid="cache_inv_user_save")
        post_delete.connect(_on_user_change, sender=CustomUser, dispatch_uid="cache_inv_user_del")
