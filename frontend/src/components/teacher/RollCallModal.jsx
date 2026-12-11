import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { X, Search, CheckCircle2, XCircle, ClipboardCheck } from "lucide-react";
import AnimatedPresence from "../ui/AnimatedPresence";
import { getStudentDisplayName, getStudentRegNo, sortStudentsByRegNo } from "../../utils/studentSort";

export default function RollCallModal({
  open,
  courseName,
  students = [],
  onToggleStudent,
  onClose,
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const sorted = useMemo(() => sortStudentsByRegNo(students), [students]);
  const presentCount = useMemo(() => sorted.filter((s) => s.is_present).length, [sorted]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sorted.filter((st) => {
      if (filter === "absent" && st.is_present) return false;
      if (filter === "present" && !st.is_present) return false;
      if (!q) return true;
      return (
        getStudentRegNo(st).toLowerCase().includes(q) ||
        (st.full_name || "").toLowerCase().includes(q) ||
        (st.email || "").toLowerCase().includes(q)
      );
    });
  }, [sorted, search, filter]);

  return createPortal(
    <AnimatedPresence
      show={open}
      duration={200}
      enterClass="ui-backdrop-in"
      exitClass="ui-backdrop-out"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1200,
        background: "rgba(6, 11, 24, 0.72)",
        backdropFilter: "blur(10px)",
        WebkitBackdropFilter: "blur(10px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Manual Roll-Call Grid"
        className={open ? "ui-modal-in" : "ui-modal-out"}
        style={{
          width: "min(980px, 100%)",
          maxHeight: "90vh",
          background: "var(--bg-surface)",
          border: "1px solid var(--glass-border)",
          borderRadius: 20,
          padding: 22,
          display: "flex",
          flexDirection: "column",
          gap: 16,
          boxShadow: "0 24px 64px rgba(0, 0, 0, 0.45)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ width: 40, height: 40, borderRadius: 12, background: "var(--emerald-dim)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <ClipboardCheck size={20} color="var(--emerald)" />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Quick Roll-Call · {courseName}</h2>
              <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-muted)" }}>
                Tap any student card to toggle Present / Absent · {presentCount} of {sorted.length} present
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="btn-secondary"
            style={{ padding: "8px 14px", fontSize: 13 }}
          >
            <X size={15} /> Done
          </button>
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <div style={{ position: "relative", flex: "1 1 220px" }}>
            <Search size={14} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
            <input
              type="search"
              className="form-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter roll-call list…"
              style={{ paddingLeft: 34, fontSize: 13 }}
            />
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            {[
              { id: "all", label: `All (${sorted.length})` },
              { id: "absent", label: `Unmarked (${sorted.length - presentCount})` },
              { id: "present", label: `Present (${presentCount})` },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={filter === item.id ? "btn-primary" : "btn-secondary"}
                style={{ padding: "7px 12px", fontSize: 12 }}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rollcall-grid" style={{ overflowY: "auto", paddingRight: 2 }}>
          {visible.map((st) => {
            const present = Boolean(st.is_present);
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => onToggleStudent?.(st.id, present)}
                aria-pressed={present}
                style={{
                  textAlign: "left",
                  fontFamily: "inherit",
                  padding: "12px 14px",
                  minHeight: 68,
                  borderRadius: 12,
                  cursor: "pointer",
                  background: present ? "var(--tier-safe-bg)" : "var(--glass-c)",
                  border: `1.5px solid ${present ? "var(--tier-safe-border)" : "var(--glass-border)"}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  transition: "transform 120ms ease, background 150ms ease, border-color 150ms ease",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontFamily: "monospace", fontWeight: 700, color: "var(--cyan)" }}>
                    {getStudentRegNo(st)}
                  </div>
                  <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {getStudentDisplayName(st)}
                  </div>
                </div>
                {present ? (
                  <CheckCircle2 size={20} color="var(--tier-safe)" style={{ flexShrink: 0 }} />
                ) : (
                  <XCircle size={20} color="var(--text-muted)" style={{ flexShrink: 0 }} />
                )}
              </button>
            );
          })}
        </div>
      </div>
    </AnimatedPresence>,
    document.body
  );
}
