import { useState } from "react";
import {
  UserPlus,
  FileSpreadsheet,
  BarChart3,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Users,
  Building2,
  BookOpen,
  ChevronRight,
  Activity,
  ShieldCheck,
} from "lucide-react";
import { SkeletonKpiRow, SkeletonBlock } from "../ui/Skeleton";

function formatRelativeTime(isoStr) {
  if (!isoStr) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoStr).getTime()) / 1000));
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export default function AdminOverviewPanel({ stats, loading, onRefresh, onNavigate }) {
  const [hoveredIdx, setHoveredIdx] = useState(null);

  const counts = stats?.counts || {};
  const activity = stats?.activity_7d || [];
  const deptHealth = stats?.department_health || [];
  const liveSessions = stats?.live_sessions || [];
  const attention = stats?.needs_attention || {};
  const recentLogs = stats?.recent_activity || [];

  // Build SVG path for 7-day attendance area chart
  const chartW = 560;
  const chartH = 165;
  const padX = 24;
  const padY = 20;
  const plotW = chartW - padX * 2;
  const plotH = chartH - padY * 2;

  const points = activity.map((d, i) => {
    const x = activity.length > 1 ? padX + (i / (activity.length - 1)) * plotW : chartW / 2;
    const rate = Math.min(100, Math.max(0, Number(d.attendance_rate) || 0));
    const y = padY + plotH - (rate / 100) * plotH;
    return { x, y, ...d };
  });

  const linePath =
    points.length > 1
      ? points.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")
      : "";
  const areaPath =
    points.length > 1
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)},${chartH - padY} L ${points[0].x.toFixed(1)},${chartH - padY} Z`
      : "";

  const activePoint = hoveredIdx !== null ? points[hoveredIdx] : null;

  // Build Needs Attention items with strict status-matched icons and NO "Idle" noise
  const attentionRows = [
    {
      title: `${attention.unverified_users ?? 0} Unverified Student${attention.unverified_users === 1 ? "" : "s"}`,
      isIssue: (attention.unverified_users ?? 0) > 0,
      badge: (attention.unverified_users ?? 0) > 0 ? "Pending Review" : "All Clear",
      badgeStyle:
        (attention.unverified_users ?? 0) > 0
          ? { bg: "rgba(217, 119, 6, 0.12)", color: "#D97706", border: "rgba(217, 119, 6, 0.25)" }
          : { bg: "rgba(16, 185, 129, 0.12)", color: "#10B981", border: "rgba(16, 185, 129, 0.25)" },
      Icon: (attention.unverified_users ?? 0) > 0 ? AlertTriangle : CheckCircle2,
      iconColor: (attention.unverified_users ?? 0) > 0 ? "#D97706" : "#10B981",
      onClick: () => onNavigate("users", { filterUnverified: true }),
    },
    ...(attention.active_sessions > 0
      ? [
          {
            title: `${attention.active_sessions} Active QR Session${attention.active_sessions === 1 ? "" : "s"}`,
            isIssue: false,
            badge: "Live Now",
            badgeStyle: { bg: "rgba(37, 99, 235, 0.12)", color: "var(--emerald)", border: "rgba(37, 99, 235, 0.25)" },
            Icon: Activity,
            iconColor: "var(--emerald)",
            onClick: () => onNavigate("sessions"),
          },
        ]
      : []),
    {
      title: `${attention.at_risk_students ?? 0} Student${attention.at_risk_students === 1 ? "" : "s"} Below 75%`,
      isIssue: (attention.at_risk_students ?? 0) > 0,
      badge: (attention.at_risk_students ?? 0) > 0 ? "At Risk" : "All Clear",
      badgeStyle:
        (attention.at_risk_students ?? 0) > 0
          ? { bg: "rgba(220, 38, 38, 0.12)", color: "#EF4444", border: "rgba(220, 38, 38, 0.25)" }
          : { bg: "rgba(16, 185, 129, 0.12)", color: "#10B981", border: "rgba(16, 185, 129, 0.25)" },
      Icon: (attention.at_risk_students ?? 0) > 0 ? AlertTriangle : CheckCircle2,
      iconColor: (attention.at_risk_students ?? 0) > 0 ? "#EF4444" : "#10B981",
      onClick: () => onNavigate("reports"),
    },
  ];

  // KPI palette: Blue, Indigo, Violet, Amber
  const kpiCards = [
    {
      label: "TOTAL USERS",
      value: counts.total_users ?? 0,
      sub: `${counts.active_users ?? 0} active (${counts.active_pct ?? 0}%)`,
      Icon: Users,
      color: "#2563EB",
      onClick: () => onNavigate("users"),
    },
    {
      label: "INSTITUTIONS",
      value: counts.institutions ?? 0,
      sub: `${counts.teachers ?? 0} faculty · ${counts.students ?? 0} students`,
      Icon: Building2,
      color: "#4F46E5",
      onClick: () => onNavigate("institutions"),
    },
    {
      label: "ACADEMIC COURSES",
      value: counts.courses ?? 0,
      sub: `${deptHealth.length} active department${deptHealth.length === 1 ? "" : "s"}`,
      Icon: BookOpen,
      color: "#7C3AED",
      onClick: () => onNavigate("courses"),
    },
    {
      label: "LIVE SESSIONS",
      value: counts.active_sessions ?? 0,
      sub: counts.active_sessions > 0 ? "Active QR check-ins running" : "No active QR windows",
      Icon: Clock,
      color: "#D97706",
      onClick: () => onNavigate("sessions"),
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Quick Action Pills + Refresh */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => onNavigate("users", { subTab: "add" })}
            style={{ padding: "7px 13px", fontSize: 12.5, borderRadius: 10 }}
          >
            <UserPlus size={14} color="var(--emerald)" /> Register User
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => onNavigate("users", { subTab: "import" })}
            style={{ padding: "7px 13px", fontSize: 12.5, borderRadius: 10 }}
          >
            <FileSpreadsheet size={14} color="var(--cyan)" /> Import Excel
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => onNavigate("reports")}
            style={{ padding: "7px 13px", fontSize: 12.5, borderRadius: 10 }}
          >
            <BarChart3 size={14} color="var(--emerald)" /> View Reports
          </button>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="btn-secondary"
          style={{ padding: "7px 13px", fontSize: 12, borderRadius: 10 }}
        >
          <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {/* KPI Cards (Blue, Indigo, Violet, Amber icons on glassmorphism cards) */}
      {loading && !stats ? (
        <SkeletonKpiRow count={4} />
      ) : (
        <div className="admin-kpi-grid">
          {kpiCards.map((card) => (
            <button
              key={card.label}
              type="button"
              onClick={card.onClick}
              className="admin-glass-card"
              style={{
                padding: "18px 18px",
                textAlign: "left",
                cursor: "pointer",
                fontFamily: "inherit",
                display: "flex",
                flexDirection: "column",
                gap: 6,
                transition: "transform 160ms ease, border-color 160ms ease, box-shadow 160ms ease",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = "translateY(-2px)";
                e.currentTarget.style.borderColor = card.color;
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = "none";
                e.currentTarget.style.borderColor = "";
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 10,
                    background: `${card.color}18`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <card.Icon size={17} color={card.color} />
                </div>
                <ChevronRight size={14} color="var(--text-muted)" />
              </div>
              <div style={{ fontSize: 28, fontWeight: 800, color: "var(--text-primary)", marginTop: 4, lineHeight: 1.1 }}>
                {card.value}
              </div>
              <div style={{ fontSize: 11, fontWeight: 700, color: card.color, letterSpacing: "0.7px", marginTop: 2 }}>
                {card.label}
              </div>
              <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{card.sub}</div>
            </button>
          ))}
        </div>
      )}

      {/* Middle Bento Row: 7-Day Activity + Needs Attention */}
      <div className="overview-mid-grid">
        <div className="admin-surface" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 700, color: "var(--text-primary)" }}>
                7-Day Attendance &amp; Session Activity
              </h2>
              <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--text-muted)" }}>
                Daily check-in rate across scheduled sessions
              </p>
            </div>
            <span
              style={{
                fontSize: 12,
                fontWeight: 700,
                padding: "4px 11px",
                borderRadius: 99,
                background: "rgba(37, 99, 235, 0.12)",
                color: "var(--emerald)",
                border: "1px solid rgba(37, 99, 235, 0.25)",
              }}
            >
              {stats?.overall_rate_7d ?? 0}% 7d Avg
            </span>
          </div>

          {loading && !stats ? (
            <SkeletonBlock height={175} radius={12} />
          ) : (
            <div style={{ position: "relative" }}>
              {activePoint && (
                <div
                  className="ui-fade-in"
                  style={{
                    position: "absolute",
                    top: 6,
                    right: 8,
                    background: "var(--glass-a)",
                    backdropFilter: "blur(12px)",
                    border: "1px solid var(--glass-border)",
                    borderRadius: 10,
                    padding: "6px 10px",
                    fontSize: 12,
                    color: "var(--text-primary)",
                    boxShadow: "0 8px 24px rgba(0,0,0,0.16)",
                    pointerEvents: "none",
                    zIndex: 2,
                  }}
                >
                  <strong>{activePoint.label}</strong> ({activePoint.date}):{" "}
                  <span style={{ color: "var(--emerald)", fontWeight: 700 }}>
                    {activePoint.attendance_rate}%
                  </span>{" "}
                  · {activePoint.scans_count} scans ({activePoint.sessions_count} sessions)
                </div>
              )}

              <svg viewBox={`0 0 ${chartW} ${chartH}`} style={{ width: "100%", height: "auto", maxHeight: 195, display: "block", overflow: "visible" }}>
                <defs>
                  <linearGradient id="overviewAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#2563EB" stopOpacity="0.30" />
                    <stop offset="100%" stopColor="#2563EB" stopOpacity="0.02" />
                  </linearGradient>
                </defs>

                {[25, 50, 75, 100].map((tick) => {
                  const y = padY + plotH - (tick / 100) * plotH;
                  return (
                    <line
                      key={tick}
                      x1={padX}
                      x2={chartW - padX}
                      y1={y}
                      y2={y}
                      stroke="rgba(148, 163, 184, 0.18)"
                      strokeDasharray="4 4"
                    />
                  );
                })}

                {areaPath && <path d={areaPath} fill="url(#overviewAreaGrad)" />}
                {linePath && (
                  <path
                    d={linePath}
                    fill="none"
                    stroke="var(--emerald)"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                {points.map((p, idx) => (
                  <g
                    key={p.date}
                    style={{ cursor: "pointer" }}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                  >
                    <circle cx={p.x} cy={p.y} r={14} fill="transparent" />
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={hoveredIdx === idx ? 5.5 : 4}
                      fill="var(--bg-surface)"
                      stroke="var(--emerald)"
                      strokeWidth="2.5"
                    />
                    <text x={p.x} y={chartH - 2} textAnchor="middle" fontSize="11" fill="var(--text-muted)">
                      {p.label}
                    </text>
                  </g>
                ))}
              </svg>
            </div>
          )}
        </div>

        {/* Needs Attention (Status-matched icons, no Idle noise) */}
        <div className="admin-surface" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 700, color: "var(--text-primary)" }}>
              Needs Attention
            </h2>
            <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--text-muted)" }}>
              Pending administrative items
            </p>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 4 }}>
            {attentionRows.map((row) => (
              <button
                key={row.title}
                type="button"
                onClick={row.onClick}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  padding: "13px 14px",
                  borderRadius: 12,
                  background: "var(--glass-c)",
                  border: "1px solid var(--glass-border)",
                  color: "var(--text-primary)",
                  cursor: "pointer",
                  fontFamily: "inherit",
                  fontSize: 13,
                  fontWeight: 600,
                  textAlign: "left",
                  transition: "border-color 140ms ease, transform 140ms ease",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.borderColor = "var(--emerald)";
                  e.currentTarget.style.transform = "translateX(2px)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.borderColor = "var(--glass-border)";
                  e.currentTarget.style.transform = "none";
                }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0, flex: "1 1 160px" }}>
                  <row.Icon size={15} color={row.iconColor} style={{ flexShrink: 0 }} />
                  <span style={{ minWidth: 0 }}>{row.title}</span>
                </span>
                <span style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      padding: "3px 9px",
                      borderRadius: 99,
                      background: row.badgeStyle.bg,
                      color: row.badgeStyle.color,
                      border: `1px solid ${row.badgeStyle.border}`,
                    }}
                  >
                    {row.badge}
                  </span>
                  <ChevronRight size={14} color="var(--text-muted)" />
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom 3-Column Row */}
      <div className="overview-bot-grid">
        {/* Card 1: Departments & Attendance */}
        <div className="admin-surface" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 700, color: "var(--text-primary)" }}>
              Departments &amp; Attendance
            </h3>
            <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--text-muted)" }}>
              Active departments &amp; check-in rate
            </p>
          </div>
          {deptHealth.length === 0 ? (
            <div style={{ fontSize: 12, color: "var(--text-muted)", padding: "14px 0" }}>
              No departments configured yet.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {deptHealth.slice(0, 4).map((d) => (
                <div key={d.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                    <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>{d.name}</span>
                    <span style={{ fontWeight: 700, color: "var(--emerald)" }}>{d.attendance_rate}%</span>
                  </div>
                  <div style={{ height: 6, borderRadius: 4, background: "rgba(148, 163, 184, 0.18)", overflow: "hidden" }}>
                    <div
                      style={{
                        height: "100%",
                        width: `${Math.min(100, d.attendance_rate)}%`,
                        borderRadius: 4,
                        background: "linear-gradient(90deg, var(--emerald), #3B82F6)",
                      }}
                    />
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                    {d.student_count} student{d.student_count === 1 ? "" : "s"} · {d.course_count} course{d.course_count === 1 ? "" : "s"}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Card 2: Live QR Sessions */}
        <div className="admin-surface" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 700, color: "var(--text-primary)" }}>
                Live QR Sessions
              </h3>
              <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--text-muted)" }}>
                Active attendance tracking
              </p>
            </div>
            <Activity size={15} color="var(--emerald)" />
          </div>

          {liveSessions.length === 0 ? (
            <div
              style={{
                border: "1px dashed rgba(148, 163, 184, 0.3)",
                borderRadius: 12,
                padding: "22px 16px",
                textAlign: "center",
                marginTop: 4,
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)" }}>No live sessions</div>
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                Start one from a course to see check-ins here.
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {liveSessions.slice(0, 3).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onNavigate("sessions")}
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "var(--glass-c)",
                    border: "1px solid var(--glass-border)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    cursor: "pointer",
                    fontFamily: "inherit",
                    textAlign: "left",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {s.course_name}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                      <span style={{ fontFamily: "monospace" }}>#{s.id}</span> · {s.present_count} / {s.enrolled_count} scans
                    </div>
                  </div>
                  <span className="badge badge-good">Live</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Card 3: Recent Admin Activity */}
        <div className="admin-surface" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 700, color: "var(--text-primary)" }}>
                Recent Activity
              </h3>
              <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--text-muted)" }}>
                Latest changes and updates
              </p>
            </div>
            <ShieldCheck size={15} color="var(--emerald)" />
          </div>

          {recentLogs.length === 0 ? (
            <div style={{ fontSize: 12, color: "var(--text-muted)", padding: "14px 0" }}>
              No recent administrative events recorded yet.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {recentLogs.slice(0, 4).map((log) => (
                <div key={log.id} style={{ display: "flex", alignItems: "flex-start", gap: 9 }}>
                  <span
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: "50%",
                      background: "var(--emerald)",
                      marginTop: 6,
                      flexShrink: 0,
                    }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {log.action_display}
                      {log.target_label ? ` · ${log.target_label}` : ""}
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 1 }}>
                      {formatRelativeTime(log.created_at)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
