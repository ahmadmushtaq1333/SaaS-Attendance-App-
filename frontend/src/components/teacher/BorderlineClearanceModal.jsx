import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ShieldCheck, X, ArrowRight } from "lucide-react";
import API from "../../services/api";
import AnimatedPresence from "../ui/AnimatedPresence";
import { useToast } from "../ui/ToastProvider";
import { getStudentDisplayName, getStudentRegNo } from "../../utils/studentSort";

const QUICK_REASONS = [
  "Borderline grace",
  "Medical documentation",
  "University event",
];

/**
 * Reusable modal for granting grace clearance (to 75%) to one or multiple
 * borderline students (within an adjustable 0.5%–5.0% margin below 75%).
 */
export default function BorderlineClearanceModal({
  open,
  courseId,
  courseName = "",
  students = [],
  totalSessions = 0,
  margin = 4,
  onClose,
  onCleared,
}) {
  const toast = useToast();
  const [reason, setReason] = useState("Borderline grace");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setReason("Borderline grace");
      setSubmitting(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !submitting) onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, submitting, onClose]);

  const handleConfirm = async () => {
    if (!courseId || students.length === 0) return;
    setSubmitting(true);
    try {
      const payload =
        students.length === 1
          ? {
              course_id: Number(courseId),
              student_id: students[0].id,
              margin: Number(margin),
              reason: reason.trim(),
            }
          : {
              course_id: Number(courseId),
              student_ids: students.map((s) => s.id),
              margin: Number(margin),
              reason: reason.trim(),
            };
      const res = await API.post("/attendance/clearance/", payload);
      toast.success(res.data?.message || `Cleared ${students.length} student(s) to 75%.`);
      onCleared?.(res.data);
      onClose?.();
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to clear attendance.");
    } finally {
      setSubmitting(false);
    }
  };

  if (typeof document === "undefined") return null;

  const isSingle = students.length === 1;

  return createPortal(
    <AnimatedPresence
      show={Boolean(open)}
      duration={190}
      enterClass="ui-backdrop-in"
      exitClass="ui-backdrop-out"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1260,
        background: "rgba(6, 11, 24, 0.65)",
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Clear Attendance to 75%"
        className={open ? "ui-modal-in" : "ui-modal-out"}
        style={{
          width: "100%",
          maxWidth: 500,
          maxHeight: "90vh",
          overflowY: "auto",
          background: "var(--bg-surface)",
          border: "1px solid var(--glass-border)",
          borderRadius: 18,
          padding: 22,
          display: "flex",
          flexDirection: "column",
          gap: 16,
          boxShadow: "0 24px 64px rgba(0, 0, 0, 0.45)",
        }}
      >
        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 12,
                background: "var(--tier-safe-bg)",
                border: "1px solid var(--tier-safe-border)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <ShieldCheck size={20} color="var(--tier-safe)" />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>
                {isSingle ? "Clear Student to 75%" : `Clear ${students.length} Students to 75%`}
              </h3>
              <p style={{ margin: "2px 0 0", fontSize: 12.5, color: "var(--text-muted)" }}>
                {courseName ? `${courseName} · ` : ""}Within {margin}% margin ({75 - Number(margin)}%–74.9%)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => !submitting && onClose?.()}
            aria-label="Close clearance modal"
            className="btn-secondary"
            style={{ padding: 7 }}
          >
            <X size={15} />
          </button>
        </div>

        {/* Info note */}
        <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
          Real class-by-class attendance marks stay untouched. Cleared students appear as{" "}
          <strong style={{ color: "var(--tier-safe)" }}>Cleared (75%)</strong> with their actual
          percentage transparently noted, are removed from At-Risk warnings, and can be revoked anytime.
        </p>

        {/* Preview list */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
            maxHeight: 185,
            overflowY: "auto",
            padding: 10,
            borderRadius: 12,
            background: "var(--glass-c)",
            border: "1px solid var(--glass-border)",
          }}
        >
          {students.map((st) => {
            const rawPct =
              typeof st.raw_attendance_percentage === "number"
                ? st.raw_attendance_percentage
                : Number(st.attendance_percentage) || 0;
            const sessTotal = totalSessions || st.total_sessions || 0;
            return (
              <div
                key={st.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 10,
                  padding: "6px 8px",
                  borderRadius: 8,
                  background: "var(--glass-b)",
                  fontSize: 12.5,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {getStudentDisplayName(st)}
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)", fontFamily: "monospace" }}>
                    {getStudentRegNo(st)}
                    {sessTotal > 0 && st.attended_count !== undefined ? ` · ${st.attended_count}/${sessTotal}` : ""}
                  </div>
                </div>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>
                  <span style={{ color: "var(--tier-warning)", fontWeight: 600 }}>{rawPct.toFixed(1)}%</span>
                  <ArrowRight size={12} color="var(--text-muted)" />
                  <span style={{ color: "var(--tier-safe)", fontWeight: 700 }}>75.0%</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Optional Reason + Quick Chips */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label htmlFor="clearance-reason" className="text-meta" style={{ fontSize: 12, fontWeight: 600 }}>
            Reason / Note (optional, visible to student &amp; admins)
          </label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {QUICK_REASONS.map((chip) => {
              const active = reason === chip;
              return (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setReason(chip)}
                  className={active ? "btn-primary" : "btn-secondary"}
                  style={{ padding: "5px 10px", fontSize: 11.5, borderRadius: 8 }}
                >
                  {chip}
                </button>
              );
            })}
          </div>
          <input
            id="clearance-reason"
            type="text"
            maxLength={255}
            className="form-input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Borderline grace, medical note…"
            style={{ fontSize: 13 }}
          />
        </div>

        {/* Actions */}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="btn-secondary"
            style={{ padding: "9px 16px" }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={submitting || students.length === 0}
            className="btn-primary"
            style={{ padding: "9px 18px" }}
          >
            <ShieldCheck size={15} />
            {submitting
              ? "Clearing…"
              : isSingle
              ? "Clear to 75%"
              : `Clear ${students.length} Students`}
          </button>
        </div>
      </div>
    </AnimatedPresence>,
    document.body
  );
}
