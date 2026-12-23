import { useState, useEffect, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle, Send, RefreshCw, CheckCircle2, Mail, Clock, X, AlertCircle, ChevronRight, ShieldCheck
} from "lucide-react";
import API from "../services/api";
import {
  RISK_TIERS,
  CLEARANCE_MARGIN_OPTIONS,
  DEFAULT_CLEARANCE_MARGIN,
  isBorderlineWithinMargin,
} from "../constants/riskTiers";
import TierBadge from "./teacher/TierBadge";
import BorderlineClearanceModal from "./teacher/BorderlineClearanceModal";
import { SkeletonTable } from "./ui/Skeleton";
import AnimatedPresence from "./ui/AnimatedPresence";
import { useToast } from "./ui/ToastProvider";
import { getStudentDisplayName, getStudentRegNo, sortStudentsByRegNo } from "../utils/studentSort";
import { formatLocalDate } from "../utils/date";

function formatRelativeTime(iso) {
  if (!iso) return null;
  const diffMs = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) return "just now";
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export default function AttendanceAlertsPanel({
  embedded = false,
  courses = [],
  selectedCourseId = "",
  onCourseSelect,
  courseDefaulters = null,
  loading = false,
  error = "",
  onRetry,
  onOpenStudent,
  onAttendanceChanged,
}) {
  const toast = useToast();
  const [tierFilter, setTierFilter] = useState("ALL");
  const [notifiedTimestamps, setNotifiedTimestamps] = useState({});
  const [clearanceMargin, setClearanceMargin] = useState(DEFAULT_CLEARANCE_MARGIN);
  const [clearanceModalStudents, setClearanceModalStudents] = useState([]);
  const [clearanceModalOpen, setClearanceModalOpen] = useState(false);

  // Preview Modal state (supports both bulk tier & single student)
  const [previewTarget, setPreviewTarget] = useState(null); // { mode: "tier" | "student", tier, students, student }
  const [customNote, setCustomNote] = useState("");
  const [forceCooldown, setForceCooldown] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    setNotifiedTimestamps({});
    setTierFilter("ALL");
    setPreviewTarget(null);
  }, [selectedCourseId]);

  const pollTaskStatus = useCallback(
    (taskId, label) => {
      if (!taskId || taskId === "sync_fallback") return;
      let attempts = 0;
      const timer = setInterval(async () => {
        attempts += 1;
        try {
          const res = await API.get(`/reports/task-status/${taskId}/`);
          if (res.data?.ready) {
            clearInterval(timer);
            if (res.data.status === "FAILURE") {
              toast.error(`Delivery failed for ${label}.`);
            } else {
              toast.success(`Email delivery confirmed for ${label}.`);
            }
          } else if (attempts >= 8) {
            clearInterval(timer);
          }
        } catch {
          clearInterval(timer);
        }
      }, 2000);
    },
    [toast]
  );

  const selectedCourse = useMemo(
    () => courses.find((c) => String(c.id) === String(selectedCourseId)),
    [courses, selectedCourseId]
  );

  const sortedDefaulters = useMemo(
    () => sortStudentsByRegNo(courseDefaulters || []),
    [courseDefaulters]
  );

  const borderlineStudents = useMemo(
    () => sortedDefaulters.filter((st) => isBorderlineWithinMargin(st, clearanceMargin, 1)),
    [sortedDefaulters, clearanceMargin]
  );
  const anyBorderlineInCourse = useMemo(
    () => sortedDefaulters.some((st) => isBorderlineWithinMargin(st, 5, 1)),
    [sortedDefaulters]
  );

  const tierGroups = useMemo(() => {
    const groups = { CRITICAL: [], SEVERE: [], WARNING: [] };
    for (const st of sortedDefaulters) {
      if (groups[st.tier]) groups[st.tier].push(st);
    }
    return groups;
  }, [sortedDefaulters]);

  const openBulkPreview = (tier) => {
    const list = tierGroups[tier] || [];
    if (list.length === 0) return;
    setCustomNote("");
    setForceCooldown(false);
    setPreviewTarget({ mode: "tier", tier, students: list });
  };

  const openSinglePreview = (student) => {
    setCustomNote("");
    setForceCooldown(false);
    setPreviewTarget({ mode: "student", tier: student.tier, student, students: [student] });
  };

  const handleConfirmSend = async () => {
    if (!previewTarget || !selectedCourseId) return;
    setSending(true);
    try {
      if (previewTarget.mode === "tier") {
        const res = await API.post("/reports/notify-tier/", {
          course_id: selectedCourseId,
          tier: previewTarget.tier,
          custom_note: customNote.trim(),
          force: forceCooldown,
        });
        const notified = res.data?.notified || [];
        const skipped = res.data?.skipped_cooldown || [];
        const nowIso = new Date().toISOString();
        setNotifiedTimestamps((prev) => {
          const next = { ...prev };
          for (const email of notified) next[email] = nowIso;
          return next;
        });

        const skippedMsg = skipped.length > 0 ? ` (${skipped.length} skipped — notified within 24h)` : "";
        toast.info(`Queued warning for ${notified.length} student(s)${skippedMsg}.`);
        pollTaskStatus(res.data?.task_id, `${previewTarget.tier} tier`);
        setPreviewTarget(null);
      } else {
        const st = previewTarget.student;
        const res = await API.post("/reports/notify-student/", {
          course_id: selectedCourseId,
          student_id: st.id,
          custom_note: customNote.trim(),
          force: forceCooldown,
        });
        setNotifiedTimestamps((prev) => ({ ...prev, [st.email]: res.data?.sent_at || new Date().toISOString() }));
        toast.success(`Notice queued for ${st.email}.`);
        pollTaskStatus(res.data?.task_id, st.email);
        setPreviewTarget(null);
      }
    } catch (err) {
      if (err.response?.status === 429) {
        toast.error(err.response?.data?.error || "Recently notified — enable override cooldown to resend.");
      } else {
        toast.error(err.response?.data?.error || "Failed to send attendance notice.");
      }
    } finally {
      setSending(false);
    }
  };

  const recentCooldownCount = useMemo(() => {
    if (!previewTarget) return 0;
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    return previewTarget.students.filter((st) => {
      const ts = notifiedTimestamps[st.email] || st.last_notified_at;
      return ts && new Date(ts).getTime() >= cutoff;
    }).length;
  }, [previewTarget, notifiedTimestamps]);

  const visibleTiers = ["CRITICAL", "SEVERE", "WARNING"].filter(
    (t) => tierFilter === "ALL" || tierFilter === t
  );

  return (
    <div className="panel-pad glass-a" style={{ borderRadius: 16, display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Header (compact when embedded inside Reports) */}
      {!embedded && (
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ width: 44, height: 44, borderRadius: 12, background: "var(--tier-critical-bg)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <AlertTriangle size={22} color="var(--tier-critical)" />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Attendance Alerts</h2>
              <p style={{ margin: 0, fontSize: 13, color: "var(--text-muted)" }}>
                Students below the global 75% threshold · 24h anti-spam cooldown active
              </p>
            </div>
          </div>

          {courses.length > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <label htmlFor="alerts-course-select" className="text-meta" style={{ fontSize: 12 }}>Course:</label>
              <select
                id="alerts-course-select"
                value={selectedCourseId}
                onChange={(e) => onCourseSelect?.(e.target.value)}
                className="form-input"
                style={{ width: "auto", minWidth: 180, maxWidth: "100%", padding: "8px 12px", minHeight: 40 }}
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {/* Tier Summary Hairline Segmented Filter */}
      {!loading && !error && sortedDefaulters.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
          <div className="quorum-segmented" role="group" aria-label="Filter alerts by tier">
            <button
              type="button"
              onClick={() => setTierFilter("ALL")}
              aria-pressed={tierFilter === "ALL"}
              className={`quorum-seg-btn ${tierFilter === "ALL" ? "active" : ""}`}
            >
              <span className="quorum-seg-dot" style={{ background: "var(--danger)" }} />
              All At-Risk ({sortedDefaulters.length})
            </button>
            {["CRITICAL", "SEVERE", "WARNING"].map((key) => {
              const cfg = RISK_TIERS[key];
              const count = tierGroups[key].length;
              if (count === 0) return null;
              const isSelected = tierFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTierFilter(key)}
                  aria-pressed={isSelected}
                  className={`quorum-seg-btn ${isSelected ? "active" : ""}`}
                >
                  <span className="quorum-seg-dot" style={{ background: cfg.dotColor || cfg.color }} />
                  {cfg.shortLabel} ({count})
                </button>
              );
            })}
          </div>
          <span className="text-meta" style={{ fontSize: 12 }}>
            24h anti-spam cooldown active
          </span>
        </div>
      )}

      {/* Calm Sapphire Borderline Quick-Clear Banner */}
      {!loading && !error && anyBorderlineInCourse && (
        <div
          className="glass-c"
          style={{
            padding: "10px 14px",
            borderRadius: 12,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 10,
            border: "1px solid var(--tier-safe-border)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600, color: "var(--emerald)" }}>
              <ShieldCheck size={15} /> Borderline Quick-Clear
            </span>
            <div className="quorum-segmented" role="group" aria-label="Borderline margin">
              {CLEARANCE_MARGIN_OPTIONS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setClearanceMargin(m)}
                  aria-pressed={clearanceMargin === m}
                  className={`quorum-seg-btn ${clearanceMargin === m ? "active" : ""}`}
                  style={{ padding: "4px 9px", fontSize: 11.5 }}
                >
                  {m}% ({75 - m}%+)
                </button>
              ))}
            </div>
          </div>
          {borderlineStudents.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setClearanceModalStudents(borderlineStudents);
                setClearanceModalOpen(true);
              }}
              className="btn-primary teacher-touch-btn"
              style={{ padding: "6px 13px", fontSize: 12 }}
            >
              <ShieldCheck size={13} /> Clear {borderlineStudents.length} to 75%
            </button>
          )}
        </div>
      )}

      {/* Body States */}
      {!selectedCourseId ? (
        <p className="text-meta">Please select a course to review at-risk students.</p>
      ) : error ? (
        <div className="alert alert-danger" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <AlertCircle size={16} /> {error}
          </span>
          {onRetry && (
            <button type="button" onClick={onRetry} className="btn-secondary" style={{ padding: "6px 12px", fontSize: 12.5 }}>
              <RefreshCw size={13} /> Retry
            </button>
          )}
        </div>
      ) : loading ? (
        <SkeletonTable rows={5} columns={3} />
      ) : sortedDefaulters.length === 0 ? (
        <div style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--tier-safe)", fontSize: 14, padding: "18px 4px" }}>
          <CheckCircle2 size={20} /> All enrolled students meet the 75% attendance threshold for this course.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {visibleTiers.map((tierKey) => {
            const students = tierGroups[tierKey];
            if (!students || students.length === 0) return null;
            const cfg = RISK_TIERS[tierKey];

            return (
              <div key={tierKey} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <TierBadge tierKey={tierKey} />
                    <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text-secondary)" }}>
                      {students.length} student{students.length === 1 ? "" : "s"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openBulkPreview(tierKey)}
                    className="btn-secondary teacher-touch-btn"
                    style={{
                      padding: "7px 14px",
                      fontSize: 12.5,
                      borderColor: cfg.border,
                      color: cfg.color,
                    }}
                  >
                    <Send size={13} /> Preview &amp; Notify Tier ({students.length})
                  </button>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {students.map((std) => {
                    const lastNotified = notifiedTimestamps[std.email] || std.last_notified_at;
                    const relTime = formatRelativeTime(lastNotified);

                    return (
                      <div
                        key={std.id}
                        style={{
                          padding: "12px 14px",
                          background: cfg.bg,
                          border: `1px solid ${cfg.border}`,
                          borderRadius: 12,
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: 10,
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => onOpenStudent?.(Number(selectedCourseId), std.id)}
                          style={{
                            background: "none",
                            border: "none",
                            padding: 0,
                            textAlign: "left",
                            cursor: "pointer",
                            fontFamily: "inherit",
                            flex: "1 1 220px",
                            minWidth: 0,
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                            <span style={{ fontWeight: 700, fontSize: 13.5, color: "var(--text-primary)" }}>
                              {getStudentDisplayName(std)}
                            </span>
                            <span style={{ fontSize: 12, fontFamily: "monospace", color: "var(--text-muted)", fontWeight: 600 }}>
                              {getStudentRegNo(std)}
                            </span>
                            <ChevronRight size={13} color="var(--text-muted)" />
                          </div>
                          <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2, display: "flex", flexWrap: "wrap", gap: 8 }}>
                            <span>{std.email}</span>
                            {std.needed_to_recover > 0 && (
                              <span>· Needs +{std.needed_to_recover} consecutive class{std.needed_to_recover === 1 ? "" : "es"}</span>
                            )}
                          </div>
                        </button>

                        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                          {relTime && (
                            <span
                              className="badge"
                              title={`Last notified ${formatLocalDate(lastNotified)}`}
                              style={{
                                background: "var(--glass-a)",
                                border: "1px solid var(--glass-border)",
                                color: "var(--text-secondary)",
                                fontSize: 11,
                                padding: "3px 8px",
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 4,
                              }}
                            >
                              <Clock size={11} /> Notified {relTime}
                            </span>
                          )}

                          <span
                            className="badge"
                            style={{ background: "var(--glass-a)", color: cfg.color, border: `1px solid ${cfg.border}`, fontWeight: 700 }}
                          >
                            {Number(std.attendance_percentage).toFixed(1)}%
                          </span>

                          {isBorderlineWithinMargin(std, clearanceMargin, 1) && (
                            <button
                              type="button"
                              onClick={() => {
                                setClearanceModalStudents([std]);
                                setClearanceModalOpen(true);
                              }}
                              className="btn-secondary teacher-touch-btn"
                              style={{
                                padding: "6px 11px",
                                fontSize: 12,
                                color: "var(--tier-safe)",
                                borderColor: "var(--tier-safe-border)",
                              }}
                            >
                              <ShieldCheck size={12} /> Clear to 75%
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => openSinglePreview(std)}
                            className="btn-secondary teacher-touch-btn"
                            style={{ padding: "6px 12px", fontSize: 12 }}
                          >
                            <Mail size={12} /> Send Notice
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <BorderlineClearanceModal
        open={clearanceModalOpen}
        courseId={selectedCourseId}
        courseName={selectedCourse?.name || ""}
        students={clearanceModalStudents}
        margin={clearanceMargin}
        onClose={() => setClearanceModalOpen(false)}
        onCleared={() => {
          onAttendanceChanged?.();
        }}
      />

      {/* Smart Notice Preview & Custom Note Modal */}
      {typeof document !== "undefined" &&
        createPortal(
          <AnimatedPresence
            show={Boolean(previewTarget)}
            duration={190}
            enterClass="ui-backdrop-in"
            exitClass="ui-backdrop-out"
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 1250,
              background: "rgba(6, 11, 24, 0.65)",
              backdropFilter: "blur(8px)",
              WebkitBackdropFilter: "blur(8px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 16,
            }}
          >
            {previewTarget && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Preview Attendance Warning Email"
                className={previewTarget ? "ui-modal-in" : "ui-modal-out"}
                style={{
                  width: "100%",
                  maxWidth: 520,
                  background: "var(--bg-surface)",
                  border: "1px solid var(--glass-border)",
                  borderRadius: 18,
                  padding: 22,
                  display: "flex",
                  flexDirection: "column",
                  gap: 14,
                  boxShadow: "0 24px 64px rgba(0, 0, 0, 0.45)",
                  maxHeight: "90vh",
                  overflowY: "auto",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>
                      {previewTarget.mode === "tier"
                        ? `Confirm ${previewTarget.tier} Bulk Warning`
                        : `Send Notice to ${getStudentDisplayName(previewTarget.student)}`}
                    </h3>
                    <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "var(--text-muted)" }}>
                      Course: {selectedCourse?.name} · {previewTarget.students.length} recipient{previewTarget.students.length === 1 ? "" : "s"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => !sending && setPreviewTarget(null)}
                    aria-label="Close notice preview"
                    className="btn-secondary"
                    style={{ padding: 7 }}
                  >
                    <X size={15} />
                  </button>
                </div>

                {/* Email Preview Box */}
                <div
                  style={{
                    padding: 14,
                    borderRadius: 12,
                    background: "var(--glass-c)",
                    border: "1px solid var(--glass-border)",
                    fontSize: 12.5,
                    lineHeight: 1.55,
                    color: "var(--text-secondary)",
                  }}
                >
                  <div style={{ fontWeight: 700, color: "var(--text-primary)", marginBottom: 6 }}>
                    Subject: [{previewTarget.tier}] Attendance Warning: {selectedCourse?.name}
                  </div>
                  <p style={{ margin: "0 0 6px" }}>
                    Each student receives their current attendance percentage (e.g.{" "}
                    <strong>{previewTarget.students[0]?.attendance_percentage}%</strong>) along with your institution's official warning guidance.
                  </p>
                  {customNote.trim() && (
                    <div
                      style={{
                        marginTop: 8,
                        padding: "8px 10px",
                        borderLeft: "3px solid var(--emerald)",
                        background: "var(--emerald-dim)",
                        borderRadius: 6,
                        color: "var(--text-primary)",
                      }}
                    >
                      <div style={{ fontSize: 11, fontWeight: 700, color: "var(--emerald)" }}>Note from Instructor</div>
                      <div style={{ whiteSpace: "pre-wrap" }}>{customNote.trim()}</div>
                    </div>
                  )}
                </div>

                {/* Optional Instructor Note */}
                <div>
                  <label htmlFor="alert-custom-note" className="text-meta" style={{ display: "block", marginBottom: 6, fontSize: 12, fontWeight: 600 }}>
                    Optional Instructor Note (included inside the email)
                  </label>
                  <textarea
                    id="alert-custom-note"
                    rows={3}
                    maxLength={500}
                    className="form-input"
                    value={customNote}
                    onChange={(e) => setCustomNote(e.target.value)}
                    placeholder="Optional: e.g. Office hours are Tue 2-4 PM in Room 105 if you have medical documentation."
                    style={{ fontSize: 13 }}
                  />
                </div>

                {/* 24h Cooldown Info */}
                {recentCooldownCount > 0 && (
                  <div className="alert alert-warning" style={{ margin: 0, fontSize: 12.5, display: "flex", flexDirection: "column", gap: 8 }}>
                    <span>
                      {recentCooldownCount} of {previewTarget.students.length} student(s) already received a notice in the last 24 hours and will be skipped by default.
                    </span>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer", fontWeight: 600 }}>
                      <input
                        type="checkbox"
                        checked={forceCooldown}
                        onChange={(e) => setForceCooldown(e.target.checked)}
                      />
                      Override 24h cooldown and send anyway
                    </label>
                  </div>
                )}

                <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
                  <button
                    type="button"
                    onClick={() => setPreviewTarget(null)}
                    disabled={sending}
                    className="btn-secondary"
                    style={{ padding: "9px 16px" }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmSend}
                    disabled={sending}
                    className="btn-primary"
                    style={{ padding: "9px 18px" }}
                  >
                    <Send size={14} /> {sending ? "Queueing…" : "Send Warning Email(s)"}
                  </button>
                </div>
              </div>
            )}
          </AnimatedPresence>,
          document.body
        )}
    </div>
  );
}
