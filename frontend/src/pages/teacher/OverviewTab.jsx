import { useEffect, useState } from "react";
import {
  Zap, BookOpen, AlertTriangle, History, Clock, Play, Sparkles, ArrowRight, CheckCircle2, Users
} from "lucide-react";
import Sparkline from "../../components/Sparkline";
import DashboardActionCard from "../../components/DashboardActionCard";
import TierBadge from "../../components/teacher/TierBadge";
import { SkeletonKpiRow, SkeletonTable } from "../../components/ui/Skeleton";
import { getSavedCourseDuration } from "../../hooks/useTeacherSession";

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
  const displayName = user?.full_name || (fallbackName ? fallbackName.charAt(0).toUpperCase() + fallbackName.slice(1) : "Instructor");

  const presentCount = roster?.present_count ?? roster?.students?.filter((s) => s.is_present).length ?? 0;
  const totalEnrolled = roster?.total_enrolled ?? roster?.students?.length ?? 0;
  const attendancePct = totalEnrolled > 0 ? ((presentCount / totalEnrolled) * 100).toFixed(1) : "0.0";

  const atRiskCount = overview?.at_risk_count ?? 0;
  const sessionsThisWeek = overview?.sessions_this_week ?? 0;
  const courseSummaries = overview?.course_summaries || [];
  const topAtRisk = overview?.top_at_risk || [];
  const allRates = courseSummaries.flatMap((c) => c.recent_rates || []).slice(-7);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Hero Header + Real KPIs */}
      <div className="glass-a panel-pad" style={{ position: "relative", overflow: "hidden" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 14 }}>
          <div>
            <h1 style={{ fontSize: 24, marginBottom: 4, display: "flex", alignItems: "center", gap: 10 }}>
              <span>Welcome back, {displayName}</span>
            </h1>
            <p style={{ color: "var(--text-secondary)", margin: 0, fontSize: 13 }}>
              {activeSession
                ? `Live session running for ${activeSession.course_name || "your course"}${activeSession.session_number ? ` · Session ${activeSession.session_number}` : ""} (${formatTime(sessionTimeLeft)} left).`
                : "Ready for class — launch a live QR session or review at-risk students below."}
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--text-muted)", fontSize: 13 }}>
            <Clock size={14} aria-hidden="true" />
            <span>{todayStr}</span>
          </div>
        </div>

        {overviewLoading && !overview ? (
          <div style={{ marginTop: 18 }}>
            <SkeletonKpiRow count={4} />
          </div>
        ) : (
          <div className="teacher-kpi-grid" style={{ marginTop: 18 }}>
            <div className="glass-c" style={{ padding: "12px 14px" }}>
              <p className="text-meta" style={{ fontSize: 11 }}>Courses Assigned</p>
              <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", marginTop: 4 }}>
                <div style={{ fontSize: 24, fontWeight: 700, color: "var(--emerald)" }}>{courses.length}</div>
                <Sparkline values={allRates.length ? allRates : [0]} color="var(--emerald)" />
              </div>
            </div>

            <div className="glass-c" style={{ padding: "12px 14px" }}>
              <p className="text-meta" style={{ fontSize: 11 }}>Session Status</p>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
                <div className={`pulse-dot ${activeSession ? "" : "amber"}`} />
                <span style={{ fontSize: 13, fontWeight: 600, color: activeSession ? "var(--emerald)" : "var(--text-secondary)" }}>
                  {activeSession ? `Live (${formatTime(sessionTimeLeft)})` : "Idle"}
                </span>
              </div>
            </div>

            <div className="glass-c" style={{ padding: "12px 14px" }}>
              <p className="text-meta" style={{ fontSize: 11 }}>Sessions This Week</p>
              <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", marginTop: 4 }}>
                <div style={{ fontSize: 24, fontWeight: 700, color: "var(--cyan)" }}>{sessionsThisWeek}</div>
                <span className="text-meta" style={{ fontSize: 11 }}>{overview?.total_sessions ?? 0} total</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onNavigateTab?.("alerts")}
              className="glass-c focus-ring"
              style={{
                padding: "12px 14px",
                textAlign: "left",
                cursor: "pointer",
                fontFamily: "inherit",
                border: "1px solid var(--glass-border)",
              }}
            >
              <p className="text-meta" style={{ fontSize: 11 }}>Students At Risk (&lt;75%)</p>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {atRiskCount > 0 ? (
                    <div className="pulse-dot amber" />
                  ) : (
                    <CheckCircle2 size={15} color="var(--tier-safe)" />
                  )}
                  <span style={{ fontSize: 22, fontWeight: 700, color: atRiskCount > 0 ? "var(--warning)" : "var(--tier-safe)" }}>
                    {atRiskCount}
                  </span>
                </div>
                <ArrowRight size={14} color="var(--text-muted)" />
              </div>
            </button>
          </div>
        )}
      </div>

      {/* Quick Start Class Bar */}
      {!activeSession && courses.length > 0 && (
        <form
          onSubmit={handleQuickStart}
          className="glass-b panel-pad"
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "flex-end",
            gap: 12,
            borderRadius: 16,
          }}
        >
          <div style={{ flex: "1 1 200px", minWidth: 0 }}>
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

          <div style={{ flex: "1 1 200px", minWidth: 0 }}>
            <label htmlFor="quick-topic" className="text-meta" style={{ display: "block", marginBottom: 6, fontSize: 12, fontWeight: 600 }}>
              Topic Taught (optional)
            </label>
            <input
              id="quick-topic"
              type="text"
              maxLength={255}
              className="form-input"
              value={quickTopic}
              onChange={(e) => setQuickTopic(e.target.value)}
              placeholder="e.g. Week 6 · Normalisation"
              style={{ minHeight: 42, fontSize: 13 }}
            />
          </div>

          <div style={{ width: 108 }}>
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
            style={{ minHeight: 42, padding: "10px 18px", fontSize: 13.5 }}
          >
            <Play size={14} /> {actionLoading ? "Starting…" : "Start Live QR"}
          </button>
        </form>
      )}

      {/* Action Launcher Grid */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: 16 }}>
        <DashboardActionCard
          icon={Zap}
          color="var(--emerald)"
          title="Live Session"
          description="Present rotating QR code, monitor real-time scans, and override roster."
          badge={
            activeSession && (
              <span className="badge badge-good" style={{ fontSize: 10, padding: "2px 7px", display: "inline-flex", alignItems: "center", gap: 4 }}>
                <span className="pulse-dot" style={{ width: 5, height: 5 }} /> Live
              </span>
            )
          }
          stats={
            activeSession
              ? [
                  { label: "Present", value: `${presentCount}/${totalEnrolled}`, color: "var(--emerald)" },
                  { label: "Rate", value: `${attendancePct}%`, color: "var(--cyan)" },
                ]
              : [{ label: "Status", value: "Ready to start" }]
          }
          buttonText={activeSession ? "Resume Live View" : "Open Session Panel"}
          onClick={() => onNavigateTab?.("live")}
        />

        <DashboardActionCard
          icon={BookOpen}
          color="var(--purple)"
          title="My Courses"
          description="Browse assigned courses, launch sessions, or inspect course reports."
          stats={[
            { label: "Courses", value: courses.length },
            { label: "Total Sessions", value: overview?.total_sessions ?? 0 },
          ]}
          buttonText="Manage Courses"
          onClick={() => onNavigateTab?.("courses")}
        />

        <DashboardActionCard
          icon={AlertTriangle}
          color="var(--danger)"
          title="Attendance Alerts"
          description="Students below the 75% threshold with smart notice & cooldown controls."
          stats={[
            {
              label: "At Risk",
              value: atRiskCount,
              color: atRiskCount > 0 ? "var(--danger)" : "var(--tier-safe)",
            },
            { label: "Threshold", value: "75%" },
          ]}
          buttonText="Review Alerts"
          onClick={() => onNavigateTab?.("alerts")}
        />

        <DashboardActionCard
          icon={History}
          color="var(--cyan)"
          title="Session History"
          description="Filter past classes, edit topics, replicate, or undo accidental deletes."
          stats={[{ label: "This Week", value: sessionsThisWeek }]}
          buttonText="View History"
          onClick={() => onNavigateTab?.("history")}
        />
      </div>

      {/* Real Telemetry Two-Column Board: Needs Attention + Course Health */}
      <div className="teacher-two-col">
        {/* Needs Attention */}
        <div className="glass-b panel-pad" style={{ borderRadius: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}>
              <AlertTriangle size={16} color="var(--warning)" /> Needs Attention
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab?.("alerts")}
              className="btn-secondary"
              style={{ padding: "5px 10px", fontSize: 12 }}
            >
              View All
            </button>
          </div>

          {overviewLoading && !overview ? (
            <SkeletonTable rows={4} columns={3} />
          ) : topAtRisk.length === 0 ? (
            <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--tier-safe)", fontSize: 13, padding: "12px 0" }}>
              <CheckCircle2 size={16} /> All enrolled students across your courses are at or above 75%.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {topAtRisk.slice(0, 6).map((item) => (
                <button
                  key={`${item.course_id}-${item.student_id}`}
                  type="button"
                  onClick={() => onOpenStudent?.(item.course_id, item.student_id)}
                  className="focus-ring"
                  style={{
                    width: "100%",
                    textAlign: "left",
                    fontFamily: "inherit",
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "var(--glass-c)",
                    border: "1px solid var(--glass-border)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    cursor: "pointer",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>
                      {item.full_name || item.registration_number}
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
                      {item.course_name} · <span style={{ fontFamily: "monospace" }}>{item.registration_number}</span>
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: "var(--danger)" }}>
                      {item.attendance_percentage}%
                    </span>
                    <TierBadge tierKey={item.tier} compact />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Course Health */}
        <div className="glass-b panel-pad" style={{ borderRadius: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}>
              <Sparkles size={16} color="var(--cyan)" /> Course Health (Last 7 Sessions)
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab?.("courses")}
              className="btn-secondary"
              style={{ padding: "5px 10px", fontSize: 12 }}
            >
              Courses
            </button>
          </div>

          {overviewLoading && !overview ? (
            <SkeletonTable rows={4} columns={3} />
          ) : courseSummaries.length === 0 ? (
            <p className="text-meta" style={{ margin: 0 }}>No courses assigned yet.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {courseSummaries.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onOpenReportsCourse?.(c.id)}
                  className="focus-ring"
                  style={{
                    width: "100%",
                    textAlign: "left",
                    fontFamily: "inherit",
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "var(--glass-c)",
                    border: "1px solid var(--glass-border)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    cursor: "pointer",
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {c.name}
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2, display: "flex", alignItems: "center", gap: 8 }}>
                      <span><Users size={11} style={{ verticalAlign: "-1px" }} /> {c.enrolled_count}</span>
                      <span>· Avg {c.average_attendance}%</span>
                      {c.at_risk_count > 0 && (
                        <span style={{ color: "var(--warning)", fontWeight: 600 }}>· {c.at_risk_count} at risk</span>
                      )}
                    </div>
                  </div>
                  <Sparkline
                    values={c.recent_rates?.length ? c.recent_rates : [0]}
                    color={c.average_attendance >= 75 ? "var(--emerald)" : "var(--warning)"}
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
