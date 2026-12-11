import { useState, useEffect, useMemo } from "react";
import {
  BarChart2, Trash2, CheckCircle, XCircle, CheckSquare, Square, MinusSquare, Search, ChevronRight
} from "lucide-react";
import { formatLocalDate } from "../utils/date";
import ReplicateAttendanceButton from "./ReplicateAttendanceButton";
import { getStudentDisplayName, getStudentRegNo, sortStudentsByRegNo } from "../utils/studentSort";

export default function SessionOverridePanel({
  sessions,
  selectedSessionId,
  onSessionChange,
  onDeleteSession,
  sessionAttendance,
  onToggle,
  onBulkOverride,
  bulkLoading,
  bulkError,
  courses,
  activeCourseId,
  onReplicated,
  onOpenStudent,
}) {
  const [selectedStudentIds, setSelectedStudentIds] = useState(new Set());
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all"); // "all" | "present" | "absent"

  useEffect(() => {
    setSelectedStudentIds(new Set());
  }, [selectedSessionId]);

  const sortedStudents = useMemo(
    () => sortStudentsByRegNo(sessionAttendance || []),
    [sessionAttendance]
  );

  const visibleStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortedStudents.filter((st) => {
      if (statusFilter === "present" && !st.isPresent) return false;
      if (statusFilter === "absent" && st.isPresent) return false;
      if (!q) return true;
      return (
        getStudentRegNo(st).toLowerCase().includes(q) ||
        (st.full_name || "").toLowerCase().includes(q) ||
        (st.email || "").toLowerCase().includes(q)
      );
    });
  }, [sortedStudents, search, statusFilter]);

  if (!sessions || sessions.length === 0) return null;

  const visibleIds = visibleStudents.map((s) => s.id);
  const selectedVisibleCount = visibleIds.filter((id) => selectedStudentIds.has(id)).length;
  const isAllSelected = visibleIds.length > 0 && selectedVisibleCount === visibleIds.length;
  const isSomeSelected = selectedVisibleCount > 0 && selectedVisibleCount < visibleIds.length;

  const handleSelectAll = () => {
    if (isAllSelected) {
      const next = new Set(selectedStudentIds);
      for (const id of visibleIds) next.delete(id);
      setSelectedStudentIds(next);
    } else {
      const next = new Set(selectedStudentIds);
      for (const id of visibleIds) next.add(id);
      setSelectedStudentIds(next);
    }
  };

  const handleSelectOne = (id) => {
    const next = new Set(selectedStudentIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedStudentIds(next);
  };

  const handleBulkAction = async (action) => {
    if (selectedStudentIds.size === 0) return;
    await onBulkOverride(Array.from(selectedStudentIds), action);
    setSelectedStudentIds(new Set());
  };

  const activeCourse = courses?.find((c) => c.id === activeCourseId || c.id === Number(activeCourseId));
  const linkedCourses = activeCourse?.linked_courses || [];
  const selectedSession = sessions.find((s) => s.id === selectedSessionId || s.id === Number(selectedSessionId));

  const presentTotal = sortedStudents.filter((s) => s.isPresent).length;
  const absentTotal = sortedStudents.length - presentTotal;

  return (
    <div className="glass-b panel-pad" style={{ borderRadius: 16 }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 14, marginBottom: 16 }}>
        <div>
          <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8, fontSize: 16 }}>
            <BarChart2 size={17} color="var(--purple)" />
            Session Override Panel
          </h3>
          {selectedSession?.topic && (
            <div className="text-meta" style={{ fontSize: 12, marginTop: 4 }}>
              Topic: {selectedSession.topic}
            </div>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <label htmlFor="session-select" className="text-meta" style={{ whiteSpace: "nowrap" }}>Session:</label>
          <select
            id="session-select"
            className="form-input"
            value={selectedSessionId}
            onChange={(e) => onSessionChange(parseInt(e.target.value, 10))}
            style={{ width: "auto", minWidth: 210, maxWidth: "100%", padding: "7px 32px 7px 12px", minHeight: 40 }}
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                Session {s.session_number ?? s.id} · {formatLocalDate(s.start_time, false)}
                {s.present_count !== undefined ? ` · ${s.present_count} present` : ""}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onDeleteSession}
            className="btn-danger teacher-touch-btn"
            style={{ padding: "8px 11px" }}
            aria-label="Delete selected session"
            title="Delete Session (supports Undo)"
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>

      {/* Session stats bar */}
      {selectedSession && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            padding: "10px 16px",
            background: "rgba(167,139,250,0.06)",
            border: "1px solid rgba(167,139,250,0.18)",
            borderRadius: 12,
            marginBottom: 14,
            flexWrap: "wrap",
            gap: 14,
          }}
        >
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: 11, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.5px" }}>Present</span>
            <span style={{ fontSize: 20, fontWeight: 700, color: "var(--emerald)" }}>{presentTotal}</span>
          </div>
          <div style={{ height: 32, width: 1, background: "var(--glass-border)" }} />
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: 11, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.5px" }}>Absent</span>
            <span style={{ fontSize: 20, fontWeight: 700, color: "var(--danger)" }}>{absentTotal}</span>
          </div>
          <div style={{ height: 32, width: 1, background: "var(--glass-border)" }} />
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: 11, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.5px" }}>Total</span>
            <span style={{ fontSize: 20, fontWeight: 700, color: "var(--cyan)" }}>{sortedStudents.length}</span>
          </div>

          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 10 }}>
            {selectedSession.is_replicated && (
              <span className="badge badge-warning" style={{ fontSize: 11, padding: "4px 10px" }}>
                Replicated
              </span>
            )}
            <ReplicateAttendanceButton
              sourceSessionId={selectedSessionId}
              sourceCourse={activeCourse ? { id: activeCourse.id, name: activeCourse.name } : null}
              sourceStartTime={selectedSession?.start_time}
              linkedCourses={linkedCourses}
              onSuccess={() => onReplicated?.()}
            />
          </div>
        </div>
      )}

      {/* Search + Status Filter */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 14 }}>
        <div style={{ position: "relative", flex: "1 1 200px" }}>
          <Search size={14} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
          <input
            type="search"
            className="form-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search student in session…"
            aria-label="Search students in session override panel"
            style={{ paddingLeft: 34, fontSize: 13, minHeight: 38 }}
          />
        </div>
        <div style={{ display: "flex", gap: 6 }} role="group" aria-label="Filter session attendance">
          {[
            { id: "all", label: `All (${sortedStudents.length})`, color: null },
            { id: "present", label: `Present (${presentTotal})`, color: "var(--tier-safe)", solidBg: "#047857", bg: "var(--tier-safe-bg)", border: "var(--tier-safe-border)" },
            { id: "absent", label: `Absent (${absentTotal})`, color: "var(--danger)", solidBg: "#DC2626", bg: "var(--tier-critical-bg)", border: "var(--tier-critical-border)" },
          ].map((f) => {
            const active = statusFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                aria-pressed={active}
                className={active && !f.color ? "btn-primary" : ""}
                style={{
                  padding: "6px 12px",
                  fontSize: 12,
                  minHeight: 38,
                  borderRadius: 9,
                  fontWeight: active ? 700 : 600,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  transition: "all 150ms ease",
                  ...(f.color
                    ? {
                        background: active ? f.solidBg : f.bg,
                        color: active ? "#ffffff" : f.color,
                        border: `1px solid ${active ? f.solidBg : f.border}`,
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
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {bulkError && <div className="alert alert-danger" style={{ marginBottom: 12 }}>{bulkError}</div>}

      {/* Bulk Action Toolbar */}
      {selectedStudentIds.size > 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
            padding: "10px 16px",
            background: "var(--glass-a)",
            border: "1px solid var(--glass-border)",
            borderRadius: 10,
            marginBottom: 14,
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
            {selectedStudentIds.size} selected
          </span>
          <button
            type="button"
            onClick={() => handleBulkAction("present")}
            disabled={bulkLoading}
            className="btn-success teacher-touch-btn"
            style={{ padding: "6px 12px", fontSize: 12 }}
          >
            Mark Present
          </button>
          <button
            type="button"
            onClick={() => handleBulkAction("absent")}
            disabled={bulkLoading}
            className="btn-danger teacher-touch-btn"
            style={{ padding: "6px 12px", fontSize: 12 }}
          >
            Mark Absent
          </button>
          <button
            type="button"
            onClick={() => setSelectedStudentIds(new Set())}
            style={{ background: "none", border: "none", color: "var(--text-muted)", fontSize: 12, marginLeft: "auto", cursor: "pointer", padding: "6px 8px" }}
          >
            Clear selection
          </button>
        </div>
      )}

      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th style={{ width: 46, textAlign: "center" }}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isAllSelected ? "true" : isSomeSelected ? "mixed" : "false"}
                  aria-label="Select all visible students"
                  onClick={handleSelectAll}
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--text-secondary)",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: 34,
                    height: 34,
                    borderRadius: 8,
                  }}
                >
                  {isAllSelected ? (
                    <CheckSquare size={17} color="var(--cyan)" />
                  ) : isSomeSelected ? (
                    <MinusSquare size={17} color="var(--cyan)" />
                  ) : (
                    <Square size={17} />
                  )}
                </button>
              </th>
              <th>Registration No.</th>
              <th>Student</th>
              <th>Status</th>
              <th>Override</th>
            </tr>
          </thead>
          <tbody>
            {visibleStudents.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--text-muted)" }}>
                  No students match the current filter.
                </td>
              </tr>
            ) : (
              visibleStudents.map((student) => {
                const isSelected = selectedStudentIds.has(student.id);
                const regNo = getStudentRegNo(student);
                const displayName = getStudentDisplayName(student);

                return (
                  <tr key={student.id} style={{ background: isSelected ? "var(--glass-a)" : "transparent" }}>
                    <td style={{ textAlign: "center" }}>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isSelected ? "true" : "false"}
                        aria-label={`Select ${displayName}`}
                        onClick={() => handleSelectOne(student.id)}
                        style={{
                          background: "none",
                          border: "none",
                          color: "var(--text-secondary)",
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          width: 34,
                          height: 34,
                          borderRadius: 8,
                        }}
                      >
                        {isSelected ? <CheckSquare size={17} color="var(--cyan)" /> : <Square size={17} />}
                      </button>
                    </td>
                    <td style={{ fontWeight: 600, color: "var(--cyan)", fontFamily: "monospace", fontSize: 13 }}>
                      {regNo}
                    </td>
                    <td style={{ fontWeight: 500 }}>
                      {onOpenStudent ? (
                        <button
                          type="button"
                          onClick={() => onOpenStudent(student.id)}
                          style={{
                            background: "none",
                            border: "none",
                            padding: 0,
                            textAlign: "left",
                            cursor: "pointer",
                            fontFamily: "inherit",
                          }}
                        >
                          <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)", display: "flex", alignItems: "center", gap: 4 }}>
                            {displayName}
                            <ChevronRight size={13} color="var(--text-muted)" />
                          </div>
                          <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{student.email}</div>
                        </button>
                      ) : (
                        <>
                          <div style={{ fontSize: 14 }}>{displayName}</div>
                          <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{student.email}</div>
                        </>
                      )}
                    </td>
                    <td>
                      <span className={`badge ${student.isPresent ? "badge-good" : "badge-defaulter"}`}>
                        {student.isPresent ? <CheckCircle size={12} /> : <XCircle size={12} />}
                        {student.isPresent ? "Present" : "Absent"}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        onClick={() => onToggle(student.id, student.isPresent)}
                        className={`${student.isPresent ? "btn-danger" : "btn-success"} teacher-touch-btn`}
                        style={{ padding: "6px 14px", fontSize: 12 }}
                      >
                        {student.isPresent ? "Mark Absent" : "Mark Present"}
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
