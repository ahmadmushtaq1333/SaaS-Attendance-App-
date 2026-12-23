import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import API from "../services/api";
import {
  ArrowLeft, AlertTriangle, FileSpreadsheet, Sliders, Users, TrendingUp,
  Search, ArrowUpDown, ChevronRight, RefreshCw, BookOpen, ShieldCheck, RotateCcw
} from "lucide-react";
import SessionOverridePanel from "../components/SessionOverridePanel";
import ConfirmModal from "../components/ui/ConfirmModal";
import { SkeletonPage } from "../components/ui/Skeleton";
import { FadeSwitch } from "../components/ui/AnimatedPresence";
import { useToast } from "../components/ui/ToastProvider";
import TierBadge from "../components/teacher/TierBadge";
import BorderlineClearanceModal from "../components/teacher/BorderlineClearanceModal";
import AttendanceTrendsPanel from "../components/teacher/AttendanceTrendsPanel";
import ExportModal from "../components/teacher/ExportModal";
import StudentDrawer from "../components/teacher/StudentDrawer";
import { compareStudentsByRegNo, getStudentDisplayName, getStudentRegNo } from "../utils/studentSort";
import {
  getTierForPercentage,
  RISK_TIERS,
  CLEARANCE_MARGIN_OPTIONS,
  DEFAULT_CLEARANCE_MARGIN,
  isBorderlineWithinMargin,
} from "../constants/riskTiers";
import { formatLocalDate } from "../utils/date";
import { teacherCache } from "../utils/teacherCache";
import { reconcileSelectedCourseId } from "../utils/teacherRouteUtils";

export default function Reports({
  user = null,
  courses: propCourses = null,
  coursesLoading: propCoursesLoading = false,
  courseId: initialCourseId,
  initialReportView = "summary",
  initialSessionId = null,
  onRouteSync = null,
  onOpenStudent = null,
  onBack,
}) {
  const toast = useToast();
  const hasExternalCourses = Array.isArray(propCourses);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingSession, setDeletingSession] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const [internalCourses, setInternalCourses] = useState(() => teacherCache.courses || []);
  const [internalCoursesLoading, setInternalCoursesLoading] = useState(
    () => !hasExternalCourses && !teacherCache.courses
  );
  const courses = hasExternalCourses ? propCourses : internalCourses;
  const effectiveCoursesLoading = hasExternalCourses ? propCoursesLoading : internalCoursesLoading;

  const [activeCourseId, setActiveCourseId] = useState(() => {
    const seeded = hasExternalCourses ? propCourses : teacherCache.courses || [];
    if (seeded.length > 0) {
      return reconcileSelectedCourseId(initialCourseId, seeded);
    }
    return initialCourseId ? String(initialCourseId) : "";
  });
  const initialCacheKey = `${activeCourseId}||`;
  const initialCachedReport =
    activeCourseId && courses.some((c) => String(c.id) === String(activeCourseId))
      ? teacherCache.reports.get(initialCacheKey) || null
      : null;

  const [report, setReport] = useState(initialCachedReport);
  const [sessions, setSessions] = useState(() => initialCachedReport?.session_list || []);
  const [selectedSessionId, setSelectedSessionId] = useState(() => {
    if (initialSessionId) return Number(initialSessionId);
    const list = initialCachedReport?.session_list || [];
    return list.length > 0 ? list[list.length - 1].id : "";
  });
  const [sessionAttendance, setSessionAttendance] = useState([]);
  const [loading, setLoading] = useState(!initialCachedReport);
  const [error, setError] = useState("");
  const [activeReportView, setActiveReportView] = useState(initialReportView || "summary");
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef(null);

  // Date range filter (F8)
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  // Summary roster search/filter/sort
  const [studentSearch, setStudentSearch] = useState("");
  const [tierFilter, setTierFilter] = useState("ALL");
  const [sortBy, setSortBy] = useState("reg"); // "reg" | "pct_asc" | "pct_desc" | "name"

  // Borderline grace clearance state
  const [clearanceMargin, setClearanceMargin] = useState(DEFAULT_CLEARANCE_MARGIN);
  const [clearanceModalStudents, setClearanceModalStudents] = useState([]);
  const [clearanceModalOpen, setClearanceModalOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [revoking, setRevoking] = useState(false);

  // Standalone StudentDrawer fallback if Reports is rendered without TeacherConsole's drawer handler
  const [localDrawer, setLocalDrawer] = useState({ open: false, studentId: null });

  // Only sync external route courseId changes (never bounce back internal dropdown changes)
  useEffect(() => {
    if (initialCourseId) {
      setActiveCourseId(String(initialCourseId));
    }
  }, [initialCourseId]);

  useEffect(() => {
    if (initialReportView) {
      setActiveReportView(initialReportView);
    }
  }, [initialReportView]);

  useEffect(() => {
    if (initialSessionId) {
      setSelectedSessionId(Number(initialSessionId));
    }
  }, [initialSessionId]);

  // Fetch courses independently only if Reports is rendered standalone (outside TeacherConsole)
  useEffect(() => {
    if (hasExternalCourses) return;
    let cancelled = false;
    const fetchTeacherCourses = async () => {
      if (!teacherCache.courses) setInternalCoursesLoading(true);
      try {
        const res = await API.get("/auth/courses/");
        if (cancelled) return;
        const list = Array.isArray(res.data) ? res.data : [];
        teacherCache.courses = list;
        setInternalCourses(list);
      } catch {
        /* handled by report error if needed */
      } finally {
        if (!cancelled) setInternalCoursesLoading(false);
      }
    };
    fetchTeacherCourses();
    return () => {
      cancelled = true;
    };
  }, [hasExternalCourses]);

  // Reconcile activeCourseId against the authenticated teacher's assigned courses
  useEffect(() => {
    if (effectiveCoursesLoading) return;
    const validId = reconcileSelectedCourseId(activeCourseId, courses);
    if (validId !== activeCourseId) {
      setActiveCourseId(validId);
      setError("");
      if (onRouteSync) {
        onRouteSync({
          courseId: validId ? Number(validId) : null,
          reportView: activeReportView,
          sessionId: null,
        });
      }
    }
  }, [effectiveCoursesLoading, courses, activeCourseId, activeReportView, onRouteSync]);

  const fetchReports = useCallback(
    async ({ silent = false } = {}) => {
      if (effectiveCoursesLoading) {
        if (!silent) setLoading(true);
        return;
      }
      if (courses.length === 0) {
        setReport(null);
        setSessions([]);
        setSessionAttendance([]);
        setError("");
        setLoading(false);
        return;
      }
      if (!activeCourseId || !courses.some((c) => String(c.id) === String(activeCourseId))) {
        return;
      }

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const ctrl = new AbortController();
      abortControllerRef.current = ctrl;
      const seq = ++requestSeqRef.current;

      const cacheKey = `${activeCourseId}|${dateFrom}|${dateTo}`;
      const cached = teacherCache.reports.get(cacheKey);
      if (!silent) {
        setError("");
      }
      if (cached && !silent) {
        setReport(cached);
        setSessions(cached.session_list || []);
        setLoading(false);
      } else if (!silent) {
        setLoading(true);
      }
      try {
        const params = new URLSearchParams();
        if (dateFrom) params.set("date_from", dateFrom);
        if (dateTo) params.set("date_to", dateTo);
        const qs = params.toString() ? `?${params.toString()}` : "";

        const res = await API.get(`/reports/course/${activeCourseId}/${qs}`, {
          signal: ctrl.signal,
        });
        if (seq !== requestSeqRef.current) return;

        teacherCache.reports.set(cacheKey, res.data);
        setError("");
        setReport(res.data);
        const courseSessions = res.data.session_list || [];
        setSessions(courseSessions);
        if (courseSessions.length > 0) {
          setSelectedSessionId((prev) => {
            const exists = courseSessions.find((s) => s.id === Number(prev));
            return exists ? Number(prev) : courseSessions[courseSessions.length - 1].id;
          });
        } else {
          setSelectedSessionId("");
        }
      } catch (err) {
        if (err.name === "CanceledError" || err.name === "AbortError" || seq !== requestSeqRef.current) {
          return;
        }
        if (!silent && !cached) {
          setReport(null);
          setSessions([]);
          setSessionAttendance([]);
          setError(err.response?.data?.error || "Failed to fetch report. Check your connection or permissions.");
        }
      } finally {
        if (!silent && seq === requestSeqRef.current) setLoading(false);
      }
    },
    [effectiveCoursesLoading, courses, activeCourseId, dateFrom, dateTo]
  );

  useEffect(() => {
    fetchReports();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [fetchReports]);

  useEffect(() => {
    if (!selectedSessionId || !report) return;
    const key = String(selectedSessionId);
    const list = (report.students || []).map((s) => ({
      ...s,
      isPresent: Boolean(s.sessions && s.sessions[key] === true),
    }));
    setSessionAttendance(list);
  }, [selectedSessionId, report]);

  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkError, setBulkError] = useState("");

  // Fix B5: Silent background refresh so SessionOverridePanel never flickers or loses selection
  const toggleAttendance = async (studentId, currentStatus) => {
    if (!selectedSessionId) return;
    const prev = sessionAttendance;
    setSessionAttendance((list) =>
      list.map((s) => (s.id === studentId ? { ...s, isPresent: !currentStatus } : s))
    );
    try {
      await API.post("/attendance/override/", {
        student_id: studentId,
        session_id: selectedSessionId,
        action: currentStatus ? "absent" : "present",
      });
      teacherCache.history.clear();
      await fetchReports({ silent: true });
    } catch {
      setSessionAttendance(prev);
      toast.error("Failed to override attendance status.");
    }
  };

  const handleBulkOverride = async (studentIds, action) => {
    if (!selectedSessionId) return;
    setBulkLoading(true);
    setBulkError("");

    const previousAttendance = [...sessionAttendance];
    setSessionAttendance((prev) =>
      prev.map((s) => (studentIds.includes(s.id) ? { ...s, isPresent: action === "present" } : s))
    );

    try {
      await API.post("/attendance/override/", {
        student_ids: studentIds,
        session_id: selectedSessionId,
        action,
      });
      teacherCache.history.clear();
      await fetchReports({ silent: true });
      toast.success(`Updated ${studentIds.length} student(s).`);
    } catch (err) {
      setSessionAttendance(previousAttendance);
      setBulkError(err.response?.data?.error || "Bulk override failed. Please try again.");
    } finally {
      setBulkLoading(false);
    }
  };

  const handleUndoDelete = async (deletedId) => {
    try {
      await API.post(`/sessions/${deletedId}/restore/`);
      teacherCache.history.clear();
      teacherCache.reports.clear();
      toast.success("Session restored.");
      await fetchReports({ silent: true });
    } catch {
      toast.error("Failed to restore session.");
    }
  };

  const confirmDeleteSession = async () => {
    if (!selectedSessionId) return;
    setDeletingSession(true);
    const idToDelete = selectedSessionId;
    try {
      await API.delete(`/sessions/${idToDelete}/`);
      teacherCache.history.clear();
      teacherCache.reports.clear();
      setConfirmDeleteOpen(false);
      setSelectedSessionId("");
      await fetchReports({ silent: true });
      toast.info("Session moved to trash.", 10000, {
        label: "Undo",
        onClick: () => handleUndoDelete(idToDelete),
      });
    } catch {
      toast.error("Failed to delete session.");
    } finally {
      setDeletingSession(false);
    }
  };

  const handleCourseChange = (nextCourseId) => {
    setActiveCourseId(nextCourseId);
    onRouteSync?.({ courseId: Number(nextCourseId), reportView: activeReportView, sessionId: null });
  };

  const handleSubTabChange = (nextView) => {
    setActiveReportView(nextView);
    onRouteSync?.({
      courseId: activeCourseId ? Number(activeCourseId) : null,
      reportView: nextView,
      sessionId: nextView === "override" && selectedSessionId ? Number(selectedSessionId) : null,
    });
  };

  const openStudentProfile = (studentId) => {
    if (onOpenStudent) {
      onOpenStudent(Number(activeCourseId), studentId);
    } else {
      setLocalDrawer({ open: true, studentId });
    }
  };

  const eligibleBorderlineStudents = useMemo(
    () =>
      (report?.students || []).filter((st) =>
        isBorderlineWithinMargin(st, clearanceMargin, report?.total_sessions || 0)
      ),
    [report?.students, report?.total_sessions, clearanceMargin]
  );

  const anyBorderlineOrCleared =
    (report?.borderline_count || 0) > 0 || (report?.cleared_count || 0) > 0;

  const confirmRevokeClearance = async () => {
    if (!revokeTarget || !activeCourseId) return;
    setRevoking(true);
    try {
      await API.post("/attendance/clearance/revoke/", {
        course_id: Number(activeCourseId),
        student_id: revokeTarget.id,
      });
      teacherCache.reports.clear();
      toast.success(`Clearance revoked for ${getStudentDisplayName(revokeTarget)}.`);
      setRevokeTarget(null);
      await fetchReports({ silent: true });
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to revoke clearance.");
    } finally {
      setRevoking(false);
    }
  };

  const filteredSummaryStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    const list = (report?.students || []).filter((st) => {
      if (tierFilter === "BORDERLINE") {
        if (!isBorderlineWithinMargin(st, clearanceMargin, report?.total_sessions || 0)) return false;
      } else if (tierFilter === "CLEARED") {
        if (!st.is_cleared) return false;
      } else if (tierFilter !== "ALL") {
        const tierKey = getTierForPercentage(st.attendance_percentage, st.is_cleared).key;
        if (tierKey !== tierFilter) return false;
      }
      if (!q) return true;
      return (
        getStudentRegNo(st).toLowerCase().includes(q) ||
        (st.full_name || "").toLowerCase().includes(q) ||
        (st.email || "").toLowerCase().includes(q)
      );
    });

    if (sortBy === "pct_asc") {
      return [...list].sort((a, b) => a.attendance_percentage - b.attendance_percentage || compareStudentsByRegNo(a, b));
    }
    if (sortBy === "pct_desc") {
      return [...list].sort((a, b) => b.attendance_percentage - a.attendance_percentage || compareStudentsByRegNo(a, b));
    }
    if (sortBy === "name") {
      return [...list].sort((a, b) => getStudentDisplayName(a).localeCompare(getStudentDisplayName(b)));
    }
    return [...list].sort(compareStudentsByRegNo);
  }, [report?.students, report?.total_sessions, studentSearch, tierFilter, sortBy, clearanceMargin]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <ConfirmModal
        open={confirmDeleteOpen}
        title="Delete Attendance Session?"
        description="This removes the session from active reports and student percentages. You can undo right after deleting."
        confirmLabel="Delete Session"
        variant="danger"
        loading={deletingSession}
        onConfirm={confirmDeleteSession}
        onCancel={() => !deletingSession && setConfirmDeleteOpen(false)}
      />

      <ConfirmModal
        open={Boolean(revokeTarget)}
        title="Revoke Attendance Clearance?"
        description={`This restores ${revokeTarget ? getStudentDisplayName(revokeTarget) : "this student"}'s actual attendance percentage (${revokeTarget?.raw_attendance_percentage ?? revokeTarget?.attendance_percentage}%).`}
        confirmLabel="Revoke Clearance"
        variant="danger"
        loading={revoking}
        onConfirm={confirmRevokeClearance}
        onCancel={() => !revoking && setRevokeTarget(null)}
      />

      <BorderlineClearanceModal
        open={clearanceModalOpen}
        courseId={activeCourseId}
        courseName={report?.course_name || ""}
        students={clearanceModalStudents}
        totalSessions={report?.total_sessions || 0}
        margin={clearanceMargin}
        onClose={() => setClearanceModalOpen(false)}
        onCleared={() => {
          teacherCache.reports.clear();
          fetchReports({ silent: true });
        }}
      />

      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        report={report}
        courses={courses}
        activeCourseId={activeCourseId}
        sessions={sessions}
        user={user}
      />

      {!onOpenStudent && (
        <StudentDrawer
          open={localDrawer.open}
          courseId={Number(activeCourseId)}
          studentId={localDrawer.studentId}
          onClose={() => setLocalDrawer({ open: false, studentId: null })}
          onAttendanceChanged={() => fetchReports({ silent: true })}
        />
      )}

      {/* Header */}
      <div className="no-print" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          {onBack && (
            <button type="button" onClick={onBack} className="btn-secondary" style={{ padding: "8px 14px" }}>
              <ArrowLeft size={15} /> Overview
            </button>
          )}
          <div>
            <h1 style={{ margin: 0, fontSize: 22 }}>
              {report ? report.course_name : "Course Reports"}
            </h1>
            <p className="text-meta" style={{ marginTop: 2 }}>
              {report?.institution_name ? `${report.institution_name} · ` : ""}
              {report?.department_name ? `${report.department_name} · ` : ""}
              Attendance analytics &amp; management
            </p>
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
                onChange={(e) => handleCourseChange(e.target.value)}
                style={{ width: "auto", minWidth: 160, maxWidth: "100%", padding: "7px 32px 7px 12px", minHeight: 40 }}
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          )}
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="btn-primary teacher-touch-btn"
            disabled={loading || !report}
            style={{ gap: 8 }}
          >
            <FileSpreadsheet size={15} /> Export / Print
          </button>
        </div>
      </div>

      {/* Date Range Filter Bar */}
      <div className="no-print glass-c" style={{ display: "flex", flexWrap: "wrap", gap: 10, padding: "10px 14px", borderRadius: 12, alignItems: "center" }}>
        <span className="text-meta" style={{ fontSize: 12, fontWeight: 600 }}>Date Range:</span>
        <input
          type="date"
          aria-label="Filter report from date"
          className="form-input"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          style={{ width: 150, fontSize: 12.5, minHeight: 36 }}
        />
        <span className="text-meta" style={{ fontSize: 12 }}>to</span>
        <input
          type="date"
          aria-label="Filter report to date"
          className="form-input"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          style={{ width: 150, fontSize: 12.5, minHeight: 36 }}
        />
        {(dateFrom || dateTo) && (
          <button
            type="button"
            onClick={() => {
              setDateFrom("");
              setDateTo("");
            }}
            className="btn-secondary"
            style={{ padding: "5px 10px", fontSize: 12 }}
          >
            Reset Dates
          </button>
        )}
        <button
          type="button"
          onClick={() => fetchReports()}
          className="btn-secondary"
          style={{ marginLeft: "auto", padding: "6px 12px", fontSize: 12 }}
        >
          <RefreshCw size={12} className={loading ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      {error && (
        <div className="alert alert-warning no-print" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}><AlertTriangle size={16} /> {error}</span>
          <button type="button" onClick={() => fetchReports()} className="btn-secondary" style={{ fontSize: 12 }}>Retry</button>
        </div>
      )}

      {loading ? (
        <SkeletonPage />
      ) : !effectiveCoursesLoading && courses.length === 0 ? (
        <div className="panel-pad glass-b no-print" style={{ textAlign: "center", padding: "48px 24px", borderRadius: 16 }}>
          <BookOpen size={30} color="var(--cyan)" style={{ marginBottom: 10 }} />
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>No Courses Assigned</h3>
          <p className="text-meta" style={{ marginTop: 6 }}>
            You don&apos;t have any courses assigned yet. Once an administrator assigns a course, its attendance reports will appear here.
          </p>
        </div>
      ) : (
        <div className="no-print" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {/* KPI Cards */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}>
            {[
              { label: "Sessions Held", value: report?.total_sessions || 0, color: "var(--cyan)" },
              { label: "Students Enrolled", value: report?.students?.length || 0, color: "var(--emerald)" },
              { label: "At-Risk (<75%)", value: report?.defaulters_list?.length || 0, color: "var(--danger)" },
            ].map((kpi) => (
              <div key={kpi.label} className="glass-b" style={{ padding: "14px 18px", borderTop: `2px solid ${kpi.color}`, borderRadius: 14 }}>
                <p className="text-meta" style={{ margin: "0 0 6px", fontSize: 11 }}>{kpi.label}</p>
                <div style={{ fontSize: 26, fontWeight: 800, color: kpi.color, letterSpacing: -0.8 }}>{kpi.value}</div>
              </div>
            ))}
          </div>

          {/* Segmented Sub-Tab Navigation */}
          <div
            className="admin-subtabs"
            role="tablist"
            aria-label="Reports sections"
            style={{ alignSelf: "flex-start" }}
          >
            {[
              { id: "summary", label: "Summary Roster", icon: Users },
              { id: "override", label: "Session Override", icon: Sliders },
              { id: "trends", label: "Trends & Analytics", icon: TrendingUp },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeReportView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSubTabChange(tab.id)}
                  className={`admin-subtab ${active ? "active" : ""}`}
                >
                  <Icon size={14} /> {tab.label}
                </button>
              );
            })}
          </div>

          {/* Animated Sub-Tab Content */}
          <FadeSwitch activeKey={activeReportView} fadeOutDuration={135}>
            {activeReportView === "summary" && (
              (report?.students?.length || 0) > 0 ? (
                <div className="glass-b panel-pad" style={{ borderRadius: 16, display: "flex", flexDirection: "column", gap: 16 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
                    <div>
                      <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Students Attendance Summary</h3>
                      <p className="text-meta" style={{ margin: "2px 0 0", fontSize: 12 }}>
                        Click any student row to inspect timeline, safety margin, or send a warning
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setSortBy((s) =>
                          s === "reg" ? "pct_asc" : s === "pct_asc" ? "pct_desc" : s === "pct_desc" ? "name" : "reg"
                        )
                      }
                      className="btn-secondary"
                      style={{ padding: "6px 12px", fontSize: 12 }}
                    >
                      <ArrowUpDown size={13} />{" "}
                      {sortBy === "reg"
                        ? "Sort: Reg No."
                        : sortBy === "pct_asc"
                        ? "Sort: Lowest %"
                        : sortBy === "pct_desc"
                        ? "Sort: Highest %"
                        : "Sort: Name"}
                    </button>
                  </div>

                  {/* Borderline Grace Clearance Bar */}
                  {anyBorderlineOrCleared && (
                    <div
                      className="glass-c"
                      style={{
                        padding: "12px 14px",
                        borderRadius: 12,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                        gap: 12,
                        border: "1px solid var(--tier-safe-border)",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 700, color: "var(--tier-safe)" }}>
                          <ShieldCheck size={16} /> Borderline Clearance (to 75%)
                        </span>
                        <div style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }} role="group" aria-label="Borderline clearance margin">
                          {CLEARANCE_MARGIN_OPTIONS.map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setClearanceMargin(m)}
                              aria-pressed={clearanceMargin === m}
                              className={clearanceMargin === m ? "btn-primary" : "btn-secondary"}
                              style={{ padding: "4px 9px", fontSize: 11.5, borderRadius: 7, minHeight: 30 }}
                            >
                              Within {m}% ({75 - m}%+)
                            </button>
                          ))}
                        </div>
                        {(report?.cleared_count || 0) > 0 && (
                          <span className="text-meta" style={{ fontSize: 12 }}>
                            · {report.cleared_count} cleared
                          </span>
                        )}
                      </div>

                      {eligibleBorderlineStudents.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setClearanceModalStudents(eligibleBorderlineStudents);
                            setClearanceModalOpen(true);
                          }}
                          className="btn-primary teacher-touch-btn"
                          style={{ padding: "7px 14px", fontSize: 12.5 }}
                        >
                          <ShieldCheck size={14} /> Clear {eligibleBorderlineStudents.length} Student{eligibleBorderlineStudents.length === 1 ? "" : "s"} to 75%
                        </button>
                      )}
                    </div>
                  )}

                  {/* Search + Tier Filter */}
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                    <div style={{ position: "relative", flex: "1 1 200px" }}>
                      <Search size={14} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
                      <input
                        type="search"
                        className="form-input"
                        value={studentSearch}
                        onChange={(e) => setStudentSearch(e.target.value)}
                        placeholder="Search by reg no, name, or email…"
                        style={{ paddingLeft: 34, fontSize: 13, minHeight: 38 }}
                      />
                    </div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {[
                        { id: "ALL", label: "All" },
                        { id: "SAFE", label: "Good", tier: RISK_TIERS.SAFE },
                        { id: "CLEARED", label: `Cleared (${report?.cleared_count || 0})`, tier: RISK_TIERS.CLEARED },
                        { id: "BORDERLINE", label: `Borderline (${eligibleBorderlineStudents.length})`, tier: RISK_TIERS.WARNING },
                        { id: "WARNING", label: "Watch", tier: RISK_TIERS.WARNING },
                        { id: "SEVERE", label: "Severe", tier: RISK_TIERS.SEVERE },
                        { id: "CRITICAL", label: "Critical", tier: RISK_TIERS.CRITICAL },
                      ].map((chip) => {
                        const isSelected = tierFilter === chip.id;
                        const t = chip.tier;
                        return (
                          <button
                            key={chip.id}
                            type="button"
                            onClick={() => setTierFilter(chip.id)}
                            aria-pressed={isSelected}
                            className={isSelected && !t ? "btn-primary" : "teacher-filter-chip"}
                            style={{
                              padding: "6px 12px",
                              fontSize: 12,
                              borderRadius: 9,
                              fontWeight: isSelected ? 700 : 600,
                              cursor: "pointer",
                              fontFamily: "inherit",
                              transition: "all 150ms ease",
                              ...(t
                                ? {
                                    background: isSelected ? t.solidBg : t.bg,
                                    color: isSelected ? "#ffffff" : t.color,
                                    border: `1px solid ${isSelected ? t.solidBg : t.border}`,
                                    boxShadow: isSelected ? `0 4px 12px color-mix(in srgb, ${t.solidBg} 35%, transparent)` : "none",
                                  }
                                : !isSelected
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

                  <div className="table-container">
                    <table>
                      <thead>
                        <tr>
                          <th>Registration No.</th>
                          <th>Student</th>
                          <th>Attended</th>
                          <th>Attendance %</th>
                          <th>Standing</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredSummaryStudents.map((student) => {
                          const regNo = getStudentRegNo(student);
                          const tier = getTierForPercentage(student.attendance_percentage, student.is_cleared);
                          const isEligible = isBorderlineWithinMargin(
                            student,
                            clearanceMargin,
                            report?.total_sessions || 0
                          );
                          const rawPct =
                            typeof student.raw_attendance_percentage === "number"
                              ? student.raw_attendance_percentage
                              : Number(student.attendance_percentage) || 0;
                          return (
                            <tr
                              key={student.id}
                              onClick={() => openStudentProfile(student.id)}
                              style={{ cursor: "pointer" }}
                            >
                              <td style={{ fontWeight: 600, color: "var(--cyan)", fontFamily: "monospace", fontSize: 13 }}>
                                {regNo}
                              </td>
                              <td>
                                <div style={{ fontSize: 14, fontWeight: 600, display: "flex", alignItems: "center", gap: 4 }}>
                                  {getStudentDisplayName(student)}
                                  <ChevronRight size={13} color="var(--text-muted)" />
                                </div>
                                <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{student.email}</div>
                              </td>
                              <td style={{ color: "var(--text-secondary)" }}>
                                {student.attended_count} / {report.total_sessions}
                              </td>
                              <td>
                                <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 120 }}>
                                  <div style={{ display: "flex", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
                                    <span style={{ fontWeight: 700, fontSize: 14, color: student.attendance_percentage < 75 ? "var(--danger)" : "var(--emerald)", fontVariantNumeric: "tabular-nums" }}>
                                      {Number(student.attendance_percentage).toFixed(1)}%
                                    </span>
                                    {student.is_cleared && (
                                      <span style={{ fontSize: 11, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
                                        (Actual: {rawPct.toFixed(1)}%)
                                      </span>
                                    )}
                                  </div>
                                  <div className="progress-bar">
                                    <div
                                      className={`progress-fill ${tier.barClass}`}
                                      style={{ width: `${Math.min(student.attendance_percentage, 100)}%` }}
                                    />
                                  </div>
                                </div>
                              </td>
                              <td>
                                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                  <TierBadge tierKey={tier.key} isCleared={student.is_cleared} compact />
                                  {student.is_cleared && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setRevokeTarget(student);
                                      }}
                                      className="btn-secondary"
                                      style={{ padding: "3px 8px", fontSize: 11, minHeight: 26 }}
                                      title="Revoke grace clearance"
                                    >
                                      <RotateCcw size={11} /> Revoke
                                    </button>
                                  )}
                                  {isEligible && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setClearanceModalStudents([student]);
                                        setClearanceModalOpen(true);
                                      }}
                                      className="btn-secondary"
                                      style={{
                                        padding: "3px 8px",
                                        fontSize: 11,
                                        minHeight: 26,
                                        color: "var(--tier-safe)",
                                        borderColor: "var(--tier-safe-border)",
                                      }}
                                      title="Clear borderline student to 75%"
                                    >
                                      <ShieldCheck size={11} /> Clear to 75%
                                    </button>
                                  )}
                                </div>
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
                  <Users size={28} color="var(--emerald)" style={{ marginBottom: 10 }} />
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>No Students Enrolled</h3>
                  <p className="text-meta" style={{ marginTop: 6 }}>No students are enrolled in this course yet.</p>
                </div>
              )
            )}

            {activeReportView === "override" && (
              sessions.length > 0 ? (
                <SessionOverridePanel
                  sessions={sessions}
                  selectedSessionId={selectedSessionId}
                  onSessionChange={(sid) => {
                    setSelectedSessionId(sid);
                    onRouteSync?.({ courseId: Number(activeCourseId), reportView: "override", sessionId: sid });
                  }}
                  onDeleteSession={() => setConfirmDeleteOpen(true)}
                  sessionAttendance={sessionAttendance}
                  onToggle={toggleAttendance}
                  onBulkOverride={handleBulkOverride}
                  bulkLoading={bulkLoading}
                  bulkError={bulkError}
                  courses={courses}
                  activeCourseId={activeCourseId}
                  onReplicated={() => {
                    teacherCache.history.clear();
                    teacherCache.reports.clear();
                    fetchReports({ silent: true });
                  }}
                  onOpenStudent={openStudentProfile}
                />
              ) : (
                <div className="panel-pad glass-b" style={{ textAlign: "center", padding: "40px 24px", borderRadius: 16 }}>
                  <Sliders size={26} color="var(--purple)" style={{ marginBottom: 10 }} />
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>No Sessions Recorded</h3>
                  <p className="text-meta" style={{ marginTop: 6 }}>
                    Start a session from Overview or My Courses to record attendance.
                  </p>
                </div>
              )
            )}

            {activeReportView === "trends" && <AttendanceTrendsPanel report={report} />}
          </FadeSwitch>
        </div>
      )}

      {/* Clean A4 Print / PDF Sheet */}
      {report && (
        <div className="print-only-sheet">
          <h2 style={{ margin: "0 0 4px" }}>
            {report.institution_name || "Quorum"} — Attendance Report
          </h2>
          <p style={{ margin: "0 0 12px", fontSize: 12 }}>
            <strong>Course:</strong> {report.course_name}
            {report.department_name ? ` · ${report.department_name}` : ""}
            {report.semester_name ? ` · ${report.semester_name}` : ""}
            {report.section_name ? ` · ${report.section_name}` : ""}
            {" · "}
            <strong>Sessions:</strong> {report.total_sessions}
            {" · "}
            <strong>Printed:</strong> {formatLocalDate(new Date().toISOString())}
          </p>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Registration No.</th>
                <th>Name</th>
                <th>Attended</th>
                <th>%</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredSummaryStudents.map((st, idx) => (
                <tr key={st.id}>
                  <td>{idx + 1}</td>
                  <td>{getStudentRegNo(st)}</td>
                  <td>{getStudentDisplayName(st)}</td>
                  <td>{st.attended_count} / {report.total_sessions}</td>
                  <td>
                    {Number(st.attendance_percentage).toFixed(1)}%
                    {st.is_cleared ? ` (Actual: ${Number(st.raw_attendance_percentage ?? st.attendance_percentage).toFixed(1)}%)` : ""}
                  </td>
                  <td>{st.is_cleared ? "Cleared (Grace)" : st.attendance_percentage >= 75 ? "Clear" : "Short (<75%)"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
