import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  X, Mail, Calendar, Send, CheckCircle2, XCircle, RefreshCw, AlertCircle, Clock, ShieldCheck, RotateCcw
} from "lucide-react";
import API from "../../services/api";
import AnimatedPresence from "../ui/AnimatedPresence";
import ConfirmModal from "../ui/ConfirmModal";
import { SkeletonBlock } from "../ui/Skeleton";
import ProgressRing from "../ProgressRing";
import TierBadge from "./TierBadge";
import { formatLocalDate } from "../../utils/date";
import { useToast } from "../ui/ToastProvider";

export default function StudentDrawer({
  open,
  courseId,
  studentId,
  onClose,
  onAttendanceChanged,
}) {
  const toast = useToast();
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [togglingSessionId, setTogglingSessionId] = useState(null);

  const [customNote, setCustomNote] = useState("");
  const [sendingNotice, setSendingNotice] = useState(false);
  const [cooldownInfo, setCooldownInfo] = useState(null);
  const [clearanceReason, setClearanceReason] = useState("Borderline grace");
  const [clearing, setClearing] = useState(false);
  const [revokeConfirmOpen, setRevokeConfirmOpen] = useState(false);

  const fetchProfile = useCallback(async ({ silent = false } = {}) => {
    if (!courseId || !studentId) return;
    if (!silent) setLoading(true);
    setError("");
    try {
      const res = await API.get(`/reports/course/${courseId}/student/${studentId}/`);
      setProfile(res.data);
    } catch (err) {
      setError(err.response?.data?.error || "Failed to load student profile.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [courseId, studentId]);

  useEffect(() => {
    if (open && courseId && studentId) {
      setCooldownInfo(null);
      setCustomNote("");
      fetchProfile();
    }
  }, [open, courseId, studentId, fetchProfile]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const handleOverride = async (sessionId, currentlyPresent) => {
    setTogglingSessionId(sessionId);
    try {
      await API.post("/attendance/override/", {
        student_id: studentId,
        session_id: sessionId,
        action: currentlyPresent ? "absent" : "present",
      });
      await fetchProfile({ silent: true });
      onAttendanceChanged?.();
      toast.success(`Marked ${currentlyPresent ? "absent" : "present"}.`);
    } catch {
      toast.error("Failed to override attendance.");
    } finally {
      setTogglingSessionId(null);
    }
  };

  const handleSendNotice = async (force = false) => {
    setSendingNotice(true);
    setCooldownInfo(null);
    try {
      await API.post("/reports/notify-student/", {
        course_id: courseId,
        student_id: studentId,
        custom_note: customNote.trim(),
        force,
      });
      toast.success(`Warning notice sent to ${profile?.student?.email}.`);
      setCustomNote("");
      await fetchProfile({ silent: true });
    } catch (err) {
      if (err.response?.status === 429) {
        setCooldownInfo(err.response.data);
      } else {
        toast.error(err.response?.data?.error || "Failed to send warning notice.");
      }
    } finally {
      setSendingNotice(false);
    }
  };

  const handleGrantClearance = async () => {
    setClearing(true);
    try {
      await API.post("/attendance/clearance/", {
        course_id: courseId,
        student_id: studentId,
        margin: 5,
        reason: clearanceReason.trim(),
      });
      toast.success("Student cleared to 75%.");
      await fetchProfile({ silent: true });
      onAttendanceChanged?.();
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to clear student.");
    } finally {
      setClearing(false);
    }
  };

  const handleRevokeClearance = async () => {
    setClearing(true);
    try {
      await API.post("/attendance/clearance/revoke/", {
        course_id: courseId,
        student_id: studentId,
      });
      setRevokeConfirmOpen(false);
      toast.success("Attendance clearance revoked.");
      await fetchProfile({ silent: true });
      onAttendanceChanged?.();
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to revoke clearance.");
    } finally {
      setClearing(false);
    }
  };

  const pct = profile?.attendance_percentage ?? 0;
  const rawPct =
    typeof profile?.raw_attendance_percentage === "number"
      ? profile.raw_attendance_percentage
      : pct;
  const isCleared = Boolean(profile?.is_cleared);
  const ringColor = isCleared || pct >= 75 ? "var(--emerald)" : "var(--danger)";

  return createPortal(
    <AnimatedPresence
      show={open}
      duration={200}
      enterClass="ui-backdrop-in"
      exitClass="ui-backdrop-out"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1150,
        background: "rgba(6, 11, 24, 0.58)",
        backdropFilter: "blur(6px)",
        WebkitBackdropFilter: "blur(6px)",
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
          aria-label="Student Attendance Profile"
          className={open ? "ui-drawer-in" : "ui-drawer-out"}
          style={{
            width: "min(480px, 100vw)",
            height: "100%",
            background: "var(--bg-surface)",
            borderLeft: "1px solid var(--glass-border)",
            padding: 24,
            display: "flex",
            flexDirection: "column",
            gap: 18,
            overflowY: "auto",
            boxShadow: "-18px 0 54px rgba(0, 0, 0, 0.45)",
          }}
        >
          {/* Header */}
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "var(--emerald)", textTransform: "uppercase", letterSpacing: "0.6px" }}>
                Student 360 · {profile?.course_name || "Course"}
              </div>
              <h2 style={{ margin: "4px 0 2px", fontSize: 19, fontWeight: 800, color: "var(--text-primary)", wordBreak: "break-word" }}>
                {profile?.student?.full_name || profile?.student?.registration_number || "Student Details"}
              </h2>
              {profile?.student && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, fontSize: 12, color: "var(--text-muted)" }}>
                  <span style={{ fontFamily: "monospace", color: "var(--cyan)", fontWeight: 600 }}>
                    {profile.student.registration_number}
                  </span>
                  <span>·</span>
                  <span>{profile.student.email}</span>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close student drawer"
              className="btn-secondary"
              style={{ padding: 8, borderRadius: 10, minHeight: 40, minWidth: 40, justifyContent: "center" }}
            >
              <X size={16} />
            </button>
          </div>

          {loading ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <SkeletonBlock height={92} radius={14} />
              <SkeletonBlock height={56} radius={12} />
              <SkeletonBlock height={220} radius={14} />
            </div>
          ) : error ? (
            <div className="alert alert-danger" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <AlertCircle size={16} /> {error}
              </span>
              <button type="button" className="btn-secondary" onClick={() => fetchProfile()} style={{ padding: "6px 12px", fontSize: 12 }}>
                <RefreshCw size={12} /> Retry
              </button>
            </div>
          ) : profile ? (
            <>
              {/* Summary Ring Card */}
              <div
                className="glass-a"
                style={{
                  padding: 16,
                  borderRadius: 14,
                  display: "flex",
                  alignItems: "center",
                  gap: 16,
                }}
              >
                <div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                  <ProgressRing pct={pct} size={68} stroke={6} color={ringColor} />
                  <span style={{ position: "absolute", fontSize: 13, fontWeight: 800, color: "var(--text-primary)" }}>
                    {Math.round(pct)}%
                  </span>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
                    <TierBadge percentage={pct} isCleared={isCleared} compact />
                    <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
                      {profile.attended_count} / {profile.total_sessions} sessions
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                    {profile.safety_message}
                  </p>
                </div>
              </div>

              {/* Active Grace Clearance Card */}
              {isCleared && (
                <div
                  style={{
                    background: "var(--tier-safe-bg)",
                    border: "1px solid var(--tier-safe-border)",
                    borderRadius: 14,
                    padding: 14,
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 700, color: "var(--tier-safe)" }}>
                      <ShieldCheck size={15} /> Cleared to 75% (Grace)
                    </span>
                    <button
                      type="button"
                      onClick={() => setRevokeConfirmOpen(true)}
                      disabled={clearing}
                      className="btn-secondary"
                      style={{ padding: "5px 10px", fontSize: 11.5 }}
                    >
                      <RotateCcw size={12} /> Revoke
                    </button>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                    Actual attendance: <strong>{rawPct.toFixed(1)}%</strong> ({profile.attended_count} / {profile.total_sessions} classes).
                    {profile.clearance?.cleared_by && ` Cleared by ${profile.clearance.cleared_by}`}
                    {profile.clearance?.cleared_at && ` on ${formatLocalDate(profile.clearance.cleared_at, false)}`}.
                    {profile.clearance?.reason && (
                      <div style={{ marginTop: 4, fontStyle: "italic" }}>Reason: {profile.clearance.reason}</div>
                    )}
                  </div>
                </div>
              )}

              {/* Borderline Clearance Grant Card */}
              {!isCleared && profile.is_borderline && (
                <div
                  style={{
                    background: "var(--glass-b)",
                    border: "1px solid var(--tier-safe-border)",
                    borderRadius: 14,
                    padding: 14,
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 700, color: "var(--tier-safe)" }}>
                    <ShieldCheck size={15} /> Eligible for Borderline Clearance ({rawPct.toFixed(1)}% → 75%)
                  </div>
                  <input
                    type="text"
                    maxLength={255}
                    className="form-input"
                    value={clearanceReason}
                    onChange={(e) => setClearanceReason(e.target.value)}
                    placeholder="Optional reason (e.g. Borderline grace, medical note)…"
                    style={{ fontSize: 12.5 }}
                  />
                  <button
                    type="button"
                    onClick={handleGrantClearance}
                    disabled={clearing}
                    className="btn-primary teacher-touch-btn"
                    style={{ width: "100%", justifyContent: "center", fontSize: 13 }}
                  >
                    <ShieldCheck size={14} /> {clearing ? "Clearing…" : "Clear Student to 75%"}
                  </button>
                </div>
              )}

              {/* Send Direct Notice (when below 75% and not cleared) */}
              {!isCleared && pct < 75 && profile.total_sessions > 0 && (
                <div
                  style={{
                    background: "var(--glass-b)",
                    border: "1px solid var(--glass-border)",
                    borderRadius: 14,
                    padding: 14,
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 700, color: "var(--text-primary)" }}>
                    <Mail size={14} color="var(--warning)" /> Send Personalised Warning
                  </div>
                  <textarea
                    rows={2}
                    maxLength={500}
                    className="form-input"
                    value={customNote}
                    onChange={(e) => setCustomNote(e.target.value)}
                    placeholder="Optional note from instructor (e.g. Please see me after class)…"
                    style={{ fontSize: 12.5, resize: "vertical" }}
                  />
                  {cooldownInfo && (
                    <div className="alert alert-warning" style={{ margin: 0, fontSize: 12, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <span>Notified recently ({formatLocalDate(cooldownInfo.last_sent_at)}).</span>
                      <button
                        type="button"
                        onClick={() => handleSendNotice(true)}
                        disabled={sendingNotice}
                        className="btn-secondary"
                        style={{ padding: "4px 10px", fontSize: 11.5 }}
                      >
                        Send Anyway
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => handleSendNotice(false)}
                    disabled={sendingNotice}
                    className="btn-primary teacher-touch-btn"
                    style={{ width: "100%", justifyContent: "center", fontSize: 13 }}
                  >
                    <Send size={13} /> {sendingNotice ? "Sending…" : "Send Warning Email"}
                  </button>
                </div>
              )}

              {/* Session Timeline */}
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                    <Calendar size={14} color="var(--cyan)" /> Session Timeline
                  </h3>
                  <span className="text-meta" style={{ fontSize: 11 }}>Click to override</span>
                </div>

                {profile.session_log?.length === 0 ? (
                  <p className="text-meta" style={{ margin: 0 }}>No sessions held yet in this course.</p>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {[...(profile.session_log || [])].reverse().map((s) => {
                      const isBusy = togglingSessionId === s.session_id;
                      return (
                        <div
                          key={s.session_id}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 10,
                            padding: "10px 12px",
                            borderRadius: 10,
                            background: "var(--glass-c)",
                            border: "1px solid var(--glass-border)",
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)", display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                              <span>Session {s.session_number}</span>
                              {s.topic && (
                                <span style={{ fontSize: 11.5, color: "var(--text-secondary)", fontWeight: 500 }}>
                                  · {s.topic}
                                </span>
                              )}
                              {s.is_replicated && (
                                <span className="badge badge-warning" style={{ fontSize: 10, padding: "1px 6px" }}>
                                  Replicated
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2, display: "flex", alignItems: "center", gap: 6 }}>
                              <Clock size={11} /> {formatLocalDate(s.start_time)}
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleOverride(s.session_id, s.present)}
                            className={s.present ? "badge badge-good" : "badge badge-defaulter"}
                            title={`Click to mark ${s.present ? "Absent" : "Present"}`}
                            style={{
                              cursor: isBusy ? "wait" : "pointer",
                              padding: "6px 10px",
                              minHeight: 34,
                              fontSize: 12,
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 5,
                              border: "1px solid transparent",
                            }}
                          >
                            {s.present ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                            {isBusy ? "…" : s.present ? "Present" : "Absent"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Notification History */}
              {profile.notification_logs?.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <h3 style={{ margin: 0, fontSize: 13, fontWeight: 700, display: "flex", alignItems: "center", gap: 6, color: "var(--text-secondary)" }}>
                    <ShieldCheck size={14} color="var(--emerald)" /> Recent Notices Sent
                  </h3>
                  {profile.notification_logs.map((lg) => (
                    <div
                      key={lg.id}
                      style={{
                        padding: "8px 12px",
                        borderRadius: 8,
                        background: "var(--glass-c)",
                        border: "1px solid var(--glass-inner)",
                        fontSize: 12,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                        <span style={{ fontWeight: 600 }}>{lg.tier} Notice ({lg.status})</span>
                        <span style={{ color: "var(--text-muted)" }}>{formatLocalDate(lg.sent_at)}</span>
                      </div>
                      {lg.custom_note && (
                        <div style={{ color: "var(--text-secondary)", marginTop: 4, fontStyle: "italic" }}>
                          "{lg.custom_note}"
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </aside>
        <ConfirmModal
          open={revokeConfirmOpen}
          title="Revoke Attendance Clearance?"
          description={`This restores ${profile?.student?.full_name || "this student"}'s actual attendance percentage (${rawPct.toFixed(1)}%).`}
          confirmLabel="Revoke Clearance"
          variant="danger"
          loading={clearing}
          onConfirm={handleRevokeClearance}
          onCancel={() => !clearing && setRevokeConfirmOpen(false)}
        />
      </div>
    </AnimatedPresence>,
    document.body
  );
}
