import { useCallback, useEffect, useRef, useState } from "react";
import { FadeSwitch } from "../../components/ui/AnimatedPresence";
import { useTeacherSession } from "../../hooks/useTeacherSession";
import OverviewTab from "./OverviewTab";
import LiveTab from "./LiveTab";
import CoursesTab from "./CoursesTab";
import Reports from "../Reports";
import StudentDrawer from "../../components/teacher/StudentDrawer";
import ActivityDrawer from "../../components/teacher/ActivityDrawer";
import CommandPalette from "../../components/teacher/CommandPalette";
import { teacherCache } from "../../utils/teacherCache";

export default function TeacherConsole({
  user,
  route,
  paletteOpen,
  setPaletteOpen,
  activityOpen = false,
  setActivityOpen,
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
    scanUrl,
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
  const [reportsRefreshNonce, setReportsRefreshNonce] = useState(0);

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

  // Reset scroll smoothly when switching top-level tabs if scrolled down
  useEffect(() => {
    if (typeof window !== "undefined" && window.scrollY > 80) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [tab]);

  // Global Teacher Keyboard Shortcuts (Cmd/Ctrl+K, Q, R, /)
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen?.((prev) => !prev);
        return;
      }
      const tag = document.activeElement?.tagName?.toLowerCase();
      const isTyping =
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        document.activeElement?.isContentEditable;
      if (isTyping || paletteOpen || studentDrawer.open || activityOpen) return;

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
  }, [activeSession, tab, paletteOpen, studentDrawer.open, activityOpen, setPaletteOpen, navigate, forceRotate]);

  const openStudent = useCallback((cId, sId) => {
    setStudentDrawer({ open: true, courseId: cId, studentId: sId });
  }, []);

  const handleOpenReportsCourse = useCallback(
    (cId, view = "summary", sessId = null) => {
      navigate({ tab: "reports", courseId: cId, reportView: view, sessionId: sessId });
    },
    [navigate]
  );

  const handleReportsRouteSync = useCallback(
    (sync) => navigate({ tab: "reports", ...sync }, { replace: true }),
    [navigate]
  );

  const handleReportsDataMutated = useCallback(() => {
    fetchOverview({ silent: true });
  }, [fetchOverview]);

  const handleGlobalDataRefresh = useCallback(() => {
    teacherCache.reports.clear();
    teacherCache.history.clear();
    teacherCache.activity = null;
    setReportsRefreshNonce((n) => n + 1);
    if (activeSession?.id) fetchRoster(activeSession.id, { silent: true });
    fetchOverview({ silent: true });
  }, [activeSession?.id, fetchRoster, fetchOverview]);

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
            onOpenReportsCourse={handleOpenReportsCourse}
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
            scanUrl={scanUrl}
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
            onReplicated={() => {
              teacherCache.history.clear();
              teacherCache.reports.clear();
              fetchOverview({ silent: true });
            }}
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

        {tab === "reports" && (
          <Reports
            user={user}
            courses={courses}
            coursesLoading={coursesLoading}
            courseId={courseId}
            initialReportView={reportView}
            initialSessionId={sessionId}
            refreshNonce={reportsRefreshNonce}
            onRouteSync={handleReportsRouteSync}
            onOpenStudent={openStudent}
            onUpdateTopic={updateSessionTopic}
            onDataMutated={handleReportsDataMutated}
          />
        )}
      </FadeSwitch>

      <StudentDrawer
        open={studentDrawer.open}
        courseId={studentDrawer.courseId}
        studentId={studentDrawer.studentId}
        onClose={() => setStudentDrawer({ open: false, courseId: null, studentId: null })}
        onAttendanceChanged={handleGlobalDataRefresh}
      />

      <ActivityDrawer
        open={Boolean(activityOpen)}
        onClose={() => setActivityOpen?.(false)}
        onSessionRestored={() => {
          handleGlobalDataRefresh();
          refreshAll();
        }}
      />

      <CommandPalette
        open={Boolean(paletteOpen)}
        onClose={() => setPaletteOpen?.(false)}
        courses={courses}
        hasActiveSession={Boolean(activeSession)}
        onNavigateTab={(nextTab, opts = {}) => navigate({ tab: nextTab, ...opts })}
        onOpenReportsCourse={handleOpenReportsCourse}
        onOpenActivity={() => setActivityOpen?.(true)}
        onZoomQr={() => {
          navigate({ tab: "live" });
          setIsZoomed(true);
        }}
        onForceRotate={forceRotate}
      />
    </div>
  );
}
