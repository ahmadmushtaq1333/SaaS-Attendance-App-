import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Clock, X } from "lucide-react";
import AnimatedPresence from "../ui/AnimatedPresence";
import ActivityTab from "../../pages/teacher/ActivityTab";

/**
 * Slide-over Activity & Recovery Log drawer triggered from the top-bar clock icon
 * or Command Palette, keeping the main teacher navigation uncluttered (4 tabs).
 */
export default function ActivityDrawer({ open, onClose, onSessionRestored }) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatedPresence
      show={Boolean(open)}
      duration={200}
      enterClass="ui-backdrop-in"
      exitClass="ui-backdrop-out"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1180,
        background: "rgba(6, 11, 24, 0.56)",
        display: "flex",
        justifyContent: "flex-end",
      }}
    >
      <div
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose?.();
        }}
        style={{ width: "100%", height: "100%", display: "flex", justifyContent: "flex-end" }}
      >
        <aside
          role="dialog"
          aria-modal="true"
          aria-label="Activity and Recovery Log"
          className={open ? "ui-drawer-in" : "ui-drawer-out"}
          style={{
            width: "min(480px, 100vw)",
            height: "100%",
            background: "var(--bg-surface)",
            borderLeft: "1px solid var(--glass-border)",
            padding: "20px 22px",
            display: "flex",
            flexDirection: "column",
            gap: 16,
            overflowY: "auto",
            boxShadow: "-18px 0 54px rgba(0, 0, 0, 0.36)",
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}>
              <div
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 11,
                  background: "var(--emerald-dim)",
                  border: "1px solid var(--tier-safe-border)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Clock size={18} color="var(--emerald)" />
              </div>
              <div style={{ minWidth: 0 }}>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: "var(--text-primary)" }}>
                  Activity &amp; Recovery Log
                </h2>
                <p className="text-meta" style={{ margin: "2px 0 0", fontSize: 12 }}>
                  Recent overrides, notices, and deleted session recovery
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close activity log"
              className="btn-secondary"
              style={{ padding: 7, minHeight: 34, flexShrink: 0 }}
            >
              <X size={15} />
            </button>
          </div>

          <ActivityTab embedded onSessionRestored={onSessionRestored} />
        </aside>
      </div>
    </AnimatedPresence>,
    document.body
  );
}
