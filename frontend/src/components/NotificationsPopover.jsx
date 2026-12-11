import { useEffect, useRef } from "react";
import { Bell, AlertTriangle, Info, ShieldCheck, RefreshCw, ChevronRight } from "lucide-react";
import AnimatedPresence from "./ui/AnimatedPresence";
import { SkeletonBlock } from "./ui/Skeleton";

export default function NotificationsPopover({
  open,
  onClose,
  items = [],
  loading = false,
  onRefresh,
  onNavigate,
}) {
  const panelRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e) => {
      if (panelRef.current && !panelRef.current.contains(e.target) && !e.target.closest("[data-notif-trigger]")) {
        onClose();
      }
    };
    const handleEsc = (e) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [open, onClose]);

  const iconForType = (type) => {
    if (type === "warning") return { Icon: AlertTriangle, color: "var(--warning)" };
    if (type === "audit") return { Icon: ShieldCheck, color: "var(--purple)" };
    return { Icon: Info, color: "var(--emerald)" };
  };

  return (
    <AnimatedPresence
      show={open}
      duration={180}
      enterClass="ui-popover-in"
      exitClass="ui-popover-out"
      style={{
        position: "absolute",
        top: "calc(100% + 10px)",
        right: 0,
        zIndex: 300,
        width: "min(360px, calc(100vw - 24px))",
      }}
    >
      <div
        ref={panelRef}
        role="region"
        aria-label="Notifications"
        className="admin-surface"
        style={{
          padding: 0,
          borderRadius: 16,
          boxShadow: "0 18px 48px rgba(15, 23, 42, 0.22)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "14px 16px",
            borderBottom: "1px solid var(--glass-border)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Bell size={15} color="var(--emerald)" />
            <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)" }}>
              Notifications
            </span>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            aria-label="Refresh notifications"
            style={{
              background: "none",
              border: "none",
              color: "var(--text-muted)",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 4,
              fontSize: 11,
              fontFamily: "inherit",
            }}
          >
            <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
        </div>

        <div style={{ maxHeight: 340, overflowY: "auto", padding: 8, display: "flex", flexDirection: "column", gap: 4 }}>
          {loading && items.length === 0 ? (
            <div style={{ padding: 10, display: "flex", flexDirection: "column", gap: 10 }}>
              <SkeletonBlock height={44} />
              <SkeletonBlock height={44} />
            </div>
          ) : items.length === 0 ? (
            <div style={{ padding: "26px 12px", textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>
              You are all caught up — no pending alerts.
            </div>
          ) : (
            items.map((item) => {
              const { Icon, color } = iconForType(item.type);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onNavigate?.(item);
                    onClose();
                  }}
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "10px 10px",
                    borderRadius: 10,
                    border: "1px solid transparent",
                    background: "transparent",
                    cursor: "pointer",
                    textAlign: "left",
                    fontFamily: "inherit",
                    transition: "background 140ms ease",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "rgba(255,255,255,0.05)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "transparent";
                  }}
                >
                  <div
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: 8,
                      background: `${color}18`,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <Icon size={14} color={color} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: "var(--text-primary)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {item.title}
                    </div>
                    {item.subtitle && (
                      <div
                        style={{
                          fontSize: 11,
                          color: "var(--text-muted)",
                          marginTop: 2,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {item.subtitle}
                      </div>
                    )}
                  </div>
                  <ChevronRight size={14} color="var(--text-muted)" />
                </button>
              );
            })
          )}
        </div>
      </div>
    </AnimatedPresence>
  );
}
