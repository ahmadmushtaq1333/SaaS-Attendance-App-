import logging

logger = logging.getLogger(__name__)


class AuditLogService:
    @staticmethod
    def log(
        actor,
        action: str,
        target_type: str,
        target_id=None,
        target_label: str = "",
        institution=None,
        metadata: dict | None = None,
    ):
        """Record an immutable audit entry without disrupting caller operations."""
        try:
            from apps.accounts.models.audit import AdminAuditLog

            resolved_inst = institution
            if resolved_inst is None and actor is not None:
                resolved_inst = getattr(actor, "get_institution", None) or getattr(actor, "institution", None)

            return AdminAuditLog.objects.create(
                actor=actor if getattr(actor, "is_authenticated", False) else None,
                institution=resolved_inst,
                action=action,
                target_type=target_type,
                target_id=target_id,
                target_label=(target_label or "")[:255],
                metadata=metadata or {},
            )
        except Exception as exc:
            logger.warning("Failed to record AdminAuditLog (%s): %s", action, exc)
            return None
