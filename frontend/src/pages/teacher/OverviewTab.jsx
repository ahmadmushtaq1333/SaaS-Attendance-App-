import { useEffect, useState } from "react";
import {
  Zap, BookOpen, AlertTriangle, Calendar, Clock, Play, CheckCircle2, ChevronRight
} from "lucide-react";
import TierBadge from "../../components/teacher/TierBadge";
import { SkeletonKpiRow, SkeletonTable } from "../../components/ui/Skeleton";
import { getSavedCourseDuration } from "../../hooks/useTeacherSession";
import { getTierForPercentage } from "../../constants/riskTiers";

export default function OverviewTab({
  user,
  courses = [],
  overview = null,
  overviewLoading = false,
  activeSession = null,
  sessionTimeLeft = 0,
  roster = null,
  actionLoading = false,
  onStartSession,
  onNavigateTab,
  onOpenReportsCourse,
  onOpenStudent,
}) {
  const [quickCourseId, setQuickCourseId] = useState("");
  const [quickDuration, setQuickDuration] = useState("60");
  const [quickTopic, setQuickTopic] = useState("");

  useEffect(() => {
    if (!quickCourseId && courses.length > 0) {
      const firstId = String(courses[0].id);
      setQuickCourseId(firstId);
      setQuickDuration(String(getSavedCourseDuration(firstId, 60)));
    }
  }, [courses, quickCourseId]);

  const handleCoursePick = (id) => {
    setQuickCourseId(id);
    setQuickDuration(String(getSavedCourseDuration(id, 60)));
  };

  const handleQuickStart = async (e) => {
    e.preventDefault();
    if (!quickCourseId) return;
    const clamped = Math.max(1, Math.min(480, parseInt(quickDuration, 10) || 60));
    setQuickDuration(String(clamped));
    const started = await onStartSession?.(Number(quickCourseId), clamped, quickTopic);
    if (started) {
      setQuickTopic("");
      onNavigateTab?.("live");
    }
  };

  const formatTime = (secs) => `${Math.floor(secs / 60)}m ${(secs % 60).toString().padStart(2, "0")}s`;
  const todayStr = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  const fallbackName = user?.email?.split("@")[0]?.split(".")[0];
  const displayName =
    user?.full_name ||
    (fallbackName ? fallbackName.charAt(0).toUpperCase() + fallbackName.slice(1) : "Instructor");

  const presentCount = roster?.present_count ?? roster?.students?.filter((s) => s.is_present).length ?? 0;
  const totalEnrolled = roster?.total_enrolled ?? roster?.students?.length ?? 0;

  const atRiskCount = overview?.at_risk_count ?? 0;
  const sessionsThisWeek = overview?.sessions_this_week ?? 0;
  const courseSummaries = overview?.course_summaries || [];
  const topAtRisk = overview?.top_at_risk || [];

  // Merge overview summaries with assigned courses so cards always render cleanly
  const displayCourses = courseSummaries.length > 0
    ? courseSummaries
    : courses.map((c) => ({
        id: c.id,
        name: c.name,
        department: c.department,
        institution: c.institution,
        enrolled_count: c.enrolled_count ?? 0,
        total_sessions: c.session_count ?? 0,
        average_attendance: null,
        at_risk_count: 0,
      }));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Welcome Bento Hero + 4 Calm KPI Tiles (mirrors Student UI Welcome Hero) */}
      <section className="glass-a panel-pad" style={{ borderRadius: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
          <div>
            <h1 style={{ fontSize: 23, margin: 0, fontWeight: 700, letterSpacing: "-0.025em" }}>
              Welcome back, {displayName}
            </h1>
            <p style={{ color: "var(--text-secondary)", margin: "4px 0 0", fontSize: 13 }}>
              {activeSession
                ? `Live session running for ${activeSession.course_name || "your course"}${activeSession.session_number ? ` · Session ${activeSession.session_number}` : ""} (${formatTime(sessionTimeLeft)} left).`
                : "Ready for class — launch a live QR session or inspect your courses below."}
            </p>
          </div>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--text-muted)", fontSize: 12.5 }}>
            <Clock size={13} aria-hidden="true" />
            <span>{todayStr}</span>
          </div>
        </div>

        {overviewLoading && !overview ? (
          <div style={{ marginTop: 18 }}>
            <SkeletonKpiRow count={4} />
          </div>
        ) : (
          <div className="teacher-kpi-grid" style={{ marginTop: 18 }}>
            <button
              type="button"
              onClick={() => onNavigateTab?.("courses")}
              className="glass-c focus-ring"
              style={{
                padding: "13px 15px",
                display: "flex",
                alignItems: "center",
                gap: 12,
                textAlign: "left",
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: "50%",
                  background: "var(--emerald-dim)",
                  border: "1px solid var(--tier-safe-border)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <BookOpen size={18} color="var(--emerald)" />
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="text-meta" style={{ fontSize: 11, fontWeight: 600 }}>Assigned Courses</div>
                <div style={{ fontSize: 21, fontWeight: 700, color: "var(--emerald)", fontVariantNumeric: "tabular-nums", marginTop: 1 }}>
                  {courses.length}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab?.("live")}
              className="glass-c focus-ring"
              style={{
                padding: "13px 15px",
                display: "flex",
                alignItems: "center",
                gap: 12,
                textAlign: "left",
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: "50%",
                  background: "var(--emerald-dim)",
                  border: "1px solid var(--tier-safe-border)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Zap size={18} color="var(--emerald)" />
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="text-meta" style={{ fontSize: 11, fontWeight: 600 }}>Live Session</div>
                <div
                  style={{
                    fontSize: activeSession ? 15 : 14.5,
                    fontWeight: 700,
                    color: activeSession ? "var(--emerald)" : "var(--text-secondary)",
                    marginTop: 3,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {activeSession
                    ? `${presentCount}/${totalEnrolled} · ${formatTime(sessionTimeLeft)}`
                    : "Ready to start"}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onOpenReportsCourse?.(courses[0]?.id ?? null, "sessions")}
              className="glass-c focus-ring"
              style={{
                padding: "13px 15px",
                display: "flex",
                alignItems: "center",
                gap: 12,
                textAlign: "left",
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: "50%",
                  background: "var(--emerald-dim)",
                  border: "1px solid var(--tier-safe-border)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Calendar size={18} color="var(--emerald)" />
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="text-meta" style={{ fontSize: 11, fontWeight: 600 }}>Sessions This Week</div>
                <div style={{ fontSize: 21, fontWeight: 700, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums", marginTop: 1 }}>
                  {sessionsThisWeek}{" "}
                  <span style={{ fontSize: 11.5, fontWeight: 500, color: "var(--text-muted)" }}>
                    / {overview?.total_sessions ?? 0} total
                  </span>
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onOpenReportsCourse?.(courses[0]?.id ?? null, "alerts")}
              className="glass-c focus-ring"
              style={{
                padding: "13px 15px",
                display: "flex",
                alignItems: "center",
                gap: 12,
                textAlign: "left",
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: "50%",
                  background: atRiskCount > 0 ? "var(--tier-critical-bg)" : "var(--emerald-dim)",
                  border: `1px solid ${atRiskCount > 0 ? "var(--tier-critical-border)" : "var(--tier-safe-border)"}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                {atRiskCount > 0 ? (
                  <AlertTriangle size={18} color="var(--danger)" />
                ) : (
                  <CheckCircle2 size={18} color="var(--emerald)" />
                )}
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="text-meta" style={{ fontSize: 11, fontWeight: 600 }}>Students At Risk</div>
                <div
                  style={{
                    fontSize: 21,
                    fontWeight: 700,
                    color: atRiskCount > 0 ? "var(--danger)" : "var(--emerald)",
                    fontVariantNumeric: "tabular-nums",
                    marginTop: 1,
                  }}
                >
                  {atRiskCount}{" "}
                  <span style={{ fontSize: 11.5, fontWeight: 500, color: "var(--text-muted)" }}>
                    {atRiskCount > 0 ? "below 75%" : "All safe"}
                  </span>
                </div>
              </div>
            </button>
          </div>
        )}
      </section>

      {/* Active Session Quick-Resume Banner OR Quick Start Live QR Bar */}
      {activeSession ? (
        <div
          className="glass-b panel-pad"
          style={{
            borderRadius: 16,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 12,
            borderColor: "var(--tier-safe-border)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
            <span className="pulse-dot" />
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>
                {activeSession.course_name || "Live Session"} · Session {activeSession.session_number ?? activeSession.id}
              </div>
              <div className="text-meta" style={{ fontSize: 12.5, marginTop: 2 }}>
                {presentCount} / {totalEnrolled} present · {formatTime(sessionTimeLeft)} remaining
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab?.("live")}
            className="btn-primary teacher-touch-btn"
            style={{ padding: "9px 18px", fontSize: 13.5 }}
          >
            <Zap size={14} /> Resume Live QR
          </button>
        </div>
      ) : courses.length > 0 ? (
        <form
          onSubmit={handleQuickStart}
          className="glass-b panel-pad teacher-quickstart-grid"
          style={{ borderRadius: 16 }}
        >
          <div style={{ minWidth: 0 }}>
            <label htmlFor="quick-course" className="text-meta" style={{ display: "block", marginBottom: 6, fontSize: 12, fontWeight: 600 }}>
              Quick Start Class
            </label>
            <select
              id="quick-course"
              className="form-input"
              value={quickCourseId}
              onChange={(e) => handleCoursePick(e.target.value)}
              style={{ minHeight: 42, fontSize: 13 }}
            >
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.enrolled_count ?? 0} students)
                </option>
              ))}
            </select>
          </div>

          <div style={{ minWidth: 0 }}>
            <label htmlFor="quick-topic" className="text-meta" style={{ display: "block", marginBottom: 6, fontSize: 12, fontWeight: 600 }}>
              Lecture Topic (optional)
            </label>
            <input
              id="quick-topic"
              type="text"
              maxLength={255}
              className="form-input"
              value={quickTopic}
              onChange={(e) => setQuickTopic(e.target.value)}
              placeholder="e.g. Week 6 · Normalization"
              style={{ minHeight: 42, fontSize: 13 }}
            />
          </div>

          <div>
            <label htmlFor="quick-duration" className="text-meta" style={{ display: "block", marginBottom: 6, fontSize: 12, fontWeight: 600 }}>
              Duration (min)
            </label>
            <input
              id="quick-duration"
              type="number"
              min="1"
              max="480"
              className="form-input"
              value={quickDuration}
              onChange={(e) => setQuickDuration(e.target.value)}
              onBlur={() => {
                const n = Math.max(1, Math.min(480, parseInt(quickDuration, 10) || 60));
                setQuickDuration(String(n));
              }}
              style={{ minHeight: 42, textAlign: "center", fontWeight: 700, fontSize: 13 }}
            />
          </div>

          <button
            type="submit"
            disabled={actionLoading}
            className="btn-primary teacher-touch-btn"
            style={{ minHeight: 42, padding: "10px 18px", fontSize: 13.5, justifyContent: "center" }}
          >
            <Play size={14} /> {actionLoading ? "Starting…" : "Start Live QR"}
          </button>
        </form>
      ) : null}

      {/* Your Courses — Sleek Student-UI Bento Card Grid */}
      <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 700, letterSpacing: "-0.015em" }}>
            Your Courses
          </h2>
          <button
            type="button"
            onClick={() => onNavigateTab?.("courses")}
            style={{
              background: "none",
              border: "none",
              padding: "4px 2px",
              fontSize: 12.5,
              fontWeight: 600,
              color: "var(--emerald)",
              cursor: "pointer",
              fontFamily: "inherit",
              display: "inline-flex",
              alignItems: "center",
              gap: 3,
            }}
          >
            Manage all courses <ChevronRight size={14} />
          </button>
        </div>

        {overviewLoading && displayCourses.length === 0 ? (
          <div className="teacher-courses-bento">
            {[1, 2, 3].map((i) => (
              <div key={i} className="skeleton-block" style={{ height: 126, borderRadius: 16 }} />
            ))}
          </div>
        ) : displayCourses.length === 0 ? (
          <div className="glass-b panel-pad" style={{ borderRadius: 16, textAlign: "center", color: "var(--text-muted)", fontSize: 13.5 }}>
            No courses assigned to your account yet.
          </div>
        ) : (
          <div className="teacher-courses-bento">
            {displayCourses.map((c) => {
              const hasAvg = typeof c.average_attendance === "number";
              const pct = hasAvg ? c.average_attendance : 0;
              const accentColor = !hasAvg
                ? "var(--text-muted)"
                : pct >= 75
                ? "var(--emerald)"
                : "var(--danger)";
              const courseObj = courses.find((x) => x.id === c.id);
              const metaLine = [
                courseObj?.department || c.department,
                courseObj?.semester_name,
              ]
                .filter(Boolean)
                .join(" · ");

              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onOpenReportsCourse?.(c.id, "summary")}
                  className="glass-a focus-ring"
                  style={{
                    width: "100%",
                    textAlign: "left",
                    fontFamily: "inherit",
                    padding: "20px 22px",
                    borderRadius: 16,
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    gap: 14,
                    color: "var(--text-primary)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 15.5, fontWeight: 600, lineHeight: 1.32, letterSpacing: "-0.015em" }}>
                        {c.name}
                      </div>
                      {metaLine && (
                        <div className="text-meta" style={{ fontSize: 12, marginTop: 3 }}>
                          {metaLine}
                        </div>
                      )}
                    </div>
                    <div
                      style={{
                        fontSize: 24,
                        fontWeight: 700,
                        lineHeight: 1.05,
                        letterSpacing: "-0.03em",
                        color: accentColor,
                        fontVariantNumeric: "tabular-nums",
                        flexShrink: 0,
                      }}
                    >
                      {hasAvg ? `${pct.toFixed(1)}%` : "—"}
                    </div>
                  </div>

                  {/* Slim 4px progress bar matching Student UI */}
                  <div className="progress-bar" style={{ marginTop: 0 }}>
                    <div
                      style={{
                        width: `${Math.max(0, Math.min(100, pct))}%`,
                        height: "100%",
                        borderRadius: 99,
                        background: accentColor,
                      }}
                    />
                  </div>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      fontSize: 12,
                      color: "var(--text-muted)",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    <span>
                      {c.enrolled_count ?? 0} students
                      {c.at_risk_count > 0 ? (
                        <>
                          {" · "}
                          <strong style={{ color: "var(--danger)", fontWeight: 600 }}>
                            {c.at_risk_count} at risk
                          </strong>
                        </>
                      ) : (
                        " · All on track"
                      )}
                    </span>
                    <span style={{ color: "var(--emerald)", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 2 }}>
                      Reports <ChevronRight size={13} />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Needs Attention (<75%) */}
      <section className="glass-b panel-pad" style={{ borderRadius: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
            Needs Attention (&lt;75%)
          </h2>
          <button
            type="button"
            onClick={() => onOpenReportsCourse?.(topAtRisk[0]?.course_id ?? courses[0]?.id ?? null, "alerts")}
            style={{
              background: "none",
              border: "none",
              padding: "4px 2px",
              fontSize: 12.5,
              fontWeight: 600,
              color: "var(--emerald)",
              cursor: "pointer",
              fontFamily: "inherit",
              display: "inline-flex",
              alignItems: "center",
              gap: 3,
            }}
          >
            Open At-Risk Alerts <ChevronRight size={14} />
          </button>
        </div>

        {overviewLoading && !overview ? (
          <SkeletonTable rows={3} columns={3} />
        ) : topAtRisk.length === 0 ? (
          <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--emerald)", fontSize: 13.5, padding: "10px 0" }}>
            <CheckCircle2 size={16} /> All enrolled students across your courses are at or above 75%.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {topAtRisk.slice(0, 6).map((item) => {
              const tier = getTierForPercentage(item.attendance_percentage);
              return (
                <button
                  key={`${item.course_id}-${item.student_id}`}
                  type="button"
                  onClick={() => onOpenStudent?.(item.course_id, item.student_id)}
                  className="focus-ring"
                  style={{
                    width: "100%",
                    textAlign: "left",
                    fontFamily: "inherit",
                    padding: "11px 14px",
                    borderRadius: 12,
                    background: "var(--glass-c)",
                    border: "1px solid var(--glass-inner)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    cursor: "pointer",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}>
                    <span
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: "50%",
                        background: tier.dotColor || tier.color,
                        flexShrink: 0,
                      }}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>
                        {item.full_name || item.registration_number}
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                        {item.course_name} · <span style={{ fontFamily: "monospace" }}>{item.registration_number}</span>
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 700, color: tier.color, fontVariantNumeric: "tabular-nums" }}>
                      {Number(item.attendance_percentage).toFixed(1)}%
                    </span>
                    <TierBadge tierKey={item.tier} compact />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
