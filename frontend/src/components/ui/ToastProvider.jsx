import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { CheckCircle, AlertCircle, Info, X } from "lucide-react";

const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const removeToast = useCallback((id) => {
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, closing: true } : t)));
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 180);
  }, []);

  const pushToast = useCallback(
    (message, type = "info", duration = 3400, action = null) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, type, action, closing: false }]);
      if (duration > 0) {
        setTimeout(() => removeToast(id), duration);
      }
      return id;
    },
    [removeToast]
  );

  const api = useMemo(
    () => ({
      show: pushToast,
      success: (msg, duration, action) => pushToast(msg, "success", duration, action),
      error: (msg, duration, action) => pushToast(msg, "error", duration, action),
      info: (msg, duration, action) => pushToast(msg, "info", duration, action),
    }),
    [pushToast]
  );

  const typeConfig = {
    success: { icon: CheckCircle, color: "var(--emerald)", border: "rgba(79, 142, 247, 0.35)" },
    error: { icon: AlertCircle, color: "var(--danger)", border: "rgba(248, 113, 113, 0.35)" },
    info: { icon: Info, color: "var(--cyan)", border: "rgba(129, 140, 248, 0.35)" },
  };

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        style={{
          position: "fixed",
          bottom: 24,
          right: 24,
          zIndex: 9999,
          display: "flex",
          flexDirection: "column",
          gap: 10,
          maxWidth: "min(380px, calc(100vw - 32px))",
          pointerEvents: "none",
        }}
      >
        {toasts.map((t) => {
          const cfg = typeConfig[t.type] || typeConfig.info;
          const Icon = cfg.icon;
          return (
            <div
              key={t.id}
              className={t.closing ? "ui-fade-out" : "ui-fade-in"}
              style={{
                pointerEvents: "auto",
                background: "var(--glass-a)",
                backdropFilter: "blur(18px)",
                WebkitBackdropFilter: "blur(18px)",
                border: `1px solid ${cfg.border}`,
                padding: "12px 16px",
                borderRadius: 12,
                display: "flex",
                alignItems: "center",
                gap: 10,
                boxShadow: "0 14px 36px rgba(0, 0, 0, 0.35)",
              }}
            >
              <Icon size={18} color={cfg.color} style={{ flexShrink: 0 }} />
              <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-primary)", flex: 1 }}>
                {t.message}
              </span>
              {t.action?.label && (
                <button
                  type="button"
                  onClick={() => {
                    t.action.onClick?.();
                    removeToast(t.id);
                  }}
                  style={{
                    background: "var(--emerald-dim)",
                    border: "1px solid rgba(79, 142, 247, 0.35)",
                    color: "var(--emerald)",
                    fontSize: 12,
                    fontWeight: 700,
                    padding: "4px 10px",
                    borderRadius: 7,
                    cursor: "pointer",
                    fontFamily: "inherit",
                    whiteSpace: "nowrap",
                  }}
                >
                  {t.action.label}
                </button>
              )}
              <button
                type="button"
                onClick={() => removeToast(t.id)}
                aria-label="Dismiss notification"
                style={{
                  background: "none",
                  border: "none",
                  color: "var(--text-muted)",
                  cursor: "pointer",
                  padding: 4,
                  display: "flex",
                  borderRadius: 6,
                }}
              >
                <X size={14} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      show: () => {},
      success: () => {},
      error: () => {},
      info: () => {},
    };
  }
  return ctx;
}
