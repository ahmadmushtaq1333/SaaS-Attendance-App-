import { useCallback, useEffect, useRef, useState } from "react";
import API from "../../services/api";
import { FadeSwitch } from "../../components/ui/AnimatedPresence";
import { useTeacherSession } from "../../hooks/useTeacherSession";
import OverviewTab from "./OverviewTab";
import LiveTab from "./LiveTab";
import CoursesTab from "./CoursesTab";
import AttendanceAlertsPanel from "../../components/AttendanceAlertsPanel";
import HistoryTab from "./HistoryTab";
import Reports from "../Reports";
import ActivityTab from "./ActivityTab";
import StudentDrawer from "../../components/teacher/StudentDrawer";
import CommandPalette from "../../components/teacher/CommandPalette";

export default function TeacherConsole({
  user,
  route,
  paletteOpen,
  setPaletteOpen,
  onSyncLiveBadge,
}) {
  const sessionState = useTeacherSession();
  const {
    courses,
    coursesLoading,
    overview,
    overviewLoading,
    activeSession,
    sessionTimeLeft,
    rotationInterval,
    setRotationInterval,
    tokenUuid,
    qrCode,
    qrTimeLeft,
    qrLoading,
    forceRotate,
    roster,
    rosterLoading,
    recentScans,
    isWsConnected,
    actionLoading,
    error,
    fetchOverview,
    fetchRoster,
    refreshAll,
    startSession,
    stopSession,
    extendSession,
    togglePauseSession,
    updateSessionTopic,
    toggleStudentAttendance,
  } = sessionState;

  const { tab, courseId, reportView, sessionId, navigate } = route;

  const [isZoomed, setIsZoomed] = useState(false);
  const rosterSearchRef = useRef(null);

  // Alerts state + per-course cache for instant tab switches (stale-while-revalidate)
  const [selectedAlertCourseId, setSelectedAlertCourseId] = useState("");
  const [courseDefaulters, setCourseDefaulters] = useState(null);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alertsError, setAlertsError] = useState("");
  const defaultersCacheRef = useRef({});

  // Student 360 Drawer state
  const [studentDrawer, setStudentDrawer] = useState({ open: false, courseId: null, studentId: null });

  // Sync live session badge & at-risk count up to top navbar ONLY when session/expiry/count changes (not every 1s tick)
  useEffect(() => {
    onSyncLiveBadge?.({
      hasLive: Boolean(activeSession),
      expiryTime: activeSession?.expiry_time || null,
      atRiskCount: overview?.at_risk_count ?? 0,
    });
  }, [activeSession, overview?.at_risk_count, onSyncLiveBadge]);

  // Reset scroll smoothly when switching tabs if scrolled down
  useEffect(() => {
    if (typeof window !== "undefined" && window.scrollY > 80) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [tab]);

  // Default selectedAlertCourseId once courses load
  useEffect(() => {
    if (courseId) {
      setSelectedAlertCourseId(String(courseId));
    } else if (!selectedAlertCourseId && courses.length > 0) {
      setSelectedAlertCourseId(String(courses[0].id));
    }
  }, [courses, courseId, selectedAlertCourseId]);

  const fetchDefaultersForCourse = useCallback(async (cId, { forceLoading = false } = {}) => {
    if (!cId) return;
    const cached = defaultersCacheRef.current[String(cId)];
    if (cached && !forceLoading) {
      setCourseDefaulters(cached);
      setAlertsLoading(false);
    } else {
      setAlertsLoading(true);
    }
    setAlertsError("");
    try {
      const res = await API.get(`/reports/course/${cId}/`);
      const list = res.data?.defaulters_list || [];
      defaultersCacheRef.current[String(cId)] = list;
      setCourseDefaulters(list);
    } catch (err) {
      if (!cached) {
        setAlertsError(err.response?.data?.error || "Failed to fetch at-risk students.");
        setCourseDefaulters([]);
      }
    } finally {
      setAlertsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "alerts" && selectedAlertCourseId) {
      fetchDefaultersForCourse(selectedAlertCourseId);
    }
  }, [tab, selectedAlertCourseId, fetchDefaultersForCourse]);

  // Global Teacher Keyboard Shortcuts (F10)
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen?.((prev) => !prev);
        return;
      }
      const tag = document.activeElement?.tagName?.toLowerCase();
      const isTyping = tag === "input" || tag === "textarea" || tag === "select" || document.activeElement?.isContentEditable;
      if (isTyping || paletteOpen || studentDrawer.open) return;

      if (e.key === "/" && tab === "live" && activeSession) {
        e.preventDefault();
        rosterSearchRef.current?.focus();
      } else if (e.key.toLowerCase() === "q" && activeSession) {
        e.preventDefault();
        navigate({ tab: "live" });
        setIsZoomed((z) => !z);
      } else if (e.key.toLowerCase() === "r" && tab === "live" && activeSession && !activeSession.is_paused) {
        e.preventDefault();
        forceRotate();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeSession, tab, paletteOpen, studentDrawer.open, setPaletteOpen, navigate, forceRotate]);

  const openStudent = useCallback((cId, sId) => {
    setStudentDrawer({ open: true, courseId: cId, studentId: sId });
  }, []);

  const handleOpenReportsCourse = useCallback(
    (cId, view = "summary", sessId = null) => {
      navigate({ tab: "reports", courseId: cId, reportView: view, sessionId: sessId });
    },
    [navigate]
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}

      <FadeSwitch activeKey={tab} fadeOutDuration={135}>
        {tab === "overview" && (
          <OverviewTab
            user={user}
            courses={courses}
            overview={overview}
            overviewLoading={overviewLoading}
            activeSession={activeSession}
            sessionTimeLeft={sessionTimeLeft}
            roster={roster}
            actionLoading={actionLoading}
            onStartSession={startSession}
            onNavigateTab={(nextTab) => navigate({ tab: nextTab })}
            onOpenReportsCourse={(cId) => handleOpenReportsCourse(cId)}
            onOpenStudent={openStudent}
          />
        )}

        {tab === "live" && (
          <LiveTab
            courses={courses}
            activeSession={activeSession}
            sessionTimeLeft={sessionTimeLeft}
            rotationInterval={rotationInterval}
            setRotationInterval={setRotationInterval}
            tokenUuid={tokenUuid}
            qrCode={qrCode}
            qrTimeLeft={qrTimeLeft}
            qrLoading={qrLoading}
            forceRotate={forceRotate}
            roster={roster}
            rosterLoading={rosterLoading}
            recentScans={recentScans}
            isWsConnected={isWsConnected}
            rosterSearchRef={rosterSearchRef}
            isZoomed={isZoomed}
            setIsZoomed={setIsZoomed}
            onStopSession={() => {
              setIsZoomed(false);
              stopSession();
            }}
            onExtendSession={extendSession}
            onTogglePause={togglePauseSession}
            onUpdateTopic={updateSessionTopic}
            onToggleStudent={toggleStudentAttendance}
            onOpenStudent={openStudent}
            onGoCourses={() => navigate({ tab: "courses" })}
            onReplicated={() => fetchOverview({ silent: true })}
          />
        )}

        {tab === "courses" && (
          <CoursesTab
            courses={courses}
            loading={coursesLoading}
            activeSession={activeSession}
            actionLoading={actionLoading}
            onStartSession={startSession}
            onResumeLive={() => navigate({ tab: "live" })}
            onOpenReportsCourse={(cId) => handleOpenReportsCourse(cId)}
          />
        )}

        {tab === "alerts" && (
          <AttendanceAlertsPanel
            courses={courses}
            selectedCourseId={selectedAlertCourseId}
            onCourseSelect={(id) => {
              setSelectedAlertCourseId(id);
              navigate({ tab: "alerts", courseId: Number(id) }, { replace: true });
            }}
            courseDefaulters={courseDefaulters}
            loading={alertsLoading}
            error={alertsError}
            onRetry={() => fetchDefaultersForCourse(selectedAlertCourseId)}
            onOpenStudent={openStudent}
          />
        )}

        {tab === "history" && (
          <HistoryTab
            courses={courses}
            initialCourseId={courseId}
            onOpenOverride={(cId, sessId) => handleOpenReportsCourse(cId, "override", sessId)}
            onUpdateTopic={updateSessionTopic}
            onSessionDeletedOrRestored={() => refreshAll()}
          />
        )}

        {tab === "reports" && (
          <Reports
            user={user}
            courseId={courseId}
            initialReportView={reportView}
            initialSessionId={sessionId}
            onRouteSync={(sync) => navigate({ tab: "reports", ...sync }, { replace: true })}
            onOpenStudent={openStudent}
            onBack={() => navigate({ tab: "overview" })}
          />
        )}

        {tab === "activity" && <ActivityTab onSessionRestored={() => refreshAll()} />}
      </FadeSwitch>

      <StudentDrawer
        open={studentDrawer.open}
        courseId={studentDrawer.courseId}
        studentId={studentDrawer.studentId}
        onClose={() => setStudentDrawer({ open: false, courseId: null, studentId: null })}
        onAttendanceChanged={() => {
          if (activeSession?.id) fetchRoster(activeSession.id, { silent: true });
          if (tab === "alerts" && selectedAlertCourseId) fetchDefaultersForCourse(selectedAlertCourseId);
          fetchOverview({ silent: true });
        }}
      />

      <CommandPalette
        open={Boolean(paletteOpen)}
        onClose={() => setPaletteOpen?.(false)}
        courses={courses}
        hasActiveSession={Boolean(activeSession)}
        onNavigateTab={(nextTab) => navigate({ tab: nextTab })}
        onOpenReportsCourse={(cId) => handleOpenReportsCourse(cId)}
        onZoomQr={() => {
          navigate({ tab: "live" });
          setIsZoomed(true);
        }}
        onForceRotate={forceRotate}
      />
    </div>
  );
}
