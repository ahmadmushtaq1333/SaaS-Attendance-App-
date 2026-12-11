import { useMemo, useState } from "react";
import { Search, Users, Radio, Clock, CheckCircle2, XCircle, ArrowUpDown, ChevronRight } from "lucide-react";
import { compareStudentsByRegNo, getStudentDisplayName, getStudentRegNo } from "../../utils/studentSort";
import { SkeletonTable } from "../ui/Skeleton";

export default function RosterPanel({
  roster,
  loading = false,
  recentScans = [],
  sessionStartTime = null,
  searchInputRef = null,
  onToggleStudent,
  onOpenStudent,
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all"); // "all" | "present" | "absent"
  const [sortBy, setSortBy] = useState("reg"); // "reg" | "scan_time"

  const students = useMemo(() => roster?.students || [], [roster?.students]);
  const presentCount = useMemo(
    () => students.filter((s) => s.is_present).length,
    [students]
  );
  const absentCount = students.length - presentCount;

  const sessionStartMs = sessionStartTime ? new Date(sessionStartTime).getTime() : null;

  const isLateScan = (markedAt) => {
    if (!markedAt || !sessionStartMs || Number.isNaN(sessionStartMs)) return false;
    const scanMs = new Date(markedAt).getTime();
    return scanMs - sessionStartMs > 10 * 60 * 1000;
  };

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = students.filter((st) => {
      if (filter === "present" && !st.is_present) return false;
      if (filter === "absent" && st.is_present) return false;
      if (!q) return true;
      const reg = getStudentRegNo(st).toLowerCase();
      const name = (st.full_name || "").toLowerCase();
      const email = (st.email || "").toLowerCase();
      return reg.includes(q) || name.includes(q) || email.includes(q);
    });

    if (sortBy === "scan_time") {
      return [...list].sort((a, b) => {
        if (a.is_present !== b.is_present) return a.is_present ? -1 : 1;
        if (a.marked_at && b.marked_at) {
          return new Date(b.marked_at).getTime() - new Date(a.marked_at).getTime();
        }
        return compareStudentsByRegNo(a, b);
      });
    }
    return [...list].sort(compareStudentsByRegNo);
  }, [students, search, filter, sortBy]);

  return (
    <div
      className="glass-b panel-pad"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 14,
        borderRadius: 16,
      }}
    >
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Users size={17} color="var(--cyan)" />
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Live Class Roster</h3>
          <span className="badge badge-good" style={{ fontSize: 11 }}>
            {presentCount} / {students.length}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setSortBy((prev) => (prev === "reg" ? "scan_time" : "reg"))}
          className="btn-secondary"
          style={{ padding: "6px 10px", fontSize: 12, gap: 5 }}
          title="Toggle sort order"
        >
          <ArrowUpDown size={13} />
          {sortBy === "reg" ? "Sorted: Reg No." : "Sorted: Recent Scans"}
        </button>
      </div>

      {/* Real-time Scan Feed */}
      {recentScans.length > 0 && (
        <div
          aria-live="polite"
          style={{
            padding: "10px 12px",
            borderRadius: 12,
            background: "var(--emerald-dim)",
            border: "1px solid rgba(79, 142, 247, 0.25)",
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, fontWeight: 700, color: "var(--emerald)" }}>
            <Radio size={13} /> Live Scan Feed
          </div>
          <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 2 }}>
            {recentScans.slice(0, 5).map((scan) => (
              <div
                key={scan.id}
                className="scan-feed-enter"
                style={{
                  flexShrink: 0,
                  padding: "6px 10px",
                  borderRadius: 8,
                  background: "var(--glass-a)",
                  border: "1px solid var(--glass-border)",
                  fontSize: 12,
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <CheckCircle2 size={12} color="var(--emerald)" />
                <span style={{ fontWeight: 600 }}>{scan.name}</span>
                <span style={{ fontSize: 11, color: "var(--text-muted)", fontFamily: "monospace" }}>
                  {scan.regNo}
                </span>
                {isLateScan(scan.timestamp) && (
                  <span className="badge badge-warning" style={{ fontSize: 10, padding: "1px 5px" }}>
                    Late
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search & Filter Row */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <div style={{ position: "relative", flex: "1 1 200px" }}>
          <Search
            size={14}
            aria-hidden="true"
            style={{
              position: "absolute",
              left: 11,
              top: "50%",
              transform: "translateY(-50%)",
              color: "var(--text-muted)",
              pointerEvents: "none",
            }}
          />
          <input
            ref={searchInputRef}
            type="search"
            className="form-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search student by name, reg no, or email (press /)"
            aria-label="Search live roster"
            style={{ paddingLeft: 34, fontSize: 13, minHeight: 40 }}
          />
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }} role="group" aria-label="Filter roster by status">
          {[
            { id: "all", label: `All (${students.length})`, color: null },
            { id: "present", label: `Present (${presentCount})`, color: "var(--tier-safe)", solidBg: "#047857", bg: "var(--tier-safe-bg)", border: "var(--tier-safe-border)" },
            { id: "absent", label: `Absent (${absentCount})`, color: "var(--danger)", solidBg: "#DC2626", bg: "var(--tier-critical-bg)", border: "var(--tier-critical-border)" },
          ].map((chip) => {
            const active = filter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setFilter(chip.id)}
                aria-pressed={active}
                className={active && !chip.color ? "btn-primary" : ""}
                style={{
                  padding: "6px 12px",
                  fontSize: 12,
                  minHeight: 38,
                  borderRadius: 9,
                  fontWeight: active ? 700 : 600,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  transition: "all 150ms ease",
                  ...(chip.color
                    ? {
                        background: active ? chip.solidBg : chip.bg,
                        color: active ? "#ffffff" : chip.color,
                        border: `1px solid ${active ? chip.solidBg : chip.border}`,
                      }
                    : !active
                    ? {
                        background: "var(--glass-c)",
                        color: "var(--text-secondary)",
                        border: "1px solid var(--glass-border)",
                      }
                    : {}),
                }}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Roster List */}
      {loading && students.length === 0 ? (
        <SkeletonTable rows={6} columns={3} />
      ) : filteredStudents.length === 0 ? (
        <div style={{ textAlign: "center", padding: "32px 16px", color: "var(--text-muted)", fontSize: 13 }}>
          {students.length === 0
            ? "No students are enrolled in this course yet."
            : "No students match your search/filter."}
        </div>
      ) : (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            maxHeight: 540,
            overflowY: "auto",
            paddingRight: 2,
          }}
        >
          {filteredStudents.map((st) => {
            const regNo = getStudentRegNo(st);
            const late = st.is_present && isLateScan(st.marked_at);
            return (
              <div
                key={st.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  padding: "10px 14px",
                  borderRadius: 12,
                  background: st.is_present ? "var(--tier-safe-bg)" : "var(--glass-c)",
                  border: `1px solid ${st.is_present ? "var(--tier-safe-border)" : "var(--glass-border)"}`,
                  flexWrap: "wrap",
                  transition: "background 160ms ease, border-color 160ms ease",
                }}
              >
                <button
                  type="button"
                  onClick={() => onOpenStudent?.(st.id)}
                  style={{
                    background: "none",
                    border: "none",
                    padding: 0,
                    textAlign: "left",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    minWidth: 0,
                    flex: "1 1 180px",
                    fontFamily: "inherit",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>
                      {getStudentDisplayName(st)}
                    </span>
                    <span style={{ fontSize: 11.5, fontFamily: "monospace", color: "var(--cyan)", fontWeight: 600 }}>
                      {regNo}
                    </span>
                    {late && (
                      <span className="badge badge-warning" style={{ fontSize: 10, padding: "1px 6px" }}>
                        <Clock size={10} /> Late
                      </span>
                    )}
                    <ChevronRight size={13} color="var(--text-muted)" aria-hidden="true" />
                  </div>
                  <span style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
                    {st.email}
                  </span>
                </button>

                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className={`badge ${st.is_present ? "badge-good" : "badge-defaulter"}`} style={{ fontSize: 11.5, padding: "4px 9px" }}>
                    {st.is_present ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                    {st.is_present ? "Present" : "Absent"}
                  </span>
                  <button
                    type="button"
                    onClick={() => onToggleStudent?.(st.id, st.is_present)}
                    className={`${st.is_present ? "btn-danger" : "btn-success"} teacher-touch-btn`}
                    style={{ padding: "6px 12px", fontSize: 12 }}
                  >
                    {st.is_present ? "Mark Absent" : "Mark Present"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
