import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import API from "../services/api";
import {
  Repeat2, Loader2, AlertCircle, CheckCircle2, Layers,
  ChevronRight, Calendar, PlusCircle, GitMerge, RefreshCw
} from "lucide-react";
import { formatLocalDate, parseUTCDate } from "../utils/date";

function pad2(n) {
  return String(n).padStart(2, "0");
}

function toDatetimeLocalValue(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function parseDatetimeLocalToISO(value) {
  if (!value) return null;
  const [datePart, timePart] = value.split("T");
  if (!datePart || !timePart) return null;
  const [y, m, d] = datePart.split("-").map(Number);
  const [hh, mm] = timePart.split(":").map(Number);
  if ([y, m, d, hh, mm].some(Number.isNaN)) return null;
  return new Date(y, m - 1, d, hh, mm, 0, 0).toISOString();
}

function isSameLocalCalendarDay(dateA, dateB) {
  return (
    dateA.getFullYear() === dateB.getFullYear() &&
    dateA.getMonth() === dateB.getMonth() &&
    dateA.getDate() === dateB.getDate()
  );
}

export default function ReplicateAttendanceButton({
  sourceSessionId,
  sourceCourse = null,
  sourceStartTime = null,
  linkedCourses = [],
  onSuccess,
}) {
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [dateMode, setDateMode] = useState("now"); // "now" | "original" | "custom"
  const [customDateTime, setCustomDateTime] = useState(() => toDatetimeLocalValue(new Date()));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [conflictData, setConflictData] = useState(null);
  const [selectedConflictSessionId, setSelectedConflictSessionId] = useState(null);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [done, setDone] = useState(null);

  const triggerRef = useRef(null);
  const dialogRef = useRef(null);
  const closeTimerRef = useRef(null);
  const titleId = useId();
  const customInputId = useId();
  const conflictSelectId = useId();

  // Combine current course (same-subject replication) + admin-linked courses, deduplicated
  const targetOptions = useMemo(() => {
    const opts = [];
    const seen = new Set();
    if (sourceCourse?.id) {
      seen.add(sourceCourse.id);
      opts.push({
        id: sourceCourse.id,
        name: sourceCourse.name,
        isSameCourse: true,
      });
    }
    for (const c of linkedCourses || []) {
      if (c?.id && !seen.has(c.id)) {
        seen.add(c.id);
        opts.push({
          id: c.id,
          name: c.name,
          isSameCourse: false,
        });
      }
    }
    return opts;
  }, [sourceCourse, linkedCourses]);

  const showOriginalOption = useMemo(() => {
    if (!sourceStartTime) return false;
    const origDate = parseUTCDate(sourceStartTime);
    return !isSameLocalCalendarDay(origDate, new Date());
  }, [sourceStartTime]);

  const hasTargets = targetOptions.length > 0;

  const reset = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setSelectedId(targetOptions[0]?.id ?? null);
    setDateMode("now");
    const nextWeek = new Date();
    nextWeek.setDate(nextWeek.getDate() + 7);
    setCustomDateTime(toDatetimeLocalValue(nextWeek));
    setError("");
    setConflictData(null);
    setSelectedConflictSessionId(null);
    setConfirmReplace(false);
    setDone(null);
    setLoading(false);
  };

  const handleOpen = () => {
    reset();
    setOpen(true);
  };

  const handleClose = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setOpen(false);
    setError("");
    setConflictData(null);
    setDone(null);
    setLoading(false);
    requestAnimationFrame(() => {
      triggerRef.current?.focus();
    });
  };

  // Focus dialog and support Escape to close
  useEffect(() => {
    if (!open) return;
    const timer = requestAnimationFrame(() => {
      dialogRef.current?.focus();
    });
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !loading) {
        e.preventDefault();
        handleClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, loading]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  const resolveTargetStartTimeISO = () => {
    if (dateMode === "now") return null;
    if (dateMode === "original" && sourceStartTime) {
      return parseUTCDate(sourceStartTime).toISOString();
    }
    if (dateMode === "custom") {
      return parseDatetimeLocalToISO(customDateTime);
    }
    return null;
  };

  const applyQuickOffsetDays = (days) => {
    const base = sourceStartTime && dateMode === "original"
      ? parseUTCDate(sourceStartTime)
      : new Date();
    const shifted = new Date(base.getTime());
    shifted.setDate(shifted.getDate() + days);
    setDateMode("custom");
    setCustomDateTime(toDatetimeLocalValue(shifted));
  };

  const doReplicate = async (strategy = "ask", explicitTargetSessionId = null) => {
    if (!selectedId) return;

    const targetStartTimeISO = resolveTargetStartTimeISO();
    if (dateMode === "custom" && !targetStartTimeISO) {
      setError("Please select a valid date and time.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const payload = {
        source_session_id: sourceSessionId,
        target_course_id: selectedId,
        conflict_strategy: strategy,
      };
      if (targetStartTimeISO) {
        payload.target_start_time = targetStartTimeISO;
      }
      if (explicitTargetSessionId) {
        payload.target_session_id = explicitTargetSessionId;
      }

      const res = await API.post("/sessions/replicate/", payload);

      if (res.data.status === "conflict" || res.data.status === "skipped") {
        const existingList = res.data.existing_sessions || [];
        setConflictData({
          targetDate: res.data.target_date,
          existingSessions: existingList,
        });
        setSelectedConflictSessionId(
          existingList[existingList.length - 1]?.id ?? res.data.existing_session_id ?? null
        );
        setLoading(false);
        return;
      }

      setConflictData(null);
      setDone(res.data);
      setLoading(false);
      onSuccess?.(res.data);
      closeTimerRef.current = setTimeout(() => {
        handleClose();
      }, 1600);
    } catch (err) {
      setError(err.response?.data?.error || "Replication failed. Please try again.");
      setLoading(false);
    }
  };

  const selectedCourse = targetOptions.find((c) => c.id === selectedId);
  const existingSessions = conflictData?.existingSessions || [];
  const activeConflictTargetId =
    selectedConflictSessionId ?? existingSessions[existingSessions.length - 1]?.id ?? null;

  const actionVerb =
    done?.action_taken === "merged"
      ? "merged into"
      : done?.action_taken === "replaced"
      ? "replaced in"
      : "copied to";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleOpen}
        disabled={!hasTargets}
        title={
          !hasTargets
            ? "No target courses available for replication."
            : "Copy this session's attendance to this subject or a linked subject"
        }
        className="replicate-focus-ring"
        style={{
          display: "inline-flex", alignItems: "center", gap: 6,
          padding: "8px 14px", minHeight: 38, borderRadius: 8, fontSize: 13, fontWeight: 600,
          border: `1px solid ${hasTargets ? "var(--purple-glow)" : "var(--glass-border)"}`,
          background: hasTargets ? "var(--purple-glow)" : "transparent",
          color: hasTargets ? "var(--purple)" : "var(--text-muted)",
          opacity: hasTargets ? 1 : 0.55,
          cursor: hasTargets ? "pointer" : "not-allowed",
          transition: "background 0.15s, border-color 0.15s",
          fontFamily: "inherit",
          whiteSpace: "nowrap",
        }}
      >
        <Repeat2 size={14} aria-hidden="true" />
        Replicate
      </button>

      {open && typeof document !== "undefined" && createPortal(
        <div
          onClick={() => { if (!loading) handleClose(); }}
          style={{
            position: "fixed", inset: 0, zIndex: 9999,
            background: "rgba(0,0,0,0.62)",
            backdropFilter: "blur(8px)",
            WebkitBackdropFilter: "blur(8px)",
            display: "flex", alignItems: "center", justifyContent: "center",
            padding: 20,
          }}
        >
          <div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            onClick={(e) => e.stopPropagation()}
            className="glass-a replicate-focus-ring"
            style={{
              width: "100%", maxWidth: 460,
              maxHeight: "90vh", overflowY: "auto",
              padding: "30px 26px",
              display: "flex", flexDirection: "column", gap: 20,
              boxShadow: "0 24px 64px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.08)",
              animation: "popIn 0.2s cubic-bezier(0.34,1.2,0.64,1)",
            }}
          >
            {/* Header */}
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: 10 }}>
              <div style={{
                width: 50, height: 50, borderRadius: 15,
                background: "linear-gradient(135deg, var(--purple), var(--cyan))",
                display: "flex", alignItems: "center", justifyContent: "center",
                boxShadow: "0 0 24px rgba(167,139,250,0.35)",
              }}>
                <Layers size={22} color="#07111F" strokeWidth={2.5} aria-hidden="true" />
              </div>
              <div>
                <h2 id={titleId} style={{ fontSize: 20, fontWeight: 800, letterSpacing: -0.4, margin: 0, color: "var(--text-primary)" }}>
                  {done ? "Attendance Replicated" : conflictData ? "Class Already Exists on That Day" : "Replicate Attendance"}
                </h2>
                <p style={{ color: "var(--text-muted)", fontSize: 13, marginTop: 6, lineHeight: 1.5, marginBottom: 0 }}>
                  {done
                    ? `${done.records_cloned} student record${done.records_cloned !== 1 ? "s" : ""} ${actionVerb} ${done.target_course_name}${done.target_session_number ? ` (Session ${done.target_session_number})` : ""}.`
                    : conflictData
                    ? `${selectedCourse?.name} already has ${existingSessions.length} session${existingSessions.length > 1 ? "s" : ""} on that date. Choose how to proceed:`
                    : "Select a subject and date to copy attendance."}
                </p>
              </div>
            </div>

            {/* Live region for screen readers */}
            <div aria-live="polite" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
              {done
                ? `Replicated ${done.records_cloned} records to ${done.target_course_name}.`
                : error || ""}
            </div>

            {/* ── SUCCESS ── */}
            {done && (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10, padding: "6px 0" }}>
                <div style={{
                  width: 54, height: 54, borderRadius: "50%",
                  background: "rgba(52,211,153,0.15)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                }}>
                  <CheckCircle2 size={28} color="var(--emerald)" aria-hidden="true" />
                </div>
                {done.target_start_time && (
                  <p style={{ fontSize: 12, color: "var(--text-secondary)", margin: 0 }}>
                    Saved for {formatLocalDate(done.target_start_time)}
                  </p>
                )}
                {done.records_skipped_already_present > 0 && (
                  <p style={{ fontSize: 12, color: "var(--text-muted)", margin: 0, textAlign: "center" }}>
                    {done.records_skipped_already_present} already marked present
                  </p>
                )}
                {done.records_skipped_not_enrolled > 0 && (
                  <p style={{ fontSize: 12, color: "var(--text-muted)", margin: 0, textAlign: "center" }}>
                    {done.records_skipped_not_enrolled} skipped — not enrolled in {done.target_course_name}
                  </p>
                )}
              </div>
            )}

            {/* ── CONFLICT RESOLUTION ── */}
            {!done && conflictData && (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {existingSessions.length > 1 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <label htmlFor={conflictSelectId} style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)" }}>
                      Existing session on that day (for Merge / Replace):
                    </label>
                    <select
                      id={conflictSelectId}
                      className="form-input"
                      value={activeConflictTargetId || ""}
                      onChange={(e) => setSelectedConflictSessionId(Number(e.target.value))}
                      style={{ fontSize: 13 }}
                    >
                      {existingSessions.map((s, idx) => (
                        <option key={s.id} value={s.id}>
                          Session {s.session_number ?? idx + 1} · {formatLocalDate(s.start_time)} · {s.present_count} present
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => doReplicate("create_new")}
                  disabled={loading}
                  className="replicate-focus-ring"
                  style={{
                    ...conflictBtnStyle,
                    borderColor: "var(--purple)",
                    background: "var(--purple-glow)",
                  }}
                >
                  <PlusCircle size={18} color="var(--purple)" style={{ flexShrink: 0 }} aria-hidden="true" />
                  <div style={{ flex: 1, textAlign: "left" }}>
                    <div style={{ fontWeight: 700, fontSize: 14, color: "var(--text-primary)" }}>
                      Add as New Class
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
                      Keep existing class(es) and add this as another session on that day
                    </div>
                  </div>
                  <ChevronRight size={16} color="var(--text-muted)" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => doReplicate("merge", activeConflictTargetId)}
                  disabled={loading}
                  className="replicate-focus-ring"
                  style={conflictBtnStyle}
                >
                  <GitMerge size={18} color="var(--emerald)" style={{ flexShrink: 0 }} aria-hidden="true" />
                  <div style={{ flex: 1, textAlign: "left" }}>
                    <div style={{ fontWeight: 700, fontSize: 14, color: "var(--text-primary)" }}>
                      Merge Missing Students
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                      Keep existing attendance and mark any missing students present
                    </div>
                  </div>
                  <ChevronRight size={16} color="var(--text-muted)" aria-hidden="true" />
                </button>

                {!confirmReplace ? (
                  <button
                    type="button"
                    onClick={() => setConfirmReplace(true)}
                    disabled={loading}
                    className="replicate-focus-ring"
                    style={conflictBtnStyle}
                  >
                    <RefreshCw size={18} color="var(--warning)" style={{ flexShrink: 0 }} aria-hidden="true" />
                    <div style={{ flex: 1, textAlign: "left" }}>
                      <div style={{ fontWeight: 700, fontSize: 14, color: "var(--text-primary)" }}>
                        Replace Existing Class
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                        Overwrite the existing session&apos;s attendance with this session&apos;s records
                      </div>
                    </div>
                    <ChevronRight size={16} color="var(--text-muted)" aria-hidden="true" />
                  </button>
                ) : (
                  <div className="alert alert-danger" style={{ margin: 0, display: "flex", flexDirection: "column", gap: 10 }}>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      Confirm overwrite? Existing attendance entries in the selected class will be permanently replaced.
                    </div>
                    <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        onClick={() => setConfirmReplace(false)}
                        disabled={loading}
                        className="btn-secondary"
                        style={{ padding: "6px 12px", fontSize: 12 }}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmReplace(false);
                          doReplicate("replace", activeConflictTargetId);
                        }}
                        disabled={loading}
                        className="btn-danger"
                        style={{ padding: "6px 14px", fontSize: 12 }}
                      >
                        Yes, Replace Class
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ── TARGET COURSE + DATE/TIME SELECTION ── */}
            {!done && !conflictData && (
              <>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)" }}>
                    Target Subject
                  </span>
                  {targetOptions.map((course) => {
                    const active = selectedId === course.id;
                    return (
                      <button
                        key={course.id}
                        type="button"
                        onClick={() => setSelectedId(course.id)}
                        aria-pressed={active}
                        className="replicate-focus-ring"
                        style={{
                          display: "flex", alignItems: "center", gap: 12,
                          padding: "12px 14px", minHeight: 48, borderRadius: 12, width: "100%",
                          border: `1.5px solid ${active ? "var(--purple)" : "var(--glass-border)"}`,
                          background: active ? "var(--purple-glow)" : "var(--glass-c)",
                          cursor: "pointer", fontFamily: "inherit",
                          transition: "border-color 0.15s, background 0.15s",
                        }}
                      >
                        <div style={{
                          width: 34, height: 34, borderRadius: 9, flexShrink: 0,
                          background: active ? "var(--purple-glow)" : "var(--glass-inner)",
                          display: "flex", alignItems: "center", justifyContent: "center",
                          fontWeight: 800, fontSize: 14,
                          color: active ? "var(--purple)" : "var(--text-muted)",
                        }}>
                          {course.name.charAt(0).toUpperCase()}
                        </div>
                        <div style={{ flex: 1, textAlign: "left", minWidth: 0, fontSize: 14, fontWeight: 600, color: active ? "var(--text-primary)" : "var(--text-secondary)", wordBreak: "break-word" }}>
                          {course.name}
                        </div>
                        <div style={{
                          width: 18, height: 18, borderRadius: "50%", flexShrink: 0,
                          border: `2px solid ${active ? "var(--purple)" : "var(--text-muted)"}`,
                          background: active ? "var(--purple)" : "transparent",
                          display: "flex", alignItems: "center", justifyContent: "center",
                          transition: "all 0.15s",
                        }}>
                          {active && <div style={{ width: 6, height: 6, borderRadius: "50%", background: "white" }} />}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Date & Time Picker */}
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)", display: "flex", alignItems: "center", gap: 6 }}>
                    <Calendar size={13} aria-hidden="true" /> Class Date &amp; Time
                  </span>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => setDateMode("now")}
                      aria-pressed={dateMode === "now"}
                      className={`replicate-focus-ring ${dateMode === "now" ? "btn-primary" : "btn-secondary"}`}
                      style={{ padding: "8px 12px", minHeight: 38, fontSize: 12, borderRadius: 8 }}
                    >
                      Today (Now)
                    </button>
                    {showOriginalOption && (
                      <button
                        type="button"
                        onClick={() => setDateMode("original")}
                        aria-pressed={dateMode === "original"}
                        className={`replicate-focus-ring ${dateMode === "original" ? "btn-primary" : "btn-secondary"}`}
                        style={{ padding: "8px 12px", minHeight: 38, fontSize: 12, borderRadius: 8 }}
                      >
                        Original Class Date
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDateMode("custom")}
                      aria-pressed={dateMode === "custom"}
                      className={`replicate-focus-ring ${dateMode === "custom" ? "btn-primary" : "btn-secondary"}`}
                      style={{ padding: "8px 12px", minHeight: 38, fontSize: 12, borderRadius: 8 }}
                    >
                      Pick Date &amp; Time
                    </button>
                  </div>

                  {dateMode === "custom" && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 4 }}>
                      <label htmlFor={customInputId} style={{ fontSize: 12, color: "var(--text-secondary)", fontWeight: 500 }}>
                        Date &amp; Time
                      </label>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                        <input
                          id={customInputId}
                          type="datetime-local"
                          className="form-input replicate-focus-ring"
                          value={customDateTime}
                          onChange={(e) => setCustomDateTime(e.target.value)}
                          style={{ flex: "1 1 200px", minHeight: 42, fontSize: 13 }}
                        />
                        <button
                          type="button"
                          onClick={() => applyQuickOffsetDays(7)}
                          className="btn-secondary replicate-focus-ring"
                          style={{ padding: "8px 12px", minHeight: 42, fontSize: 12, whiteSpace: "nowrap" }}
                        >
                          +1 Week
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Error */}
            {error && (
              <div className="alert alert-danger" role="alert" style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
                <AlertCircle size={14} aria-hidden="true" /> {error}
              </div>
            )}

            {/* Primary Action */}
            {!done && !conflictData && (
              <button
                type="button"
                onClick={() => doReplicate("ask")}
                disabled={!selectedId || loading}
                className="btn-primary replicate-focus-ring"
                style={{ width: "100%", justifyContent: "center", minHeight: 44, padding: "12px 20px", fontSize: 15, gap: 8 }}
              >
                {loading
                  ? <><Loader2 size={16} style={{ animation: "spin 0.9s linear infinite" }} aria-hidden="true" /> Replicating…</>
                  : <><Repeat2 size={15} aria-hidden="true" /> Replicate Attendance</>
                }
              </button>
            )}

            {/* Back / Cancel */}
            {!done && (
              <button
                type="button"
                disabled={loading}
                onClick={conflictData ? () => { setConflictData(null); setError(""); } : handleClose}
                className="btn-secondary replicate-focus-ring"
                style={{
                  width: "100%", justifyContent: "center", fontSize: 13, minHeight: 42,
                  borderTop: "1px solid var(--glass-inner)", borderRadius: 0,
                  borderLeft: "none", borderRight: "none", borderBottom: "none",
                  paddingTop: 16, marginTop: 2,
                }}
              >
                {conflictData ? "← Go Back" : "Cancel"}
              </button>
            )}
          </div>
        </div>
      , document.body)}

      <style>{`
        @keyframes popIn { from { transform: scale(0.92); opacity: 0 } to { transform: scale(1); opacity: 1 } }
        @keyframes spin  { to { transform: rotate(360deg) } }
        .replicate-focus-ring:focus-visible {
          outline: 2px solid var(--purple);
          outline-offset: 2px;
        }
      `}</style>
    </>
  );
}

const conflictBtnStyle = {
  display: "flex", alignItems: "center", gap: 12,
  padding: "13px 16px", minHeight: 54, borderRadius: 12, width: "100%",
  border: "1.5px solid var(--glass-border)",
  background: "var(--glass-c)",
  cursor: "pointer", fontFamily: "inherit",
  transition: "border-color 0.15s, background 0.15s",
};
