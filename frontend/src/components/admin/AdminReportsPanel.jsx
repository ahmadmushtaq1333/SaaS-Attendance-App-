import { useState, useEffect, useCallback } from "react";
import API from "../../services/api";
import { BarChart3, FileSpreadsheet, AlertTriangle, CheckCircle2, Users } from "lucide-react";
import { exportAttendanceExcel } from "../../utils/exportExcel";
import { SkeletonTable } from "../ui/Skeleton";
import { useToast } from "../ui/ToastProvider";

export default function AdminReportsPanel({ externalSearch = "" }) {
  const toast = useToast();
  const [courses, setCourses] = useState([]);
  const [selectedCourseId, setSelectedCourseId] = useState("");
  const [report, setReport] = useState(null);
  const [loadingCourses, setLoadingCourses] = useState(true);
  const [loadingReport, setLoadingReport] = useState(false);

  useEffect(() => {
    const loadCourses = async () => {
      setLoadingCourses(true);
      try {
        const res = await API.get("/admin/courses/?compact=true");
        const data = res.data.results || res.data || [];
        setCourses(data);
        if (data.length > 0) setSelectedCourseId(String(data[0].id));
      } catch {
        toast.error("Failed to load courses for reporting.");
      } finally {
        setLoadingCourses(false);
      }
    };
    loadCourses();
  }, [toast]);

  const fetchReport = useCallback(async () => {
    if (!selectedCourseId) return;
    setLoadingReport(true);
    try {
      const res = await API.get(`/reports/course/${selectedCourseId}/`);
      setReport(res.data);
    } catch {
      toast.error("Failed to load attendance report.");
      setReport(null);
    } finally {
      setLoadingReport(false);
    }
  }, [selectedCourseId, toast]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const handleExport = async () => {
    if (!report) return;
    try {
      await exportAttendanceExcel(report, courses, selectedCourseId);
      toast.success("Excel report downloaded.");
    } catch (err) {
      toast.error("Export failed: " + (err?.message || "Unknown error"));
    }
  };

  const students = (report?.students || []).filter(
    (st) =>
      !externalSearch.trim() ||
      (st.full_name || "").toLowerCase().includes(externalSearch.toLowerCase()) ||
      (st.email || "").toLowerCase().includes(externalSearch.toLowerCase())
  );
  const defaulters = report?.defaulters_list || [];
  const avgPct =
    students.length > 0
      ? Math.round(students.reduce((sum, s) => sum + (s.attendance_percentage || 0), 0) / students.length)
      : 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Course Selector & Export Toolbar */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <select
          className="form-input"
          value={selectedCourseId}
          onChange={(e) => setSelectedCourseId(e.target.value)}
          disabled={loadingCourses || courses.length === 0}
          style={{ width: "min(100%, 340px)", minWidth: 0, flex: "1 1 220px", padding: "8px 12px", fontSize: 13 }}
        >
          {courses.length === 0 ? (
            <option value="">No courses available</option>
          ) : (
            courses.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name} {c.section?.name ? `(${c.section.name})` : ""}
              </option>
            ))
          )}
        </select>

        <button
          type="button"
          onClick={handleExport}
          disabled={!report || loadingReport}
          className="btn-primary"
          style={{ padding: "8px 14px", fontSize: 13 }}
        >
          <FileSpreadsheet size={15} /> Export Excel
        </button>
      </div>

      {/* Summary Cards */}
      {report && (
        <div className="admin-kpi-grid">
          <div className="admin-glass-card" style={{ padding: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--emerald)", fontSize: 12, fontWeight: 700 }}>
              <Users size={15} /> Enrolled Students
            </div>
            <div style={{ fontSize: 24, fontWeight: 800, marginTop: 6 }}>{students.length}</div>
          </div>
          <div className="admin-glass-card" style={{ padding: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--cyan)", fontSize: 12, fontWeight: 700 }}>
              <BarChart3 size={15} /> Total Sessions
            </div>
            <div style={{ fontSize: 24, fontWeight: 800, marginTop: 6 }}>{report.total_sessions}</div>
          </div>
          <div className="admin-glass-card" style={{ padding: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--purple)", fontSize: 12, fontWeight: 700 }}>
              <CheckCircle2 size={15} /> Class Average
            </div>
            <div style={{ fontSize: 24, fontWeight: 800, marginTop: 6 }}>{avgPct}%</div>
          </div>
          <div className="admin-glass-card" style={{ padding: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--danger)", fontSize: 12, fontWeight: 700 }}>
              <AlertTriangle size={15} /> Below 75%
            </div>
            <div style={{ fontSize: 24, fontWeight: 800, marginTop: 6 }}>{defaulters.length}</div>
          </div>
        </div>
      )}

      {/* Attendance Table */}
      <div className="admin-surface" style={{ padding: 0, overflow: "hidden" }}>
        {loadingCourses || loadingReport ? (
          <SkeletonTable rows={6} columns={5} />
        ) : !report ? (
          <div style={{ textAlign: "center", padding: "32px 0", color: "var(--text-muted)", fontSize: 13 }}>
            Select a course to view its attendance report.
          </div>
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Email</th>
                  <th>Attended</th>
                  <th>Percentage</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {students.map((st) => {
                  const pct = st.attendance_percentage ?? 0;
                  const isCleared = Boolean(st.is_cleared);
                  const rawPct =
                    typeof st.raw_attendance_percentage === "number"
                      ? st.raw_attendance_percentage
                      : pct;
                  const statusBadge = isCleared
                    ? { label: "Cleared", cls: "badge-good" }
                    : pct >= 80
                    ? { label: "Good", cls: "badge-good" }
                    : pct >= 75
                    ? { label: "Watch", cls: "badge-warning" }
                    : { label: st.tier || "At Risk", cls: "badge-defaulter" };
                  return (
                    <tr key={st.id}>
                      <td style={{ fontWeight: 600 }}>{st.full_name || st.email.split("@")[0]}</td>
                      <td style={{ color: "var(--text-secondary)", fontSize: 12.5 }}>{st.email}</td>
                      <td>
                        {st.attended_count} / {report.total_sessions}
                      </td>
                      <td style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                        {Number(pct).toFixed(1)}%
                        {isCleared && (
                          <div style={{ fontSize: 11, fontWeight: 500, color: "var(--text-muted)" }}>
                            Actual: {rawPct.toFixed(1)}%
                          </div>
                        )}
                      </td>
                      <td>
                        <span className={`badge ${statusBadge.cls}`}>{statusBadge.label}</span>
                      </td>
                    </tr>
                  );
                })}
                {students.length === 0 && (
                  <tr>
                    <td colSpan="5" style={{ textAlign: "center", padding: "28px 0", color: "var(--text-muted)" }}>
                      No students enrolled in this course.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
