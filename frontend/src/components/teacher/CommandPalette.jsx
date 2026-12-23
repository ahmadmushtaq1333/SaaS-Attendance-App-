import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Search, Zap, BookOpen, AlertTriangle, History, BarChart2, Clock, Home, Maximize2, RefreshCw, X
} from "lucide-react";
import AnimatedPresence from "../ui/AnimatedPresence";

export default function CommandPalette({
  open,
  onClose,
  courses = [],
  hasActiveSession = false,
  onNavigateTab,
  onOpenReportsCourse,
  onOpenActivity,
  onZoomQr,
  onForceRotate,
}) {
  const [query, setQuery] = useState("");
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const raf = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [open]);

  const actions = useMemo(() => {
    const items = [
      { id: "nav-overview", label: "Go to Home", hint: "Dashboard overview", icon: Home, run: () => onNavigateTab("overview") },
      { id: "nav-live", label: "Go to Live Session", hint: hasActiveSession ? "Session running" : "QR presenter", icon: Zap, run: () => onNavigateTab("live") },
      { id: "nav-courses", label: "Go to Courses", hint: "Start class", icon: BookOpen, run: () => onNavigateTab("courses") },
      { id: "nav-reports", label: "Go to Reports & Roster", hint: "Exports & clearance", icon: BarChart2, run: () => onNavigateTab("reports", { reportView: "summary" }) },
      { id: "nav-alerts", label: "Open At-Risk Alerts", hint: "Reports · Below 75%", icon: AlertTriangle, run: () => onNavigateTab("reports", { reportView: "alerts" }) },
      { id: "nav-sessions", label: "Open Sessions & Overrides", hint: "Reports · Past classes", icon: History, run: () => onNavigateTab("reports", { reportView: "sessions" }) },
      { id: "nav-activity", label: "Open Activity & Recovery Log", hint: "Audit & restore", icon: Clock, run: () => onOpenActivity?.() },
    ];

    if (hasActiveSession) {
      items.unshift(
        { id: "act-zoom", label: "Open Projector QR Fullscreen", hint: "Shortcut: Q", icon: Maximize2, run: () => onZoomQr?.() },
        { id: "act-rotate", label: "Force Rotate QR Code", hint: "Shortcut: R", icon: RefreshCw, run: () => onForceRotate?.() }
      );
    }

    for (const c of courses) {
      items.push({
        id: `course-rep-${c.id}`,
        label: `Reports: ${c.name}`,
        hint: c.department || c.institution || "Course report",
        icon: BarChart2,
        run: () => onOpenReportsCourse?.(c.id),
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) => it.label.toLowerCase().includes(q) || (it.hint || "").toLowerCase().includes(q)
    );
  }, [courses, hasActiveSession, onNavigateTab, onOpenReportsCourse, onOpenActivity, onZoomQr, onForceRotate, query]);

  return createPortal(
    <AnimatedPresence
      show={open}
      duration={170}
      enterClass="ui-backdrop-in"
      exitClass="ui-backdrop-out"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1300,
        background: "rgba(6, 11, 24, 0.62)",
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        padding: "10vh 16px 16px",
      }}
    >
      <div
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose?.();
        }}
        style={{ width: "100%", display: "flex", justifyContent: "center" }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Quick Command Palette"
          className={open ? "ui-modal-in" : "ui-modal-out"}
          style={{
            width: "100%",
            maxWidth: 520,
            background: "var(--bg-surface)",
            border: "1px solid var(--glass-border)",
            borderRadius: 16,
            boxShadow: "0 24px 64px rgba(0, 0, 0, 0.45)",
            overflow: "hidden",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 16px", borderBottom: "1px solid var(--glass-border)" }}>
            <Search size={16} color="var(--text-muted)" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") onClose?.();
                if (e.key === "Enter" && actions[0]) {
                  actions[0].run();
                  onClose?.();
                }
              }}
              placeholder="Jump to tab, course report, or live action…"
              style={{
                flex: 1,
                border: "none",
                background: "transparent",
                outline: "none",
                color: "var(--text-primary)",
                fontSize: 14,
                fontFamily: "inherit",
              }}
            />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close command palette"
              style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", padding: 4 }}
            >
              <X size={15} />
            </button>
          </div>

          <div style={{ maxHeight: 340, overflowY: "auto", padding: 8, display: "flex", flexDirection: "column", gap: 4 }}>
            {actions.length === 0 ? (
              <div style={{ padding: 24, textAlign: "center", fontSize: 13, color: "var(--text-muted)" }}>
                No matching actions or courses.
              </div>
            ) : (
              actions.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      item.run();
                      onClose?.();
                    }}
                    style={{
                      width: "100%",
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "10px 12px",
                      borderRadius: 10,
                      border: "none",
                      background: "transparent",
                      cursor: "pointer",
                      textAlign: "left",
                      fontFamily: "inherit",
                      color: "var(--text-primary)",
                      transition: "background 120ms ease",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = "var(--glass-a)";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = "transparent";
                    }}
                  >
                    <Icon size={15} color="var(--emerald)" />
                    <span style={{ flex: 1, fontSize: 13.5, fontWeight: 600 }}>{item.label}</span>
                    <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{item.hint}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </AnimatedPresence>,
    document.body
  );
}
