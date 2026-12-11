import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ShieldAlert, X } from "lucide-react";

/**
 * Reusable frosted-glass confirmation dialog with smooth fade-in and fade-out.
 * Replaces native browser window.confirm() and alert() calls.
 */
export default function ConfirmModal({
  open,
  title = "Confirm Action",
  description = "",
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  variant = "danger", // "danger" | "primary"
  loading = false,
  onConfirm,
  onCancel,
}) {
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
    } else if (rendered) {
      setClosing(true);
      const timer = setTimeout(() => {
        setRendered(false);
        setClosing(false);
      }, 200);
      return () => clearTimeout(timer);
    }
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e) => {
      if (e.key === "Escape" && !loading) {
        onCancel?.();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, loading, onCancel]);

  if (!rendered) return null;

  const isDanger = variant === "danger";
  const accentColor = isDanger ? "var(--danger)" : "var(--emerald)";
  const iconBg = isDanger ? "rgba(248, 113, 113, 0.14)" : "rgba(79, 142, 247, 0.14)";
  const Icon = isDanger ? AlertTriangle : ShieldAlert;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      className={closing ? "ui-backdrop-out" : "ui-backdrop-in"}
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onCancel?.();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1200,
        background: "rgba(6, 11, 24, 0.58)",
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        className={closing ? "ui-modal-out" : "ui-modal-in"}
        style={{
          width: "100%",
          maxWidth: 420,
          background: "var(--glass-a)",
          backdropFilter: "blur(24px)",
          WebkitBackdropFilter: "blur(24px)",
          border: "1px solid var(--glass-border)",
          borderRadius: 18,
          padding: 22,
          boxShadow: "0 24px 64px rgba(0, 0, 0, 0.35)",
          display: "flex",
          flexDirection: "column",
          gap: 16,
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 12,
              background: iconBg,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Icon size={20} color={accentColor} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3
              id="confirm-modal-title"
              style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "var(--text-primary)" }}
            >
              {title}
            </h3>
            {description && (
              <p
                style={{
                  margin: "6px 0 0",
                  fontSize: 13,
                  lineHeight: 1.5,
                  color: "var(--text-secondary)",
                  whiteSpace: "pre-line",
                }}
              >
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => !loading && onCancel?.()}
            aria-label="Close modal"
            style={{
              background: "none",
              border: "none",
              color: "var(--text-muted)",
              cursor: loading ? "not-allowed" : "pointer",
              padding: 4,
              borderRadius: 8,
            }}
          >
            <X size={16} />
          </button>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 4 }}>
          <button
            type="button"
            className="btn-secondary"
            onClick={onCancel}
            disabled={loading}
            style={{ padding: "8px 16px", fontSize: 13 }}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={isDanger ? "btn-danger" : "btn-primary"}
            onClick={onConfirm}
            disabled={loading}
            style={{ padding: "8px 18px", fontSize: 13, fontWeight: 600 }}
          >
            {loading ? "Processing…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
