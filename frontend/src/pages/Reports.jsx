import { useState, useEffect } from "react";
import API from "../services/api";
import { ArrowLeft, AlertTriangle, FileSpreadsheet, Sliders, Users } from "lucide-react";
import { exportAttendanceExcel } from "../utils/exportExcel";
import SessionOverridePanel from "../components/SessionOverridePanel";
import DashboardActionCard from "../components/DashboardActionCard";
import ConfirmModal from "../components/ui/ConfirmModal";
import { SkeletonPage } from "../components/ui/Skeleton";
import { useToast } from "../components/ui/ToastProvider";

export default function Reports({ courseId: initialCourseId, onBack }) {
  const toast = useToast();
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingSession, setDeletingSession] = useState(false);
  const [courses, setCourses] = useState([]);
  const [activeCourseId, setActiveCourseId] = useState(initialCourseId || "");
  const [report, setReport] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [selectedSessionId, setSelectedSessionId] = useState("");
  const [sessionAttendance, setSessionAttendance] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeReportView, setActiveReportView] = useState("grid");

  useEffect(() => {
    fetchTeacherCourses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchTeacherCourses = async () => {
    try {
      const res = await API.get("/auth/courses/");
      setCourses(res.data);
      if (!activeCourseId && res.data.length > 0) {
        setActiveCourseId(res.data[0].id);
      }
    } catch {
      console.error("Failed to fetch courses list");
    }
  };

  const fetchReports = async () => {
    if (!activeCourseId) {
      setLoading(false);
      return;
    }
    setLoading(true); setError("");
    try {
      const res = await API.get(`/reports/course/${activeCourseId}/`);
      setReport(res.data);
      const courseSessions = res.data.session_list || [];
      setSessions(courseSessions);
      if (courseSessions.length > 0) {
        setSelectedSessionId(prev => {
          const exists = courseSessions.find(s => s.id === prev);
          return exists ? prev : courseSessions[courseSessions.length - 1].id;
        });
      } else {
        setSelectedSessionId("");
      }
    } catch (err) {
      const msg = err.response?.data?.error || "Failed to fetch report. Check your connection or permissions.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const fetchSessionAttendance = () => {
    if (!selectedSessionId || !report) return;
    // Backend returns string keys — coerce to string for lookup
    const key = String(selectedSessionId);
    const list = report.students.map(s => ({
      ...s,
      isPresent: s.sessions && s.sessions[key] === true,
    }));
    setSessionAttendance(list);
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { fetchReports(); }, [activeCourseId]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { fetchSessionAttendance(); }, [selectedSessionId, report]);

  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkError, setBulkError] = useState("");

  const toggleAttendance = async (studentId, currentStatus) => {
    if (!selectedSessionId) return;
    try {
      await API.post("/attendance/override/", {
        student_id: studentId, session_id: selectedSessionId,
        action: currentStatus ? "absent" : "present",
      });
      setSessionAttendance(prev => prev.map(s => s.id === studentId ? { ...s, isPresent: !currentStatus } : s));
      fetchReports();
    } catch { toast.error("Failed to override attendance status."); }
  };

  const handleBulkOverride = async (studentIds, action) => {
    if (!selectedSessionId) return;
    setBulkLoading(true);
    setBulkError("");
    
    // Optimistic UI update
    const previousAttendance = [...sessionAttendance];
    setSessionAttendance(prev => prev.map(s => 
      studentIds.includes(s.id) ? { ...s, isPresent: action === 'present' } : s
    ));

    try {
      await API.post("/attendance/override/", {
        student_ids: studentIds, // New array-based backend param
        session_id: selectedSessionId,
        action: action,
      });
      fetchReports();
    } catch (err) {
      // Revert optimistic update on failure
      setSessionAttendance(previousAttendance);
      setBulkError(err.response?.data?.error || "Bulk override failed. Please try again.");
    } finally {
      setBulkLoading(false);
    }
  };

  const deleteSession = () => {
    if (!selectedSessionId) return;
    setConfirmDeleteOpen(true);
  };

  const confirmDeleteSession = async () => {
    if (!selectedSessionId) return;
    setDeletingSession(true);
    try {
      await API.delete(`/sessions/${selectedSessionId}/`);
      toast.success("Session deleted.");
      setConfirmDeleteOpen(false);
      setSelectedSessionId("");
      fetchReports();
    } catch {
      toast.error("Failed to delete session.");
    } finally {
      setDeletingSession(false);
    }
  };

  const downloadExcel = async () => {
    if (!report) return;
    try {
      await exportAttendanceExcel(report, courses, activeCourseId);
      toast.success("Excel report exported.");
    } catch (err) {
      console.error("Excel export failed:", err);
      toast.error("Export failed: " + (err?.message || "Unknown error"));
    }
  };

  const getRiskConfig = (pct) => {
    if (pct >= 80) return { label: "Good", cls: "badge-good", barCls: "" };
    if (pct >= 75) return { label: "Watch", cls: "badge-warning", barCls: "warning" };
    return { label: "At Risk", cls: "badge-defaulter", barCls: "danger" };
  };

  const getRegNo = (student) => {
    if (student.registration_number) return String(student.registration_number);
    if (!student.email) return "";
    return student.email.split("@")[0];
  };

  const sortedStudents = report?.students ? [...report.students].sort((a, b) => {
    const regA = getRegNo(a);
    const regB = getRegNo(b);
    return regA.localeCompare(regB, undefined, { numeric: true, sensitivity: "base" });
  }) : [];

  const selectedSession = sessions.find(s => s.id === selectedSessionId || s.id === Number(selectedSessionId));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <ConfirmModal
        open={confirmDeleteOpen}
        title="Delete Attendance Session"
        description="Delete this session? All recorded attendance entries for it will be permanently lost."
        confirmLabel="Delete Session"
        variant="danger"
        loading={deletingSession}
        onConfirm={confirmDeleteSession}
        onCancel={() => !deletingSession && setConfirmDeleteOpen(false)}
      />

      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <button onClick={onBack} className="btn-secondary" style={{ padding: "8px 14px" }}>
            <ArrowLeft size={15} /> Back
          </button>
          <div>
            <h1 style={{ margin: 0, fontSize: 22 }}>
              {report ? report.course_name : "Course Reports"}
            </h1>
            <p className="text-meta" style={{ marginTop: 2 }}>Attendance analytics &amp; management</p>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {courses.length > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <label htmlFor="course-select" className="text-meta" style={{ whiteSpace: "nowrap" }}>Course:</label>
              <select
                id="course-select"
                className="form-input"
                value={activeCourseId}
                onChange={(e) => setActiveCourseId(parseInt(e.target.value))}
                style={{ width: "auto", minWidth: 140, maxWidth: "100%", padding: "7px 32px 7px 12px" }}
              >
                {courses.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <button onClick={downloadExcel} className="btn-primary" disabled={loading || !report} style={{ gap: 8 }}>
            <FileSpreadsheet size={15} /> Export Excel
          </button>
        </div>
      </div>

      {error && <div className="alert alert-warning"><AlertTriangle size={16} />{error}</div>}

      {loading ? (
        <SkeletonPage />
      ) : (
        <>
          {/* KPI Cards */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 12 }}>
            {[
              { label: "Sessions Held",    value: report?.total_sessions || 0,            color: "var(--cyan)",    glow: "rgba(129,140,248,0.2)" },
              { label: "Students Enrolled", value: report?.students?.length || 0,           color: "var(--emerald)", glow: "rgba(79,142,247,0.2)" },
              { label: "At-Risk (<75%)",   value: report?.defaulters_list?.length || 0,    color: "var(--danger)",  glow: "rgba(248,113,113,0.18)" },
            ].map(kpi => (
              <div key={kpi.label} className="glass-b" style={{
                padding: "16px 18px",
                borderTop: `2px solid ${kpi.color}`,
                position: "relative", overflow: "hidden",
              }}>
                <div style={{ position: "absolute", top: -20, right: -20, width: 80, height: 80, background: `radial-gradient(circle, ${kpi.glow}, transparent 70%)`, borderRadius: "50%" }} />
                <p className="text-meta" style={{ margin: "0 0 6px 0", fontSize: 11 }}>{kpi.label}</p>
                <div style={{ fontSize: 28, fontWeight: 800, color: kpi.color, letterSpacing: -1 }}>{kpi.value}</div>
              </div>
            ))}
          </div>

          {/* Defaulters alert */}
          {(report?.defaulters_list?.length || 0) > 0 && (
            <div className="alert alert-danger">
              <AlertTriangle size={18} style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 700, marginBottom: 2 }}>Attendance Risk Alert</div>
                <div style={{ fontSize: 13, opacity: 0.85 }}>
                  {report.defaulters_list.length} student{report.defaulters_list.length > 1 ? "s are" : " is"} below the 75% attendance threshold.
                </div>
              </div>
            </div>
          )}

          {/* Navigation back button when inside a specific panel */}
          {activeReportView !== "grid" && (
            <div>
              <button
                onClick={() => setActiveReportView("grid")}
                className="btn-secondary"
                style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 14px", fontSize: 13, borderRadius: 8 }}
              >
                <ArrowLeft size={14} /> Back to Reports Overview
              </button>
            </div>
          )}

          {/* ── Action Grid (Two Cards) ── */}
          {activeReportView === "grid" && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 16 }}>
              <DashboardActionCard
                icon={Sliders}
                color="var(--purple)"
                title="Session Override Panel"
                description="Review attendance for specific sessions, delete sessions, or modify student presence statuses."
                badge={selectedSession && (
                  <span className="badge badge-good" style={{ fontSize: 10, padding: "2px 7px" }}>
                    Session {selectedSession.session_number ?? selectedSession.id}
                  </span>
                )}
                stats={[
                  { label: "Sessions", value: sessions.length, color: "var(--purple)" },
                  { label: "Selected", value: selectedSession ? (selectedSession.present_count !== undefined ? `${selectedSession.present_count} present` : "Ready") : (sessions.length > 0 ? "Ready" : "None") }
                ]}
                buttonText="Open Override Panel"
                onClick={() => setActiveReportView("override")}
              />

              <DashboardActionCard
                icon={Users}
                color="var(--emerald)"
                title="Students Attendance Summary"
                description="Inspect the full class roster, individual attendance rates, progress bars, and risk indicators."
                badge={(report?.defaulters_list?.length || 0) > 0 && (
                  <span className="badge badge-defaulter" style={{ fontSize: 10, padding: "2px 7px" }}>
                    {report.defaulters_list.length} At Risk
                  </span>
                )}
                stats={[
                  { label: "Enrolled", value: sortedStudents.length, color: "var(--emerald)" },
                  { label: "At Risk", value: report?.defaulters_list?.length || 0, color: (report?.defaulters_list?.length || 0) > 0 ? "var(--danger)" : "var(--text-muted)" }
                ]}
                buttonText="View Attendance Summary"
                onClick={() => setActiveReportView("summary")}
              />
            </div>
          )}

          {/* ── Session Override View ── */}
          {activeReportView === "override" && (
            sessions.length > 0 ? (
              <SessionOverridePanel 
                sessions={sessions}
                selectedSessionId={selectedSessionId}
                onSessionChange={setSelectedSessionId}
                onDeleteSession={deleteSession}
                sessionAttendance={sessionAttendance}
                onToggle={toggleAttendance}
                onBulkOverride={handleBulkOverride}
                bulkLoading={bulkLoading}
                bulkError={bulkError}
                courses={courses}
                activeCourseId={activeCourseId}
                onReplicated={fetchReports}
              />
            ) : (
              <div className="panel-pad glass-b" style={{ textAlign: "center", padding: "40px 24px", borderRadius: 16 }}>
                <div style={{ width: 56, height: 56, margin: "0 auto 16px", background: "rgba(167,139,250,0.15)", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <Sliders size={26} color="var(--purple)" strokeWidth={1.5} />
                </div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>No Sessions Recorded</h3>
                <p className="text-meta" style={{ marginTop: 6 }}>
                  No attendance sessions have been held for this course yet. Start a session from the Overview page to record attendance.
                </p>
              </div>
            )
          )}

          {/* ── Student Summary Table View ── */}
          {activeReportView === "summary" && (
            sortedStudents.length > 0 ? (
              <div className="glass-b" style={{ padding: 24, borderRadius: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18, flexWrap: "wrap", gap: 12 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <div style={{ width: 38, height: 38, borderRadius: 10, background: "rgba(79,142,247,0.15)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <Users size={20} color="var(--emerald)" />
                    </div>
                    <div>
                      <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Students Attendance Summary</h3>
                      <p className="text-meta" style={{ margin: 0, fontSize: 12 }}>
                        {sortedStudents.length} enrolled students · Sorted by Registration Number
                      </p>
                    </div>
                  </div>
                </div>

                <div className="table-container">
                  <table>
                    <thead>
                      <tr>
                        <th>Registration No.</th>
                        <th>Student Name & Email</th>
                        <th>Sessions Attended</th>
                        <th>Attendance %</th>
                        <th>Risk Level</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedStudents.map(student => {
                        const risk = getRiskConfig(student.attendance_percentage);
                        const regNo = getRegNo(student);
                        return (
                          <tr key={student.id}>
                            <td style={{ fontWeight: 600, color: "var(--cyan)", fontFamily: "monospace", fontSize: 13 }}>
                              {regNo}
                            </td>
                            <td style={{ fontWeight: 500 }}>
                              <div style={{ fontSize: 14 }}>{student.full_name || regNo}</div>
                              <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{student.email}</div>
                            </td>
                            <td style={{ color: "var(--text-secondary)" }}>{student.attended_count} / {report.total_sessions}</td>
                            <td>
                              <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 100 }}>
                                <span style={{ fontWeight: 700, fontSize: 14, color: student.attendance_percentage < 75 ? "var(--danger)" : "var(--emerald)" }}>
                                  {student.attendance_percentage.toFixed(1)}%
                                </span>
                                <div className="progress-bar">
                                  <div
                                    className={`progress-fill ${risk.barCls}`}
                                    style={{ width: `${Math.min(student.attendance_percentage, 100)}%` }}
                                  />
                                </div>
                              </div>
                            </td>
                            <td>
                              <span className={`badge ${risk.cls}`}>{risk.label}</span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="panel-pad glass-b" style={{ textAlign: "center", padding: "40px 24px", borderRadius: 16 }}>
                <div style={{ width: 56, height: 56, margin: "0 auto 16px", background: "rgba(79,142,247,0.15)", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <Users size={26} color="var(--emerald)" strokeWidth={1.5} />
                </div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>No Students Enrolled</h3>
                <p className="text-meta" style={{ marginTop: 6 }}>
                  No students are enrolled in this course yet.
                </p>
              </div>
            )
          )}
        </>
      )}
    </div>
  );
}
