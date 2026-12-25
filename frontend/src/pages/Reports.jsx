import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import API from "../services/api";
import {
  AlertTriangle, FileSpreadsheet, Sliders, Users, Calendar,
  Search, ArrowUpDown, ChevronRight, ChevronDown, RefreshCw, BookOpen,
  ShieldCheck, RotateCcw, List, X
} from "lucide-react";
import SessionOverridePanel from "../components/SessionOverridePanel";
import AttendanceAlertsPanel from "../components/AttendanceAlertsPanel";
import HistoryTab from "./teacher/HistoryTab";
import ConfirmModal from "../components/ui/ConfirmModal";
import { SkeletonPage } from "../components/ui/Skeleton";
import AnimatedPresence, { FadeSwitch } from "../components/ui/AnimatedPresence";
import { useToast } from "../components/ui/ToastProvider";
import TierBadge from "../components/teacher/TierBadge";
import BorderlineClearanceModal from "../components/teacher/BorderlineClearanceModal";
import AttendanceTrendsPanel from "../components/teacher/AttendanceTrendsPanel";
import ExportModal from "../components/teacher/ExportModal";
import StudentDrawer from "../components/teacher/StudentDrawer";
import { compareStudentsByRegNo, getStudentDisplayName, getStudentRegNo } from "../utils/studentSort";
import {
  getTierForPercentage,
  CLEARANCE_MARGIN_OPTIONS,
  DEFAULT_CLEARANCE_MARGIN,
  isBorderlineWithinMargin,
} from "../constants/riskTiers";
import { teacherCache } from "../utils/teacherCache";
import { reconcileSelectedCourseId } from "../utils/teacherRouteUtils";
import {
  buildReportCacheKey,
  canFetchCourseReportNow,
  resolveStudentProfileArgs,
} from "../utils/reportsHelpers";
import { splitCourseCodeAndName, formatStackedDayMonth } from "../utils/exportHelpers";

function normalizeViewKey(v) {
  if (v === "override") return "sessions";
  if (v === "alerts" || v === "sessions" || v === "trends") return v;
  return "summary";
}

export default function Reports({
  user = null,
  courses: propCourses = null,
  coursesLoading: propCoursesLoading = false,
  courseId: initialCourseId,
  initialReportView = "summary",
  initialSessionId = null,
  refreshNonce = 0,
  onRouteSync = null,
  onOpenStudent = null,
  onUpdateTopic = null,
  onDataMutated = null,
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
  const [enrollmentScope, setEnrollmentScope] = useState("active"); // "active" | "archived"
  const initialCacheKey = buildReportCacheKey(activeCourseId, "", "", "active");
  const initialCachedReport =
    activeCourseId && (courses.length === 0 || courses.some((c) => String(c.id) === String(activeCourseId)))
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
  const [activeReportView, setActiveReportView] = useState(() => normalizeViewKey(initialReportView));
  const [sessionsMode, setSessionsMode] = useState(() => (initialSessionId ? "override" : "override"));
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef(null);
  const lastRefreshNonceRef = useRef(refreshNonce);
  const coursesRef = useRef(courses);
  coursesRef.current = courses;
  const coursesKey = useMemo(() => courses.map((c) => c.id).join(","), [courses]);
  const activeCourseValid = useMemo(
    () => Boolean(activeCourseId) && courses.some((c) => String(c.id) === String(activeCourseId)),
    [activeCourseId, courses]
  );

  // Date range popover state
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [dateMenuOpen, setDateMenuOpen] = useState(false);
  const datePopoverRef = useRef(null);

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

  // Close date popover on outside click or ESC
  useEffect(() => {
    if (!dateMenuOpen) return;
    const onPointerDown = (e) => {
      if (datePopoverRef.current && !datePopoverRef.current.contains(e.target)) {
        setDateMenuOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") setDateMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [dateMenuOpen]);

  // Sync external route changes
  useEffect(() => {
    if (initialCourseId) {
      setActiveCourseId(String(initialCourseId));
    }
  }, [initialCourseId]);

  useEffect(() => {
    if (initialReportView) {
      setActiveReportView(normalizeViewKey(initialReportView));
    }
  }, [initialReportView]);

  useEffect(() => {
    if (initialSessionId) {
      setSelectedSessionId(Number(initialSessionId));
      setSessionsMode("override");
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

  // Reconcile activeCourseId against the authenticated teacher's assigned courses (security invariant)
  useEffect(() => {
    if (effectiveCoursesLoading) return;
    const validId = reconcileSelectedCourseId(activeCourseId, coursesRef.current);
    if (validId !== activeCourseId) {
      setActiveCourseId(validId);
      setEnrollmentScope("active");
      setError("");
      if (onRouteSync) {
        onRouteSync({
          courseId: validId ? Number(validId) : null,
          reportView: activeReportView,
          sessionId: null,
        });
      }
    }
  }, [effectiveCoursesLoading, coursesKey, activeCourseId, activeReportView, onRouteSync]);

  const fetchReports = useCallback(
    async ({ silent = false } = {}) => {
      const currentCourses = coursesRef.current;
      if (!effectiveCoursesLoading && currentCourses.length === 0) {
        setReport(null);
        setSessions([]);
        setSessionAttendance([]);
        setError("");
        setLoading(false);
        return;
      }
      if (!effectiveCoursesLoading && !activeCourseValid) {
        return;
      }
      if (
        !canFetchCourseReportNow({
          activeCourseId,
          coursesLoading: effectiveCoursesLoading,
          courses: currentCourses,
        })
      ) {
        if (effectiveCoursesLoading && !silent) setLoading(true);
        return;
      }

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const ctrl = new AbortController();
      abortControllerRef.current = ctrl;
      const seq = ++requestSeqRef.current;

      const cacheKey = buildReportCacheKey(activeCourseId, dateFrom, dateTo, enrollmentScope);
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
        if (enrollmentScope === "archived") params.set("scope", "archived");
        const qs = params.toString() ? `?${params.toString()}` : "";

        const res = await API.get(`/reports/course/${activeCourseId}/${qs}`, {
          signal: ctrl.signal,
          timeout: 8000,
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
        if (seq === requestSeqRef.current) setLoading(false);
      }
    },
    [effectiveCoursesLoading, activeCourseValid, activeCourseId, dateFrom, dateTo, enrollmentScope]
  );

  useEffect(() => {
    fetchReports();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [fetchReports]);

  // Silent background refresh ONLY when refreshNonce actually increments (prevents mount race)
  useEffect(() => {
    if (refreshNonce > lastRefreshNonceRef.current) {
      lastRefreshNonceRef.current = refreshNonce;
      fetchReports({ silent: true });
    }
  }, [refreshNonce, fetchReports]);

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
      onDataMutated?.();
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
      onDataMutated?.();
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
      onDataMutated?.();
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
      onDataMutated?.();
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
    setEnrollmentScope("active");
    onRouteSync?.({ courseId: Number(nextCourseId), reportView: activeReportView, sessionId: null });
  };

  const handleSubTabChange = (nextView) => {
    const normalized = normalizeViewKey(nextView);
    setActiveReportView(normalized);
    onRouteSync?.({
      courseId: activeCourseId ? Number(activeCourseId) : null,
      reportView: normalized,
      sessionId: normalized === "sessions" && selectedSessionId ? Number(selectedSessionId) : null,
    });
  };

  const openStudentProfile = useCallback(
    (firstArg, secondArg) => {
      const resolved = resolveStudentProfileArgs(activeCourseId, firstArg, secondArg);
      if (!resolved) return;
      if (onOpenStudent) {
        onOpenStudent(resolved.courseId, resolved.studentId);
      } else {
        setLocalDrawer({ open: true, studentId: resolved.studentId });
      }
    },
    [activeCourseId, onOpenStudent]
  );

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
      onDataMutated?.();
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to revoke clearance.");
    } finally {
      setRevoking(false);
    }
  };

  const tierCounts = useMemo(() => {
    const counts = { ALL: 0, SAFE: 0, CLEARED: 0, WARNING: 0, SEVERE: 0, CRITICAL: 0 };
    for (const st of report?.students || []) {
      counts.ALL += 1;
      const key = getTierForPercentage(st.attendance_percentage, st.is_cleared).key;
      if (counts[key] !== undefined) counts[key] += 1;
    }
    return counts;
  }, [report?.students]);

  const classAverage = useMemo(() => {
    const list = report?.students || [];
    if (list.length === 0) return null;
    const sum = list.reduce((acc, st) => acc + (Number(st.attendance_percentage) || 0), 0);
    return Math.round((sum / list.length) * 10) / 10;
  }, [report?.students]);

  const filteredSummaryStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    const list = (report?.students || []).filter((st) => {
      if (tierFilter === "BORDERLINE") {
        if (!isBorderlineWithinMargin(st, clearanceMargin, report?.total_sessions || 0)) return false;
      } else if (tierFilter === "CLEARED") {
        if (!st.is_cleared) return false;
      } else if (tierFilter === "CRITICAL_GROUP") {
        const tierKey = getTierForPercentage(st.attendance_percentage, st.is_cleared).key;
        if (tierKey !== "CRITICAL" && tierKey !== "SEVERE") return false;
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

  const hasDateFilter = Boolean(dateFrom || dateTo);
  const dateLabel = hasDateFilter
    ? `${dateFrom || "Start"} → ${dateTo || "Now"}`
    : "All Dates";
  const totalEnrolled = report?.students?.length || 0;
  const atRiskTotal = report?.defaulters_list?.length || 0;
  const onTrackCount = Math.max(0, totalEnrolled - atRiskTotal);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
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
          onDataMutated?.();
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

      {/* Layer 1: Unified Bento Course Hero + Inline 3-Column Metrics (Student-UI DNA) */}
      <section className="glass-a no-print" style={{ padding: "18px 22px", borderRadius: 18, display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div style={{ minWidth: 0, flex: "1 1 260px" }}>
            {courses.length > 1 ? (
              <div className="quorum-course-select-wrap">
                <select
                  id="course-select"
                  aria-label="Select course"
                  className="quorum-course-select"
                  value={activeCourseId}
                  onChange={(e) => handleCourseChange(e.target.value)}
                >
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <span
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    right: 6,
                    pointerEvents: "none",
                    width: 24,
                    height: 24,
                    borderRadius: 7,
                    background: "var(--emerald-dim)",
                    border: "1px solid var(--tier-safe-border)",
                    color: "var(--emerald)",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <ChevronDown size={14} />
                </span>
              </div>
            ) : (
              <h1 style={{ margin: 0, fontSize: 21, fontWeight: 700, letterSpacing: "-0.025em" }}>
                {report?.course_name || courses[0]?.name || "Course Reports"}
              </h1>
            )}
            <p className="text-meta" style={{ margin: "3px 0 0", fontSize: 12.5 }}>
              {report?.institution_name ? `${report.institution_name} · ` : ""}
              {report?.department_name ? `${report.department_name} · ` : ""}
              {report?.semester_name ? `${report.semester_name}` : "Attendance analytics & management"}
            </p>
          </div>

          {/* Compact Action Controls: Date Popover + Refresh + Export */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div ref={datePopoverRef} style={{ position: "relative" }}>
              <button
                type="button"
                onClick={() => setDateMenuOpen((o) => !o)}
                aria-expanded={dateMenuOpen}
                className="btn-secondary teacher-touch-btn"
                style={{
                  padding: "7px 12px",
                  fontSize: 12.5,
                  borderColor: hasDateFilter ? "var(--tier-safe-border)" : undefined,
                  color: hasDateFilter ? "var(--emerald)" : undefined,
                }}
              >
                <Calendar size={14} />
                <span>{dateLabel}</span>
              </button>

              <AnimatedPresence
                show={dateMenuOpen}
                duration={180}
                enterClass="ui-popover-in"
                exitClass="ui-popover-out"
                className="quorum-date-popover"
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)" }}>
                    Filter by Date Range
                  </span>
                  <button
                    type="button"
                    onClick={() => setDateMenuOpen(false)}
                    aria-label="Close date filter"
                    style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", padding: 2 }}
                  >
                    <X size={14} />
                  </button>
                </div>

                <div>
                  <label htmlFor="report-date-from" className="text-meta" style={{ fontSize: 11.5, marginBottom: 4 }}>
                    From
                  </label>
                  <input
                    id="report-date-from"
                    type="date"
                    className="form-input"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    style={{ fontSize: 13, minHeight: 38 }}
                  />
                </div>

                <div>
                  <label htmlFor="report-date-to" className="text-meta" style={{ fontSize: 11.5, marginBottom: 4 }}>
                    To
                  </label>
                  <input
                    id="report-date-to"
                    type="date"
                    className="form-input"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    style={{ fontSize: 13, minHeight: 38 }}
                  />
                </div>

                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, paddingTop: 4 }}>
                  <button
                    type="button"
                    disabled={!hasDateFilter}
                    onClick={() => {
                      setDateFrom("");
                      setDateTo("");
                      setDateMenuOpen(false);
                    }}
                    className="btn-secondary"
                    style={{ padding: "6px 12px", fontSize: 12 }}
                  >
                    Reset
                  </button>
                  <button
                    type="button"
                    onClick={() => setDateMenuOpen(false)}
                    className="btn-primary"
                    style={{ padding: "6px 14px", fontSize: 12 }}
                  >
                    Apply
                  </button>
                </div>
              </AnimatedPresence>
            </div>

            <button
              type="button"
              onClick={() => fetchReports()}
              aria-label="Refresh report"
              title="Refresh report"
              className="btn-secondary teacher-touch-btn"
              style={{ padding: "7px 10px" }}
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            </button>

            <button
              type="button"
              onClick={() => setExportOpen(true)}
              className="btn-primary teacher-touch-btn"
              disabled={loading || !report}
              style={{ padding: "8px 15px", fontSize: 13, gap: 7 }}
            >
              <FileSpreadsheet size={15} /> Export / Print
            </button>
          </div>
        </div>

        {/* Inline 3-Column Hairline Metrics Strip */}
        {report && !loading && (
          <div className="quorum-bento-metrics">
            <div className="quorum-bento-metric">
              <div>
                <div className="text-meta" style={{ fontSize: 11.5, fontWeight: 600 }}>Sessions Held</div>
                <div style={{ fontSize: 24, fontWeight: 700, color: "var(--text-primary)", marginTop: 2, letterSpacing: "-0.03em" }}>
                  {report.total_sessions || 0}
                </div>
              </div>
              {classAverage !== null && (
                <span
                  className="badge"
                  style={{
                    background: "var(--emerald-dim)",
                    color: "var(--emerald)",
                    border: "1px solid var(--tier-safe-border)",
                    fontSize: 11.5,
                  }}
                >
                  {classAverage.toFixed(1)}% avg
                </span>
              )}
            </div>

            <div className="quorum-bento-metric">
              <div>
                <div className="text-meta" style={{ fontSize: 11.5, fontWeight: 600 }}>Students Enrolled</div>
                <div style={{ fontSize: 24, fontWeight: 700, color: "var(--emerald)", marginTop: 2, letterSpacing: "-0.03em" }}>
                  {totalEnrolled}
                </div>
              </div>
              <span
                className="badge"
                style={{
                  background: "var(--emerald-dim)",
                  color: "var(--emerald)",
                  border: "1px solid var(--tier-safe-border)",
                  fontSize: 11.5,
                }}
              >
                {onTrackCount} at 75%+{(report.cleared_count || 0) > 0 ? ` · ${report.cleared_count} cleared` : ""}
              </span>
            </div>

            <div className="quorum-bento-metric">
              <div>
                <div className="text-meta" style={{ fontSize: 11.5, fontWeight: 600 }}>At-Risk (&lt;75%)</div>
                <div
                  style={{
                    fontSize: 24,
                    fontWeight: 700,
                    color: atRiskTotal > 0 ? "var(--danger)" : "var(--emerald)",
                    marginTop: 2,
                    letterSpacing: "-0.03em",
                  }}
                >
                  {atRiskTotal}
                </div>
              </div>
              {atRiskTotal > 0 ? (
                <button
                  type="button"
                  onClick={() => handleSubTabChange("alerts")}
                  className="badge"
                  style={{
                    background: "var(--tier-critical-bg)",
                    color: "var(--tier-critical)",
                    border: "1px solid var(--tier-critical-border)",
                    fontSize: 11.5,
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  Review in Alerts ›
                </button>
              ) : (
                <span
                  className="badge"
                  style={{
                    background: "var(--emerald-dim)",
                    color: "var(--emerald)",
                    border: "1px solid var(--tier-safe-border)",
                    fontSize: 11.5,
                  }}
                >
                  All on track
                </span>
              )}
            </div>
          </div>
        )}
      </section>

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
          <BookOpen size={30} color="var(--emerald)" style={{ marginBottom: 10 }} />
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>No Courses Assigned</h3>
          <p className="text-meta" style={{ marginTop: 6 }}>
            You don&apos;t have any courses assigned yet. Once an administrator assigns a course, its attendance reports will appear here.
          </p>
        </div>
      ) : (
        <div className="no-print" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Layer 2: Clean 4-Item Course Sub-Tabs + Previous Semester Attendance Toggle */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
            <div
              className="quorum-subtabs"
              role="tablist"
              aria-label="Course report sections"
            >
              {[
                { id: "summary", label: "Roster", count: totalEnrolled },
                { id: "alerts", label: "At-Risk Alerts", count: atRiskTotal, isRisk: atRiskTotal > 0 },
                { id: "sessions", label: "Sessions & Overrides", count: sessions.length },
                { id: "trends", label: "Trends" },
              ].map((t) => {
                const active = activeReportView === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleSubTabChange(t.id)}
                    className={`quorum-subtab ${active ? "active" : ""}`}
                  >
                    {active && <span className="quorum-subtab-dot" />}
                    <span>{t.label}</span>
                    {t.count !== undefined && (
                      <span className={`quorum-subtab-count ${t.isRisk ? "risk" : ""}`}>
                        {t.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {((report?.archived_count || 0) > 0 || enrollmentScope === "archived") && (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                <div className="quorum-segmented" role="group" aria-label="Enrollment scope">
                  <button
                    type="button"
                    onClick={() => setEnrollmentScope("active")}
                    aria-pressed={enrollmentScope === "active"}
                    className={`quorum-seg-btn ${enrollmentScope === "active" ? "active" : ""}`}
                  >
                    Active Students ({report?.active_count ?? 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setEnrollmentScope("archived")}
                    aria-pressed={enrollmentScope === "archived"}
                    className={`quorum-seg-btn ${enrollmentScope === "archived" ? "active" : ""}`}
                  >
                    Previous Semester Attendance ({report?.archived_count ?? 0})
                  </button>
                </div>
                {enrollmentScope === "archived" && (
                  <span className="text-meta" style={{ fontSize: 11.5 }}>
                    Read-only attendance records from students promoted out of this course.
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Animated Sub-Tab Content */}
          <FadeSwitch activeKey={activeReportView} fadeOutDuration={135}>
            {/* 1. ROSTER */}
            {activeReportView === "summary" && (
              totalEnrolled > 0 ? (
                <div className="glass-a" style={{ borderRadius: 16, overflow: "hidden", display: "flex", flexDirection: "column" }}>
                  {/* Single Tidy Toolbar: Search + Hairline Segmented Status Filter + Sort */}
                  <div
                    style={{
                      padding: "14px 18px",
                      borderBottom: "1px solid var(--glass-inner)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: 10,
                    }}
                  >
                    <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 360 }}>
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

                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", maxWidth: "100%" }}>
                      <div className="quorum-segmented" role="group" aria-label="Filter roster by standing">
                        {[
                          { id: "ALL", label: `All (${tierCounts.ALL})`, dot: "var(--emerald)" },
                          { id: "SAFE", label: `Good (${tierCounts.SAFE})`, dot: "var(--emerald)" },
                          ...(tierCounts.CLEARED > 0
                            ? [{ id: "CLEARED", label: `Cleared (${tierCounts.CLEARED})`, dot: "var(--cyan)" }]
                            : []),
                          ...(eligibleBorderlineStudents.length > 0
                            ? [{ id: "BORDERLINE", label: `Borderline (${eligibleBorderlineStudents.length})`, dot: "var(--warning)" }]
                            : []),
                          { id: "WARNING", label: `Watch (${tierCounts.WARNING})`, dot: "var(--warning)" },
                          { id: "CRITICAL_GROUP", label: `Critical (${tierCounts.CRITICAL + tierCounts.SEVERE})`, dot: "var(--danger)" },
                        ].map((chip) => {
                          const isSelected = tierFilter === chip.id;
                          return (
                            <button
                              key={chip.id}
                              type="button"
                              onClick={() => setTierFilter(chip.id)}
                              aria-pressed={isSelected}
                              className={`quorum-seg-btn ${isSelected ? "active" : ""}`}
                            >
                              <span className="quorum-seg-dot" style={{ background: chip.dot }} />
                              {chip.label}
                            </button>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setSortBy((s) =>
                            s === "reg" ? "pct_asc" : s === "pct_asc" ? "pct_desc" : s === "pct_desc" ? "name" : "reg"
                          )
                        }
                        className="btn-secondary"
                        style={{ padding: "6px 11px", fontSize: 12, minHeight: 36 }}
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
                  </div>

                  {/* Calm Sapphire Borderline Clearance Strip (only for active enrollments) */}
                  {anyBorderlineOrCleared && enrollmentScope !== "archived" && (
                    <div
                      style={{
                        padding: "10px 18px",
                        background: "var(--glass-c)",
                        borderBottom: "1px solid var(--glass-inner)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                        gap: 10,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600, color: "var(--emerald)" }}>
                          <ShieldCheck size={15} /> Borderline Clearance (to 75%)
                        </span>
                        <div className="quorum-segmented" role="group" aria-label="Borderline clearance margin">
                          {CLEARANCE_MARGIN_OPTIONS.map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setClearanceMargin(m)}
                              aria-pressed={clearanceMargin === m}
                              className={`quorum-seg-btn ${clearanceMargin === m ? "active" : ""}`}
                              style={{ padding: "4px 9px", fontSize: 11.5 }}
                            >
                              {m}% ({75 - m}%+)
                            </button>
                          ))}
                        </div>
                        <span className="text-meta" style={{ fontSize: 12 }}>
                          {report?.cleared_count || 0} cleared · {eligibleBorderlineStudents.length} eligible
                        </span>
                      </div>

                      {eligibleBorderlineStudents.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setClearanceModalStudents(eligibleBorderlineStudents);
                            setClearanceModalOpen(true);
                          }}
                          className="btn-primary teacher-touch-btn"
                          style={{ padding: "6px 13px", fontSize: 12 }}
                        >
                          <ShieldCheck size={13} /> Clear {eligibleBorderlineStudents.length} Student{eligibleBorderlineStudents.length === 1 ? "" : "s"} to 75%
                        </button>
                      )}
                    </div>
                  )}

                  {/* Student Summary Table */}
                  <div className="table-container" style={{ marginTop: 0, border: "none", borderRadius: 0, background: "transparent" }}>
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
                              <td style={{ fontWeight: 600, color: "var(--text-muted)", fontFamily: "monospace", fontSize: 12.5 }}>
                                {regNo}
                              </td>
                              <td>
                                <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)", display: "flex", alignItems: "center", gap: 4 }}>
                                  {getStudentDisplayName(student)}
                                  <ChevronRight size={13} color="var(--text-muted)" />
                                </div>
                                <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{student.email}</div>
                              </td>
                              <td style={{ color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>
                                {student.attended_count} / {report.total_sessions}
                              </td>
                              <td>
                                <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 135 }}>
                                  <div style={{ display: "flex", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
                                    <span style={{ fontWeight: 700, fontSize: 14, color: tier.color, fontVariantNumeric: "tabular-nums" }}>
                                      {Number(student.attendance_percentage).toFixed(1)}%
                                    </span>
                                    {student.is_cleared && enrollmentScope !== "archived" && (
                                      <span style={{ fontSize: 11, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
                                        (Actual: {rawPct.toFixed(1)}%)
                                      </span>
                                    )}
                                  </div>
                                  <div className="progress-bar" style={{ maxWidth: 160, marginTop: 0 }}>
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
                                  {student.is_cleared && enrollmentScope !== "archived" && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setRevokeTarget(student);
                                      }}
                                      style={{
                                        background: "transparent",
                                        border: "none",
                                        padding: "4px 6px",
                                        fontSize: 12,
                                        fontWeight: 500,
                                        color: "var(--text-muted)",
                                        cursor: "pointer",
                                        fontFamily: "inherit",
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: 4,
                                      }}
                                      title="Revoke grace clearance"
                                    >
                                      <RotateCcw size={11} /> Revoke
                                    </button>
                                  )}
                                  {isEligible && enrollmentScope !== "archived" && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setClearanceModalStudents([student]);
                                        setClearanceModalOpen(true);
                                      }}
                                      className="btn-secondary"
                                      style={{
                                        padding: "3px 9px",
                                        fontSize: 11.5,
                                        minHeight: 28,
                                        color: "var(--emerald)",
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
                        {filteredSummaryStudents.length === 0 && (
                          <tr>
                            <td colSpan={5} style={{ textAlign: "center", padding: "28px 16px", color: "var(--text-muted)" }}>
                              No students match the current search or filter.
                            </td>
                          </tr>
                        )}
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

            {/* 2. AT-RISK ALERTS (formerly separate top tab) */}
            {activeReportView === "alerts" && (
              <AttendanceAlertsPanel
                embedded
                courses={courses}
                selectedCourseId={activeCourseId}
                onCourseSelect={handleCourseChange}
                courseDefaulters={report?.defaulters_list || []}
                loading={loading}
                error={error}
                onRetry={() => fetchReports()}
                onOpenStudent={openStudentProfile}
                onAttendanceChanged={() => {
                  teacherCache.reports.clear();
                  fetchReports({ silent: true });
                  onDataMutated?.();
                }}
              />
            )}

            {/* 3. SESSIONS & OVERRIDES (unifies History + Session Override) */}
            {activeReportView === "sessions" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
                  <div className="quorum-segmented" role="group" aria-label="Sessions workspace mode">
                    <button
                      type="button"
                      onClick={() => setSessionsMode("override")}
                      className={`quorum-seg-btn ${sessionsMode === "override" ? "active" : ""}`}
                    >
                      <Sliders size={13} /> Session Override
                    </button>
                    <button
                      type="button"
                      onClick={() => setSessionsMode("history")}
                      className={`quorum-seg-btn ${sessionsMode === "history" ? "active" : ""}`}
                    >
                      <List size={13} /> All Past Sessions ({sessions.length})
                    </button>
                  </div>
                </div>

                <FadeSwitch activeKey={sessionsMode} fadeOutDuration={110}>
                  {sessionsMode === "override" ? (
                    sessions.length > 0 ? (
                      <SessionOverridePanel
                        sessions={sessions}
                        selectedSessionId={selectedSessionId}
                        onSessionChange={(sid) => {
                          setSelectedSessionId(sid);
                          onRouteSync?.({ courseId: Number(activeCourseId), reportView: "sessions", sessionId: sid });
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
                          onDataMutated?.();
                        }}
                        onOpenStudent={openStudentProfile}
                      />
                    ) : (
                      <div className="panel-pad glass-b" style={{ textAlign: "center", padding: "40px 24px", borderRadius: 16 }}>
                        <Sliders size={26} color="var(--emerald)" style={{ marginBottom: 10 }} />
                        <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>No Sessions Recorded</h3>
                        <p className="text-meta" style={{ marginTop: 6 }}>
                          Start a session from Home or Courses to record attendance.
                        </p>
                      </div>
                    )
                  ) : (
                    <HistoryTab
                      embedded
                      courses={courses}
                      coursesLoading={effectiveCoursesLoading}
                      initialCourseId={activeCourseId}
                      onOpenOverride={(cId, sessId) => {
                        if (String(cId) !== String(activeCourseId)) {
                          handleCourseChange(String(cId));
                        }
                        setSelectedSessionId(Number(sessId));
                        setSessionsMode("override");
                        onRouteSync?.({ courseId: Number(cId), reportView: "sessions", sessionId: Number(sessId) });
                      }}
                      onUpdateTopic={onUpdateTopic}
                      onSessionDeletedOrRestored={() => {
                        fetchReports({ silent: true });
                        onDataMutated?.();
                      }}
                    />
                  )}
                </FadeSwitch>
              </div>
            )}

            {/* 4. TRENDS */}
            {activeReportView === "trends" && <AttendanceTrendsPanel report={report} />}
          </FadeSwitch>
        </div>
      )}

      {/* Detailed A4 Landscape Print Sheet (6-cell header, date-only sessions, 1–2 pages max) */}
      {report && (() => {
        const { code: printCode, name: printName } = splitCourseCodeAndName(report.course_name || "");
        const printInstructor =
          report.instructor_names?.length
            ? report.instructor_names.join(", ")
            : user?.full_name || user?.email?.split("@")[0] || "—";
        return (
          <div className="print-only-sheet">
            <div style={{ background: "#0f172a", color: "#fff", textAlign: "center", fontWeight: 700, fontSize: 11, padding: "4px 6px", WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" }}>
              {(report.institution_name || "Quorum Academic").toUpperCase()} — ATTENDANCE REPORT
            </div>
            <table style={{ marginBottom: 4, fontSize: 8 }}>
              <tbody>
                <tr>
                  <td style={{ width: "50%", background: "#f8fafc", WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" }}>
                    <strong>Course Code:</strong> {printCode}
                  </td>
                  <td style={{ width: "50%", background: "#f8fafc", WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" }}>
                    <strong>Course Name:</strong> {printName}
                  </td>
                </tr>
                <tr>
                  <td><strong>Department:</strong> {report.department_name || "—"}</td>
                  <td><strong>Semester:</strong> {report.semester_name || "—"}</td>
                </tr>
                <tr>
                  <td style={{ background: "#f8fafc", WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" }}>
                    <strong>Section:</strong> {report.section_name || "—"}
                  </td>
                  <td style={{ background: "#f8fafc", WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" }}>
                    <strong>Instructor:</strong> {printInstructor}
                  </td>
                </tr>
              </tbody>
            </table>
            <table>
              <thead>
                <tr>
                  <th style={{ width: 16, textAlign: "center" }}>#</th>
                  <th style={{ width: 60 }}>Reg. No.</th>
                  <th style={{ width: 88 }}>Name</th>
                  {sessions.map((sess) => {
                    const stacked = formatStackedDayMonth(sess.start_time);
                    const [d, m] = stacked ? stacked.split("\n") : ["—", ""];
                    return (
                      <th key={sess.id} style={{ textAlign: "center", fontSize: 5.5, padding: "2px 1px" }}>
                        <div>{d}</div>
                        {m && <div style={{ fontWeight: 400 }}>{m}</div>}
                      </th>
                    );
                  })}
                  <th style={{ textAlign: "center", width: 26 }}>Total</th>
                  <th style={{ textAlign: "center", width: 28 }}>Attend %</th>
                  <th style={{ textAlign: "center", width: 38 }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredSummaryStudents.map((st, idx) => (
                  <tr key={st.id} style={{ background: idx % 2 === 1 ? "#f8fafc" : "#ffffff" }}>
                    <td style={{ textAlign: "center", color: "#475569" }}>{idx + 1}</td>
                    <td style={{ whiteSpace: "nowrap", fontWeight: 700 }}>{getStudentRegNo(st)}</td>
                    <td style={{ whiteSpace: "nowrap", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", maxWidth: 88 }}>
                      {getStudentDisplayName(st)}
                    </td>
                    {sessions.map((sess) => {
                      const present = st.sessions?.[String(sess.id)] === true;
                      return (
                        <td
                          key={sess.id}
                          className={present ? "print-cell-p" : "print-cell-a"}
                          style={{ textAlign: "center", fontWeight: 700 }}
                        >
                          {present ? "P" : "A"}
                        </td>
                      );
                    })}
                    <td style={{ textAlign: "center", whiteSpace: "nowrap", fontWeight: 700 }}>{st.attended_count}/{report.total_sessions}</td>
                    <td style={{ textAlign: "center", whiteSpace: "nowrap", fontWeight: 700 }}>
                      {Number(st.attendance_percentage).toFixed(1)}%
                    </td>
                    <td style={{ textAlign: "center", whiteSpace: "nowrap", fontWeight: 700 }}>
                      {st.is_cleared ? `Clr (${Number(st.raw_attendance_percentage ?? st.attendance_percentage).toFixed(1)}%)` : st.attendance_percentage >= 75 ? "Clear" : "Short"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })()}
    </div>
  );
}
