import { useState, useEffect } from "react";
import { Calendar, Clock, CheckCircle2, XCircle } from "lucide-react";
import { formatSessionDateTime } from "../../utils/date";

/**
 * Restrained Quorum-native session matrix for Course Detail.
 * Uses sapphire blue (Present) and muted coral red (Absent) matching the Student home KPIs.
 */
export default function AttendanceHeatmap({ sessionLog = [] }) {
  const [selectedId, setSelectedId] = useState(null);

  useEffect(() => {
    if (!sessionLog.length) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !sessionLog.some((s) => s.session_id === selectedId)) {
      setSelectedId(sessionLog[sessionLog.length - 1].session_id);
    }
  }, [sessionLog, selectedId]);

  if (!sessionLog.length) return null;

  const selected = sessionLog.find((s) => s.session_id === selectedId) || sessionLog[sessionLog.length - 1];
  const presentCount = sessionLog.filter((s) => s.present).length;
  const absentCount = sessionLog.length - presentCount;
  const selectedDt = formatSessionDateTime(selected);

  const presentBorder = "rgba(79, 142, 247, 0.34)";
  const presentBg = "var(--emerald-dim)";

  return (
    <div
      className="glass-b"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 14,
        padding: "18px 20px",
        borderRadius: 16,
      }}
    >
      {/* Minimal Header & Legend */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)", letterSpacing: "-0.01em" }}>
          Session Overview
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 14,
            fontSize: 12,
            color: "var(--text-muted)",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: 2,
                background: "var(--emerald)",
                display: "inline-block",
              }}
            />
            {presentCount} Present
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: 2,
                background: "var(--tier-critical)",
                display: "inline-block",
              }}
            />
            {absentCount} Absent
          </span>
        </div>
      </div>

      {/* Hairline Session Index Strip */}
      <div
        role="listbox"
        aria-label="Course session matrix"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(32px, 1fr))",
          gap: 6,
        }}
      >
        {sessionLog.map((s) => {
          const isSelected = selected?.session_id === s.session_id;
          const dt = formatSessionDateTime(s);
          const label = `Session ${s.session_number ?? s.session_id}: ${s.present ? "Present" : "Absent"} on ${dt.date} at ${dt.time}`;
          return (
            <button
              key={s.session_id}
              type="button"
              role="option"
              aria-selected={isSelected}
              aria-label={label}
              title={label}
              onClick={() => setSelectedId(s.session_id)}
              style={{
                height: 30,
                borderRadius: 6,
                border: `1px solid ${
                  isSelected
                    ? s.present
                      ? "var(--emerald)"
                      : "var(--tier-critical)"
                    : s.present
                    ? presentBorder
                    : "var(--tier-critical-border)"
                }`,
                background: s.present ? presentBg : "var(--tier-critical-bg)",
                color: s.present ? "var(--emerald)" : "var(--tier-critical)",
                boxShadow: isSelected
                  ? `0 0 0 2px ${s.present ? "rgba(79, 142, 247, 0.18)" : "rgba(248, 113, 113, 0.18)"}`
                  : "none",
                fontSize: 11.5,
                fontWeight: isSelected ? 700 : 600,
                fontVariantNumeric: "tabular-nums",
                cursor: "pointer",
                padding: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                transition: "border-color 150ms ease, box-shadow 150ms ease",
                fontFamily: "inherit",
              }}
            >
              {s.session_number ?? s.session_id}
            </button>
          );
        })}
      </div>

      {/* Selected Session Hairline Inspector */}
      {selected && (
        <div
          key={selected.session_id}
          className="ui-fade-in"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            paddingTop: 12,
            borderTop: "1px solid var(--glass-inner)",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: "1 1 200px" }}>
            {selected.present ? (
              <CheckCircle2 size={16} color="var(--emerald)" style={{ flexShrink: 0 }} />
            ) : (
              <XCircle size={16} color="var(--tier-critical)" style={{ flexShrink: 0 }} />
            )}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>
                Session {selected.session_number ?? selected.session_id}
                {selected.topic ? (
                  <span style={{ fontWeight: 400, color: "var(--text-secondary)" }}>
                    {" "}— {selected.topic}
                  </span>
                ) : null}
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  fontSize: 12,
                  color: "var(--text-muted)",
                  marginTop: 2,
                  fontVariantNumeric: "tabular-nums",
                  flexWrap: "wrap",
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Calendar size={12} /> {selectedDt.date}
                </span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Clock size={12} /> {selectedDt.time}
                </span>
              </div>
            </div>
          </div>

          <span
            style={{
              fontSize: 12,
              fontWeight: 600,
              padding: "3px 10px",
              borderRadius: 99,
              background: selected.present ? presentBg : "var(--tier-critical-bg)",
              color: selected.present ? "var(--emerald)" : "var(--tier-critical)",
              border: `1px solid ${selected.present ? presentBorder : "var(--tier-critical-border)"}`,
              flexShrink: 0,
            }}
          >
            {selected.present ? "Present" : "Absent"}
          </span>
        </div>
      )}
    </div>
  );
}
