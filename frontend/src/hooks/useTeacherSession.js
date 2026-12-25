import { useState, useEffect, useCallback, useRef } from "react";
import API from "../services/api";
import { parseUTCDate } from "../utils/date";
import { useQrRotation } from "./useQrRotation";
import { useSessionWebSocket } from "./useSessionWebSocket";
import { useToast } from "../components/ui/ToastProvider";
import { teacherCache } from "../utils/teacherCache";
import { haveCourseListsChanged } from "../utils/reportsHelpers";

const DURATION_STORAGE_PREFIX = "quorum_course_duration_";

export function getSavedCourseDuration(courseId, fallback = 60) {
  if (!courseId) return fallback;
  try {
    const raw = localStorage.getItem(`${DURATION_STORAGE_PREFIX}${courseId}`);
    const parsed = parseInt(raw, 10);
    if (!Number.isNaN(parsed) && parsed >= 1 && parsed <= 480) return parsed;
  } catch {
    /* ignore */
  }
  return fallback;
}

export function saveCourseDuration(courseId, minutes) {
  if (!courseId) return;
  const clamped = Math.max(1, Math.min(480, parseInt(minutes, 10) || 60));
  try {
    localStorage.setItem(`${DURATION_STORAGE_PREFIX}${courseId}`, String(clamped));
  } catch {
    /* ignore */
  }
}

export function useTeacherSession() {
  const toast = useToast();

  const [courses, setCourses] = useState(() => teacherCache.courses || []);
  const [coursesLoading, setCoursesLoading] = useState(() => !teacherCache.courses);
  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(true);

  const [activeSession, setActiveSession] = useState(null);
  const [sessionTimeLeft, setSessionTimeLeft] = useState(0);
  const [rotationInterval, setRotationInterval] = useState(10);

  const [roster, setRoster] = useState(null);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [recentScans, setRecentScans] = useState([]);

  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState("");

  const fetchOverview = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setOverviewLoading(true);
    try {
      const res = await API.get("/reports/teacher/overview/");
      setOverview(res.data);
    } catch {
      if (!silent) setOverview(null);
    } finally {
      if (!silent) setOverviewLoading(false);
    }
  }, []);

  const fetchCourses = useCallback(async ({ silent = false } = {}) => {
    if (!silent && !teacherCache.courses) setCoursesLoading(true);
    try {
      const res = await API.get("/auth/courses/");
      const list = Array.isArray(res.data) ? res.data : [];
      teacherCache.courses = list;
      setCourses((prev) => (haveCourseListsChanged(prev, list) ? list : prev));
    } catch {
      setError("Failed to fetch assigned courses.");
    } finally {
      setCoursesLoading(false);
    }
  }, []);

  const fetchActiveSession = useCallback(async () => {
    try {
      const res = await API.get("/sessions/?active=1&limit=5");
      const list = Array.isArray(res.data) ? res.data : res.data?.results || [];
      const activeCandidate = list.find(
        (s) => s.is_active && !s.is_replicated && s.expiry_time && parseUTCDate(s.expiry_time) > new Date()
      );
      if (activeCandidate) {
        const diff = Math.floor((parseUTCDate(activeCandidate.expiry_time) - new Date()) / 1000);
        if (diff > 2) {
          setActiveSession(activeCandidate);
          setSessionTimeLeft(diff);
          return;
        }
      }
      setActiveSession(null);
      setSessionTimeLeft(0);
    } catch {
      /* quiet */
    }
  }, []);

  const fetchRoster = useCallback(
    async (sessionId = activeSession?.id, { silent = false } = {}) => {
      if (!sessionId) {
        setRoster(null);
        return;
      }
      if (!silent) setRosterLoading(true);
      try {
        const res = await API.get(`/sessions/${sessionId}/roster/`);
        setRoster(res.data);
      } catch {
        /* fallback silently on background poll */
      } finally {
        if (!silent) setRosterLoading(false);
      }
    },
    [activeSession?.id]
  );

  // Latest ref so WebSocket callbacks never capture stale closures (Fixes B9)
  const fetchRosterRef = useRef(fetchRoster);
  useEffect(() => {
    fetchRosterRef.current = fetchRoster;
  }, [fetchRoster]);

  const handleSessionExpired = useCallback(() => {
    setActiveSession(null);
    setSessionTimeLeft(0);
    setRoster(null);
    setRecentScans([]);
    fetchOverview({ silent: true });
    fetchCourses({ silent: true });
  }, [fetchOverview, fetchCourses]);

  const clearError = useCallback(() => setError(""), []);

  const {
    tokenUuid,
    scanUrl,
    qrCode,
    timeLeft: qrTimeLeft,
    loading: qrLoading,
    forceRotate,
  } = useQrRotation({
    sessionId: activeSession?.id ?? null,
    initialQrCode: activeSession?.qr_code || null,
    initialTokenUuid: activeSession?.token_uuid || null,
    rotationInterval,
    isPaused: Boolean(activeSession?.is_paused),
    onSessionExpired: handleSessionExpired,
    onError: setError,
    onClearError: clearError,
  });

  const handleLiveAttendanceMarked = useCallback((data) => {
    setRoster((prev) => {
      if (!prev || !prev.students) return prev;
      let incremented = false;
      const students = prev.students.map((st) => {
        if (st.id === data.student_id || st.email === data.student_email) {
          if (!st.is_present) incremented = true;
          return {
            ...st,
            is_present: true,
            marked_at: data.timestamp || new Date().toISOString(),
            sync_status: "synced",
          };
        }
        return st;
      });
      return {
        ...prev,
        present_count:
          typeof data.present_count === "number"
            ? data.present_count
            : (prev.present_count || 0) + (incremented ? 1 : 0),
        students,
      };
    });

    setRecentScans((prev) => {
      const entry = {
        id: `${data.student_id}-${data.timestamp || Date.now()}`,
        studentId: data.student_id,
        name: data.student_name || data.student_email,
        regNo: data.registration_number || (data.student_email ? data.student_email.split("@")[0] : ""),
        timestamp: data.timestamp || new Date().toISOString(),
      };
      return [entry, ...prev.filter((item) => item.studentId !== data.student_id)].slice(0, 8);
    });
  }, []);

  const handleLiveRosterOverride = useCallback(() => {
    fetchRosterRef.current?.(undefined, { silent: true });
  }, []);

  const handleLiveSessionUpdated = useCallback((data) => {
    setActiveSession((prev) => {
      if (!prev || prev.id !== data.session_id) return prev;
      const next = { ...prev };
      if (data.expiry_time) next.expiry_time = data.expiry_time;
      if (typeof data.is_paused === "boolean") next.is_paused = data.is_paused;
      if (typeof data.topic === "string") next.topic = data.topic;
      return next;
    });
    if (data.expiry_time) {
      const diff = Math.max(0, Math.floor((parseUTCDate(data.expiry_time) - new Date()) / 1000));
      setSessionTimeLeft(diff);
    }
  }, []);

  const { isConnected: isWsConnected, status: wsStatus } = useSessionWebSocket({
    sessionId: activeSession?.id ?? null,
    onAttendanceMarked: handleLiveAttendanceMarked,
    onRosterOverride: handleLiveRosterOverride,
    onSessionStopped: handleSessionExpired,
    onSessionUpdated: handleLiveSessionUpdated,
    enabled: Boolean(activeSession),
  });

  // Initial load
  useEffect(() => {
    fetchCourses();
    fetchOverview();
    fetchActiveSession();
  }, [fetchCourses, fetchOverview, fetchActiveSession]);

  // Load & adaptively poll lightweight roster when a session is active.
  // Skips polling while tab is hidden (slow-3G & Railway cost saver) and re-syncs on focus.
  useEffect(() => {
    if (!activeSession?.id) {
      setRoster(null);
      setRecentScans([]);
      return;
    }
    fetchRoster(activeSession.id);
    const pollMs = isWsConnected ? 60000 : 8000;
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchRoster(activeSession.id, { silent: true });
    }, pollMs);

    const handleVisibilityChange = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        fetchRoster(activeSession.id, { silent: true });
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    return () => {
      clearInterval(interval);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    };
  }, [activeSession?.id, isWsConnected, fetchRoster]);

  // Server-synced countdown timer derived from activeSession.expiry_time (Fixes B11c)
  useEffect(() => {
    if (!activeSession?.expiry_time) {
      setSessionTimeLeft(0);
      return;
    }
    const updateRemaining = () => {
      const diff = Math.floor((parseUTCDate(activeSession.expiry_time) - new Date()) / 1000);
      if (diff <= 0) {
        handleSessionExpired();
      } else {
        setSessionTimeLeft(diff);
      }
    };
    updateRemaining();
    const timer = setInterval(updateRemaining, 1000);
    return () => clearInterval(timer);
  }, [activeSession?.expiry_time, handleSessionExpired]);

  const startSession = useCallback(
    async (courseId, durationMinutes = 60, topic = "") => {
      const clampedDuration = Math.max(1, Math.min(480, parseInt(durationMinutes, 10) || 60));
      saveCourseDuration(courseId, clampedDuration);
      setActionLoading(true);
      setError("");
      try {
        const res = await API.post("/sessions/?lightweight=1", {
          course_id: courseId,
          duration_minutes: clampedDuration,
          topic: (topic || "").trim(),
        });
        setActiveSession(res.data);
        setSessionTimeLeft(
          Math.max(1, Math.floor((parseUTCDate(res.data.expiry_time) - new Date()) / 1000))
        );
        teacherCache.history.clear();
        teacherCache.reports.clear();
        fetchOverview({ silent: true });
        fetchCourses({ silent: true });
        toast.success(`Live session started for ${res.data.course_name || "course"}.`);
        return res.data;
      } catch (err) {
        if (err.response?.status === 409 && err.response?.data?.session) {
          const existing = err.response.data.session;
          setActiveSession(existing);
          setSessionTimeLeft(
            Math.max(1, Math.floor((parseUTCDate(existing.expiry_time) - new Date()) / 1000))
          );
          toast.info("Resumed the already-running live session for this course.");
          return existing;
        }
        const msg = err.response?.data?.error || "Failed to start attendance session.";
        setError(msg);
        toast.error(msg);
        return null;
      } finally {
        setActionLoading(false);
      }
    },
    [fetchOverview, fetchCourses, toast]
  );

  const stopSession = useCallback(async () => {
    if (!activeSession) return;
    const currentId = activeSession.id;
    setActiveSession(null);
    setSessionTimeLeft(0);
    setRoster(null);
    setRecentScans([]);
    try {
      await API.post(`/sessions/${currentId}/stop/`);
      teacherCache.history.clear();
      teacherCache.reports.clear();
      toast.success("Attendance session ended.");
      fetchOverview({ silent: true });
      fetchCourses({ silent: true });
    } catch {
      toast.error("Failed to end session on server; re-syncing.");
      fetchActiveSession();
    }
  }, [activeSession, fetchOverview, fetchCourses, fetchActiveSession, toast]);

  const extendSession = useCallback(
    async (minutes = 5) => {
      if (!activeSession) return;
      try {
        const res = await API.patch(`/sessions/${activeSession.id}/?lightweight=1`, { extend_minutes: minutes });
        setActiveSession(res.data);
        toast.success(`Extended session by +${minutes} min.`);
      } catch (err) {
        toast.error(err.response?.data?.error || "Could not extend session.");
      }
    },
    [activeSession, toast]
  );

  const togglePauseSession = useCallback(async () => {
    if (!activeSession) return;
    const nextPaused = !activeSession.is_paused;
    try {
      const res = await API.patch(`/sessions/${activeSession.id}/?lightweight=1`, { is_paused: nextPaused });
      setActiveSession(res.data);
      toast.info(nextPaused ? "Scanning paused. Students cannot mark attendance." : "Scanning resumed.");
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to update pause state.");
    }
  }, [activeSession, toast]);

  const updateSessionTopic = useCallback(
    async (sessionId, topic) => {
      try {
        const res = await API.patch(`/sessions/${sessionId}/?lightweight=1`, { topic });
        if (activeSession?.id === sessionId) {
          setActiveSession(res.data);
        }
        teacherCache.history.clear();
        teacherCache.reports.clear();
        toast.success("Session topic saved.");
        return res.data;
      } catch (err) {
        toast.error(err.response?.data?.error || "Failed to update topic.");
        return null;
      }
    },
    [activeSession?.id, toast]
  );

  const toggleStudentAttendance = useCallback(
    async (studentId, currentStatus) => {
      if (!activeSession) return;
      const nextPresent = !currentStatus;
      // Optimistic roster update
      setRoster((prev) => {
        if (!prev?.students) return prev;
        let delta = 0;
        const students = prev.students.map((st) => {
          if (st.id === studentId) {
            if (st.is_present !== nextPresent) {
              delta = nextPresent ? 1 : -1;
            }
            return {
              ...st,
              is_present: nextPresent,
              marked_at: nextPresent ? new Date().toISOString() : null,
            };
          }
          return st;
        });
        return {
          ...prev,
          present_count: Math.max(0, (prev.present_count || 0) + delta),
          students,
        };
      });

      try {
        await API.post("/attendance/override/", {
          student_id: studentId,
          session_id: activeSession.id,
          action: nextPresent ? "present" : "absent",
        });
        teacherCache.reports.clear();
        teacherCache.history.clear();
      } catch {
        toast.error("Failed to update student attendance status.");
        fetchRoster(activeSession.id, { silent: true });
      }
    },
    [activeSession, fetchRoster, toast]
  );

  const refreshAll = useCallback(() => {
    teacherCache.history.clear();
    teacherCache.reports.clear();
    fetchCourses({ silent: true });
    fetchOverview({ silent: true });
    fetchActiveSession();
    if (activeSession?.id) {
      fetchRoster(activeSession.id, { silent: true });
    }
  }, [fetchCourses, fetchOverview, fetchActiveSession, fetchRoster, activeSession?.id]);

  return {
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
    wsStatus,
    actionLoading,
    error,
    setError,
    fetchOverview,
    fetchCourses,
    fetchRoster,
    refreshAll,
    startSession,
    stopSession,
    extendSession,
    togglePauseSession,
    updateSessionTopic,
    toggleStudentAttendance,
  };
}
