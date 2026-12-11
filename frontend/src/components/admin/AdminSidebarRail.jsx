import { useEffect, useRef, useState } from "react";
import {
  LayoutDashboard,
  Building2,
  Users,
  BookOpen,
  Clock,
  BarChart3,
  Settings,
  PanelLeftClose,
  ChevronRight,
  Activity,
  LogOut,
} from "lucide-react";
import AnimatedPresence from "../ui/AnimatedPresence";

const MIN_WIDTH = 200;
const MAX_WIDTH = 320;
const DEFAULT_WIDTH = 236;
const COLLAPSE_DRAG_THRESHOLD = 125;

function formatBadgeCount(val) {
  if (val === undefined || val === null) return null;
  if (val >= 1000) return `${(val / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(val);
}

export default function AdminSidebarRail({
  user,
  activeTab,
  onSelectTab,
  onOpenSettings,
  onLogout,
  counts = {},
}) {
  const [railWidth, setRailWidth] = useState(() => {
    const saved = parseInt(localStorage.getItem("quorum_admin_rail_width") || "", 10);
    return Number.isFinite(saved) && saved >= MIN_WIDTH && saved <= MAX_WIDTH ? saved : DEFAULT_WIDTH;
  });
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem("quorum_admin_rail_collapsed") === "true"
  );
  const [dragging, setDragging] = useState(false);

  const dragStartRef = useRef({ x: 0, width: DEFAULT_WIDTH, fromKnob: false });

  useEffect(() => {
    localStorage.setItem("quorum_admin_rail_width", String(railWidth));
  }, [railWidth]);

  useEffect(() => {
    localStorage.setItem("quorum_admin_rail_collapsed", String(collapsed));
  }, [collapsed]);

  useEffect(() => {
    if (!dragging) return;

    const handleMove = (e) => {
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      if (dragStartRef.current.fromKnob) {
        const delta = clientX - dragStartRef.current.x;
        if (delta > 36) {
          setCollapsed(false);
          setRailWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, delta + 150)));
        }
        return;
      }

      const nextWidth = dragStartRef.current.width + (clientX - dragStartRef.current.x);
      if (nextWidth < COLLAPSE_DRAG_THRESHOLD) {
        setCollapsed(true);
      } else {
        setCollapsed(false);
        setRailWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, nextWidth)));
      }
    };

    const handleUp = () => {
      setDragging(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    window.addEventListener("touchmove", handleMove, { passive: true });
    window.addEventListener("touchend", handleUp);

    return () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      window.removeEventListener("touchmove", handleMove);
      window.removeEventListener("touchend", handleUp);
    };
  }, [dragging]);

  const startResizeDrag = (e, fromKnob = false) => {
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    dragStartRef.current = { x: clientX, width: railWidth, fromKnob };
    setDragging(true);
  };

  const navItems = [
    { id: "overview", label: "Overview", Icon: LayoutDashboard },
    { id: "institutions", label: "Institutions", Icon: Building2, count: counts.institutions },
    { id: "users", label: "Users", Icon: Users, count: counts.total_users },
    { id: "courses", label: "Courses", Icon: BookOpen, count: counts.courses },
    { id: "sessions", label: "Live Sessions", Icon: Clock, count: counts.active_sessions },
    { id: "reports", label: "Reports", Icon: BarChart3 },
  ];

  const nameToDisplay = user?.full_name || user?.email?.split("@")[0] || "Quorum Admin";
  const initials = nameToDisplay.slice(0, 2).toUpperCase();

  return (
    <>
      <AnimatedPresence
        show={collapsed}
        duration={180}
        enterClass="ui-knob-in"
        exitClass="ui-knob-out"
        style={{ position: "fixed", left: 0, top: "50%", zIndex: 60 }}
      >
        <button
          type="button"
          className="admin-edge-knob"
          onClick={() => setCollapsed(false)}
          onMouseDown={(e) => startResizeDrag(e, true)}
          aria-label="Expand navigation sidebar"
          title="Click or drag right to open sidebar"
        >
          <span className="admin-edge-knob-grip" />
          <ChevronRight size={15} color="var(--emerald)" />
        </button>
      </AnimatedPresence>

      {/* Layout spacer matching fixed full-height left rail */}
      <div
        aria-hidden="true"
        className={`admin-rail-spacer ${dragging ? "" : "is-animating"}`}
        style={{ width: collapsed ? 0 : railWidth }}
      />

      <aside
        aria-label="Admin sidebar"
        className={`admin-rail-wrapper ${dragging ? "" : "is-animating"}`}
        style={{
          width: collapsed ? 0 : railWidth,
          opacity: collapsed ? 0 : 1,
          pointerEvents: collapsed ? "none" : "auto",
          overflow: collapsed ? "hidden" : "visible",
        }}
      >
        <div className="admin-rail" style={{ width: railWidth, minWidth: railWidth }}>
          {/* Brand Header */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding: "2px 4px 18px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}>
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  background: "linear-gradient(135deg, #3B82F6, #2563EB)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  boxShadow: "0 4px 16px rgba(37, 99, 235, 0.38)",
                  flexShrink: 0,
                }}
              >
                <Activity size={17} color="#FFFFFF" strokeWidth={2.5} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 16, fontWeight: 800, color: "#FFFFFF", letterSpacing: -0.3 }}>
                  Quorum
                </div>
                <div
                  style={{
                    fontSize: 11,
                    color: "rgba(191, 219, 254, 0.65)",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  University Attendance
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-label="Collapse sidebar into edge knob"
              title="Collapse sidebar"
              style={{
                background: "rgba(255,255,255,0.06)",
                border: "1px solid rgba(191, 219, 254, 0.16)",
                color: "rgba(226, 232, 240, 0.8)",
                borderRadius: 8,
                padding: 5,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <PanelLeftClose size={14} />
            </button>
          </div>

          {/* Primary Nav Items (Always crisp high-contrast on light navy rail) */}
          <nav className="admin-nav-list" style={{ flex: 1, gap: 4 }}>
            {navItems.map(({ id, label, Icon, count }) => {
              const active = activeTab === id;
              const badge = formatBadgeCount(count);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSelectTab(id)}
                  aria-current={active ? "page" : undefined}
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    gap: 11,
                    padding: "10px 12px",
                    borderRadius: 10,
                    cursor: "pointer",
                    border: active ? "1px solid rgba(96, 165, 250, 0.42)" : "1px solid transparent",
                    background: active
                      ? "linear-gradient(90deg, rgba(59, 130, 246, 0.34) 0%, rgba(59, 130, 246, 0.14) 100%)"
                      : "transparent",
                    color: active ? "#FFFFFF" : "rgba(219, 234, 254, 0.72)",
                    fontFamily: "inherit",
                    fontSize: 13.5,
                    fontWeight: active ? 600 : 500,
                    textAlign: "left",
                    position: "relative",
                    transition: "background 140ms ease, border-color 140ms ease, color 140ms ease",
                  }}
                  onMouseEnter={(e) => {
                    if (!active) {
                      e.currentTarget.style.background = "rgba(255,255,255,0.06)";
                      e.currentTarget.style.color = "#FFFFFF";
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!active) {
                      e.currentTarget.style.background = "transparent";
                      e.currentTarget.style.color = "rgba(219, 234, 254, 0.72)";
                    }
                  }}
                >
                  {active && (
                    <span
                      style={{
                        position: "absolute",
                        left: -1,
                        top: 6,
                        bottom: 6,
                        width: 3,
                        borderRadius: "0 3px 3px 0",
                        background: "#60A5FA",
                        boxShadow: "0 0 10px rgba(96, 165, 250, 0.75)",
                      }}
                    />
                  )}
                  <Icon
                    size={16}
                    color={active ? "#93C5FD" : "rgba(191, 219, 254, 0.6)"}
                    style={{ flexShrink: 0 }}
                  />
                  <span style={{ flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {label}
                  </span>
                  {badge !== null && (
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        minWidth: 24,
                        height: 20,
                        padding: "0 7px",
                        borderRadius: 99,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        background: active ? "rgba(96, 165, 250, 0.35)" : "rgba(255,255,255,0.08)",
                        color: active ? "#FFFFFF" : "rgba(219, 234, 254, 0.78)",
                      }}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}

            <button
              type="button"
              onClick={onOpenSettings}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: 11,
                padding: "10px 12px",
                borderRadius: 10,
                cursor: "pointer",
                border: "1px solid transparent",
                background: "transparent",
                color: "rgba(219, 234, 254, 0.72)",
                fontFamily: "inherit",
                fontSize: 13.5,
                fontWeight: 500,
                textAlign: "left",
                marginTop: 4,
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "rgba(255,255,255,0.06)";
                e.currentTarget.style.color = "#FFFFFF";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "transparent";
                e.currentTarget.style.color = "rgba(219, 234, 254, 0.72)";
              }}
            >
              <Settings size={16} color="rgba(191, 219, 254, 0.6)" />
              <span>Settings</span>
            </button>
          </nav>

          {/* Bottom Pinned Admin Card */}
          <div
            style={{
              marginTop: "auto",
              padding: "10px 12px",
              borderRadius: 12,
              background: "rgba(255,255,255,0.06)",
              border: "1px solid rgba(191, 219, 254, 0.14)",
              display: "flex",
              alignItems: "center",
              gap: 10,
            }}
          >
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: "50%",
                background: "linear-gradient(135deg, #3B82F6, #6366F1)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontWeight: 700,
                fontSize: 12,
                color: "#fff",
                flexShrink: 0,
              }}
            >
              {initials}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: "#FFFFFF",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {nameToDisplay}
              </div>
              <div style={{ fontSize: 11, color: "rgba(191, 219, 254, 0.68)" }}>
                {user?.is_superuser ? "System Admin" : user?.institution_name || "Institution Admin"}
              </div>
            </div>
            <button
              type="button"
              onClick={onLogout}
              title="Sign Out"
              aria-label="Sign out"
              style={{
                background: "none",
                border: "none",
                color: "rgba(219, 234, 254, 0.72)",
                cursor: "pointer",
                padding: 5,
                borderRadius: 8,
                display: "flex",
                alignItems: "center",
              }}
            >
              <LogOut size={15} />
            </button>
          </div>
        </div>

        {/* Draggable Splitter */}
        {!collapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar width"
            aria-valuemin={MIN_WIDTH}
            aria-valuemax={MAX_WIDTH}
            aria-valuenow={railWidth}
            tabIndex={0}
            title="Drag to resize sidebar (double-click to reset)"
            className={`admin-splitter ${dragging ? "dragging" : ""}`}
            onMouseDown={(e) => startResizeDrag(e, false)}
            onTouchStart={(e) => startResizeDrag(e, false)}
            onDoubleClick={() => setRailWidth(DEFAULT_WIDTH)}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") setRailWidth((w) => Math.max(MIN_WIDTH, w - 16));
              if (e.key === "ArrowRight") setRailWidth((w) => Math.min(MAX_WIDTH, w + 16));
            }}
          />
        )}
      </aside>
    </>
  );
}
