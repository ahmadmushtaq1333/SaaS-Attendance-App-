import { useRef, useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import jsQR from "jsqr";
import API from "../services/api";
import { saveScanOffline, getPendingScansCount, syncOfflineScans } from "../services/offline";
import { extractTokenUuid, readInstantScanPref } from "../utils/qrToken";
import { formatSessionDateTime } from "../utils/date";
import { calculateSafetyMetrics } from "../utils/attendanceCalculator";
import {
  Camera, RefreshCw, Wifi, WifiOff, CheckCircle, AlertCircle, Info, ScanLine,
  ArrowLeft, ChevronRight, TrendingDown, Clock, Calendar, CheckCircle2,
  XCircle, BookOpen, Shield, GraduationCap, Home, LogOut, X
} from "lucide-react";

import ProgressRing from "../components/ProgressRing";
import DashboardActionCard from "../components/DashboardActionCard";
import SafetyBadge from "../components/student/SafetyBadge";
import AttendanceSafetyCalculator from "../components/student/AttendanceSafetyCalculator";
import AttendanceHeatmap from "../components/student/AttendanceHeatmap";
import AnimatedPresence, { FadeSwitch } from "../components/ui/AnimatedPresence";

const ZOOM_LEVELS = [1, 2, 3];
const CAMERA_GRANTED_KEY = "quorum_camera_granted";

function readCameraGrantedPref() {
  try {
    return typeof window !== "undefined" && window.localStorage?.getItem(CAMERA_GRANTED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeCameraGrantedPref(granted) {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    if (granted) window.localStorage.setItem(CAMERA_GRANTED_KEY, "1");
    else window.localStorage.removeItem(CAMERA_GRANTED_KEY);
  } catch {
    // Ignore private-mode storage errors
  }
}

export default function StudentDashboard({
  user,
  initialView,
  initialCourseId = null,
  initialCourseName = "",
  initialStatusMsg = null,
  onConsumeLaunchState,
  onLogout,
  onPromotionNoticeDismissed,
}) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const isScanningRef = useRef(false);
  const isStartingCameraRef = useRef(false);
  const isInScannerViewRef = useRef(false);
  const isMarkingRef = useRef(false);
  const retryTimerRef = useRef(null);
  const lastDecodeTsRef = useRef(0);
  const rafIdRef = useRef(null);
  const zoomRef = useRef(1);
  const trackCapsRef = useRef(null);
  const pinchStartDistRef = useRef(null);
  const pinchStartZoomRef = useRef(1);
  const handleQRMarkRef = useRef(null);

  const [activeView, setActiveView] = useState(() => {
    if (initialView) return initialView;
    return readInstantScanPref() ? "scanner" : "grid";
  });
  const [attendanceFilter, setAttendanceFilter] = useState("all");
  const [statusMsg, setStatusMsg] = useState(() => initialStatusMsg || { text: "", type: "" });
  const [offlineCount, setOfflineCount] = useState(0);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [scanning, setScanning] = useState(false);
  const [cameraState, setCameraState] = useState(() =>
    readCameraGrantedPref() ? "starting" : "needs_permission"
  ); // needs_permission | starting | active | denied | error
  const [scanPhase, setScanPhase] = useState("idle"); // idle | processing | retrying
  const [zoom, setZoom] = useState(1);
  const [hasHardwareZoom, setHasHardwareZoom] = useState(false);

  // Attendance data
  const [courses, setCourses] = useState([]);
  const [coursesLoading, setCoursesLoading] = useState(false);
  const [selectedCourse, setSelectedCourse] = useState(null);
  const [courseDetail, setCourseDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Unmistakable QR Scan Confirmation Popup Modal (only for server-verified success / already_recorded)
  const [scanConfirmModal, setScanConfirmModal] = useState(null);
  // One-time Student Batch Promotion / Graduation welcome banner
  const [dismissingNotice, setDismissingNotice] = useState(false);
  const [noticeDismissedLocally, setNoticeDismissedLocally] = useState(false);
  const activeNotice = !noticeDismissedLocally ? user?.pending_promotion_notice || null : null;

  const activeViewRef = useRef(activeView);
  const coursesRef = useRef(courses);
  const internalDepthRef = useRef(0);

  useEffect(() => {
    activeViewRef.current = activeView;
  }, [activeView]);

  useEffect(() => {
    coursesRef.current = courses;
  }, [courses]);

  // Sync student sub-views with browser/Android history so hardware Back button stays inside Quorum
  const navigateToView = useCallback(
    (nextView, { course = null, filter = null, replace = false } = {}) => {
      if (filter !== null) setAttendanceFilter(filter);
      if (nextView === "detail" && course) {
        setSelectedCourse(course);
      } else if (nextView !== "detail") {
        setSelectedCourse(null);
        setCourseDetail(null);
      }
      if (nextView !== "scanner") {
        stopScanning();
      }
      setActiveView(nextView);

      if (typeof window !== "undefined" && window.history?.pushState) {
        const statePayload = {
          quorumStudentView: nextView,
          courseId: nextView === "detail" ? course?.course_id ?? null : null,
        };
        if (replace) {
          window.history.replaceState(statePayload, "");
        } else if (
          window.history.state?.quorumStudentView !== nextView ||
          window.history.state?.courseId !== statePayload.courseId
        ) {
          window.history.pushState(statePayload, "");
          internalDepthRef.current += 1;
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!window.history.state?.quorumStudentView) {
      if (activeViewRef.current !== "grid") {
        // Seed a homepage entry underneath direct-launch views (e.g. "Open straight to camera")
        // so the phone's hardware Back button lands on the homepage instead of closing the tab.
        window.history.replaceState({ quorumStudentView: "grid", courseId: null }, "");
        window.history.pushState({ quorumStudentView: activeViewRef.current, courseId: null }, "");
        internalDepthRef.current = 1;
      } else {
        window.history.replaceState({ quorumStudentView: "grid", courseId: null }, "");
      }
    }

    const handlePopState = (event) => {
      internalDepthRef.current = Math.max(0, internalDepthRef.current - 1);
      const targetView = event.state?.quorumStudentView || "grid";
      const targetCourseId = event.state?.courseId || null;

      if (targetView !== "scanner") {
        isInScannerViewRef.current = false;
        stopScanning();
        setStatusMsg({ text: "", type: "" });
      }

      if (targetView === "detail" && targetCourseId) {
        const found = coursesRef.current.find((c) => c.course_id === targetCourseId) || null;
        setSelectedCourse(found);
        setActiveView(found ? "detail" : "attendance");
      } else {
        setSelectedCourse(null);
        setCourseDetail(null);
        setActiveView(targetView);
      }
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleBackNavigation = useCallback(() => {
    const current = activeViewRef.current;
    if (current === "grid") return;
    // Only pop browser history when we actually pushed an earlier Quorum entry in this tab
    if (typeof window !== "undefined" && internalDepthRef.current > 0) {
      window.history.back();
      return;
    }
    if (current === "detail") {
      navigateToView("attendance", { replace: true });
    } else {
      setStatusMsg({ text: "", type: "" });
      navigateToView("grid", { replace: true });
    }
  }, [navigateToView]);

  const fetchAttendanceSummary = useCallback(async () => {
    setCoursesLoading(true);
    try {
      const res = await API.get("/reports/student/");
      const list = res.data.courses || [];
      setCourses(list);
      return list;
    } catch {
      console.error("Failed to fetch attendance summary");
      return [];
    } finally {
      setCoursesLoading(false);
    }
  }, []);

  const fetchCourseDetail = useCallback(async (courseId) => {
    setDetailLoading(true);
    try {
      const res = await API.get(`/reports/student/course/${courseId}/`);
      setCourseDetail(res.data);
    } catch {
      console.error("Failed to fetch course detail");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const openCourseById = useCallback(
    async (courseId, fallbackCourseName = "") => {
      if (!courseId) {
        navigateToView("grid", { replace: true });
        return;
      }
      let target = coursesRef.current.find((c) => Number(c.course_id) === Number(courseId));
      if (!target) {
        const freshList = await fetchAttendanceSummary();
        target = freshList.find((c) => Number(c.course_id) === Number(courseId));
      }
      const resolvedCourse = target || {
        course_id: Number(courseId),
        course_name: fallbackCourseName || "Course",
        total_sessions: 0,
        attended_count: 0,
        attendance_percentage: 0,
      };
      navigateToView("detail", { course: resolvedCourse });
      fetchCourseDetail(resolvedCourse.course_id);
    },
    [navigateToView, fetchAttendanceSummary, fetchCourseDetail]
  );

  const handleDismissPromotionNotice = async () => {
    if (!activeNotice || dismissingNotice) return;
    setDismissingNotice(true);
    try {
      await API.post("/auth/promotion-notice/dismiss/", { notice_id: activeNotice.id });
    } catch {
      // Still dismiss locally so user isn't stuck
    } finally {
      setNoticeDismissedLocally(true);
      setDismissingNotice(false);
      onPromotionNoticeDismissed?.();
    }
  };

  useEffect(() => {
    if (initialView === "detail" && initialCourseId) {
      openCourseById(initialCourseId, initialCourseName);
    } else if (initialView) {
      navigateToView(initialView, { replace: true });
    }
    if (initialStatusMsg) {
      setStatusMsg(initialStatusMsg);
    }
    if (initialView || initialCourseId || initialStatusMsg) {
      onConsumeLaunchState?.();
    }
  }, [initialView, initialCourseId, initialCourseName, initialStatusMsg, onConsumeLaunchState, navigateToView, openCourseById]);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  const fallbackName = user.email?.split("@")[0]?.split(".")[0];
  const displayName = user.full_name || (fallbackName ? fallbackName.charAt(0).toUpperCase() + fallbackName.slice(1) : "Student");

  const triggerSync = async () => {
    const count = await getPendingScansCount();
    if (count > 0) {
      setStatusMsg({ text: "Syncing offline records…", type: "info" });
      try {
        const res = await syncOfflineScans();
        setStatusMsg({ text: `Successfully synced ${res.success_count} scans!`, type: "success" });
        setOfflineCount(0);
      } catch { setStatusMsg({ text: "Sync failed. Will retry later.", type: "error" }); }
    }
  };

  useEffect(() => {
    const handleOnline = () => { setIsOnline(true); triggerSync(); };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    getPendingScansCount().then(setOfflineCount);
    fetchAttendanceSummary();
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [fetchAttendanceSummary]);


  const applyZoom = useCallback(async (nextZoom) => {
    const clamped = Math.max(1, Math.min(3, Number(nextZoom) || 1));
    const rounded = Math.round(clamped * 10) / 10;
    zoomRef.current = rounded;
    setZoom(rounded);

    const videoTrack = videoRef.current?.srcObject?.getVideoTracks?.()[0];
    const caps = trackCapsRef.current;
    if (videoTrack && caps?.zoom) {
      const target = Math.max(caps.zoom.min, Math.min(caps.zoom.max, rounded));
      try {
        await videoTrack.applyConstraints({ advanced: [{ zoom: target }] });
      } catch {
        // Ignore if browser rejects dynamic zoom constraint; digital crop zoom handles it seamlessly
      }
    }
  }, []);

  const stopScanning = useCallback(() => {
    if (rafIdRef.current) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (videoRef.current?.srcObject) {
      videoRef.current.srcObject.getTracks().forEach((t) => t.stop());
      videoRef.current.srcObject = null;
    }
    trackCapsRef.current = null;
    setHasHardwareZoom(false);
    setScanning(false);
    setScanPhase("idle");
    isScanningRef.current = false;
    isStartingCameraRef.current = false;
    isMarkingRef.current = false;
  }, []);

  const tick = useCallback((nowTs = 0) => {
    if (!isScanningRef.current) return;
    // Throttle CPU-heavy jsQR decoding to ~9 fps (110ms) and max 640px wide so 120Hz phones stay silky smooth
    if (
      !isMarkingRef.current &&
      nowTs - lastDecodeTsRef.current >= 110 &&
      videoRef.current?.readyState === videoRef.current.HAVE_ENOUGH_DATA
    ) {
      lastDecodeTsRef.current = nowTs;
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        const vw = videoRef.current.videoWidth;
        const vh = videoRef.current.videoHeight;
        if (vw > 0 && vh > 0 && ctx) {
          // Software center-crop zoom fallback when hardware camera zoom is unavailable (e.g. iOS Safari)
          const effectiveDigitalZoom = trackCapsRef.current?.zoom ? 1 : Math.max(1, zoomRef.current);
          const sw = Math.max(1, Math.floor(vw / effectiveDigitalZoom));
          const sh = Math.max(1, Math.floor(vh / effectiveDigitalZoom));
          const sx = Math.floor((vw - sw) / 2);
          const sy = Math.floor((vh - sh) / 2);
          const scale = Math.min(1, 640 / sw);
          const dw = Math.max(1, Math.floor(sw * scale));
          const dh = Math.max(1, Math.floor(sh * scale));
          if (canvas.width !== dw) canvas.width = dw;
          if (canvas.height !== dh) canvas.height = dh;
          ctx.drawImage(videoRef.current, sx, sy, sw, sh, 0, 0, dw, dh);
          const imageData = ctx.getImageData(0, 0, dw, dh);
          const code = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: "dontInvert" });
          if (code?.data) {
            handleQRMarkRef.current?.(code.data);
          }
        }
      }
    }
    if (isScanningRef.current) {
      rafIdRef.current = requestAnimationFrame(tick);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startScanning = useCallback(async () => {
    if (isScanningRef.current || isStartingCameraRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraState("error");
      setStatusMsg({
        text: "Camera API unavailable. The app must be opened over HTTPS to access the camera.",
        type: "error",
      });
      return;
    }

    isStartingCameraRef.current = true;
    setCameraState("starting");

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
      });

      // Remember permission grant so repeat scans never flash/ask "Enable Camera" again
      writeCameraGrantedPref(true);

      const video = videoRef.current;
      // User left scanner view while lens was warming up — release stream cleanly
      if (!video || !isInScannerViewRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        isStartingCameraRef.current = false;
        return;
      }

      const videoTrack = stream.getVideoTracks?.()[0];
      const caps = videoTrack?.getCapabilities ? videoTrack.getCapabilities() : null;
      trackCapsRef.current = caps;
      setHasHardwareZoom(Boolean(caps?.zoom));

      video.setAttribute("playsinline", "true");
      video.setAttribute("muted", "true");
      video.muted = true;
      video.srcObject = stream;
      await video.play();

      isStartingCameraRef.current = false;
      isScanningRef.current = true;
      isMarkingRef.current = false;
      lastDecodeTsRef.current = 0;
      setScanning(true);
      setCameraState("active");
      setScanPhase("idle");
      rafIdRef.current = requestAnimationFrame(tick);

      if (caps?.zoom && zoomRef.current > 1) {
        const target = Math.max(caps.zoom.min, Math.min(caps.zoom.max, zoomRef.current));
        videoTrack.applyConstraints({ advanced: [{ zoom: target }] }).catch(() => {});
      }
    } catch (err) {
      isStartingCameraRef.current = false;
      if (err.name === "NotAllowedError") {
        writeCameraGrantedPref(false);
        setCameraState("denied");
        setStatusMsg({
          text: "PERMISSION_DENIED",
          type: "error",
        });
      } else if (err.name === "NotFoundError") {
        setCameraState("error");
        setStatusMsg({ text: "No camera was found on this device.", type: "error" });
      } else if (err.name === "NotReadableError") {
        setCameraState("error");
        setStatusMsg({ text: "Camera is in use by another app. Close it and try again.", type: "error" });
      } else {
        setCameraState("error");
        setStatusMsg({ text: `Camera error: ${err.message}`, type: "error" });
      }
    }
  }, [tick]);

  // Ask "Enable Camera" ONLY on the first scan (or if site data/permissions were cleared).
  // Once granted, entering the scanner launches the live camera directly with zero extra tap or flash.
  useEffect(() => {
    if (activeView !== "scanner") {
      isInScannerViewRef.current = false;
      stopScanning();
      return;
    }

    isInScannerViewRef.current = true;
    let cancelled = false;
    let permStatus = null;
    let deferTimer = null;

    // Defer hardware camera boot until AFTER the 560ms view glide finishes so Android Chrome stays 120fps smooth
    const startAfterTransition = () => {
      if (cancelled) return;
      setCameraState("starting");
      if (deferTimer) clearTimeout(deferTimer);
      deferTimer = setTimeout(() => {
        if (!cancelled && isInScannerViewRef.current) {
          startScanning();
        }
      }, 480);
    };

    const initCameraPermissionFlow = async () => {
      const grantedBefore = readCameraGrantedPref();

      if (navigator.permissions?.query) {
        try {
          permStatus = await navigator.permissions.query({ name: "camera" });
          if (cancelled) return;

          if (permStatus.state === "granted") {
            writeCameraGrantedPref(true);
            startAfterTransition();
          } else if (permStatus.state === "denied") {
            writeCameraGrantedPref(false);
            setCameraState("denied");
          } else if (grantedBefore) {
            // Browser reports "prompt" transiently even after grant — attempt direct start once
            startAfterTransition();
          } else {
            setCameraState("needs_permission");
          }

          permStatus.onchange = () => {
            if (cancelled) return;
            if (permStatus.state === "granted") {
              writeCameraGrantedPref(true);
            } else if (permStatus.state === "denied") {
              writeCameraGrantedPref(false);
              setCameraState("denied");
              stopScanning();
            } else {
              writeCameraGrantedPref(false);
              setCameraState("needs_permission");
            }
          };
          return;
        } catch {
          // Permissions API unavailable or doesn't support "camera" (e.g. older iOS Safari)
        }
      }

      if (grantedBefore) {
        startAfterTransition();
      } else {
        setCameraState("needs_permission");
      }
    };

    initCameraPermissionFlow();

    return () => {
      cancelled = true;
      isInScannerViewRef.current = false;
      if (deferTimer) clearTimeout(deferTimer);
      if (permStatus) permStatus.onchange = null;
      stopScanning();
    };
  }, [activeView, startScanning, stopScanning]);

  const handleTouchStart = (e) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartDistRef.current = Math.hypot(dx, dy);
      pinchStartZoomRef.current = zoomRef.current;
    }
  };

  const handleTouchMove = (e) => {
    if (e.touches.length === 2 && pinchStartDistRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const scale = dist / pinchStartDistRef.current;
      applyZoom(pinchStartZoomRef.current * scale);
    }
  };

  const handleTouchEnd = () => {
    pinchStartDistRef.current = null;
  };

  const resumeScanningAfterRetry = (delayMs = 450) => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      isMarkingRef.current = false;
      setScanPhase("idle");
    }, delayMs);
  };

  const handleQRMark = async (rawPayload) => {
    if (isMarkingRef.current) return;
    const tokenUuid = extractTokenUuid(rawPayload);
    if (!tokenUuid) {
      isMarkingRef.current = true;
      setScanPhase("retrying");
      setStatusMsg({ text: "Not a valid Quorum QR code — keep aiming at the screen.", type: "info" });
      resumeScanningAfterRetry(900);
      return;
    }

    isMarkingRef.current = true;
    setScanPhase("processing");
    setStatusMsg({ text: "Processing attendance scan…", type: "info" });

    if (navigator.onLine) {
      const postMark = () =>
        API.post("/attendance/mark/", {
          token_uuid: tokenUuid,
          source: "in_app",
        });

      try {
        let res;
        try {
          res = await postMark();
        } catch (firstErr) {
          const isCanceledFirst =
            firstErr.code === "ERR_CANCELED" ||
            firstErr.name === "CanceledError" ||
            firstErr.name === "AbortError";
          if (!isCanceledFirst && (!firstErr.response || firstErr.code === "ECONNABORTED")) {
            // One quick retry before falling back to the offline queue so transient blips don't queue unnecessarily
            await new Promise((r) => setTimeout(r, 600));
            res = await postMark();
          } else {
            throw firstErr;
          }
        }

        const nowText = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        setStatusMsg({ text: "", type: "" });
        stopScanning();
        fetchAttendanceSummary();
        setScanConfirmModal({
          courseId: res.data?.course_id || null,
          courseName: res.data?.course_name || "",
          sessionTopic: res.data?.session_topic || "",
          alreadyRecorded: Boolean(res.data?.already_recorded),
          timestamp: nowText,
        });
      } catch (err) {
        const isCanceled =
          err.code === "ERR_CANCELED" ||
          err.name === "CanceledError" ||
          err.name === "AbortError";
        if (isCanceled) {
          resumeScanningAfterRetry(300);
          return;
        }

        const data = err.response?.data;

        // Lie-Fi Offline Rescue: only after retry also fails to reach the server
        if (!err.response || err.code === "ECONNABORTED") {
          try {
            await saveScanOffline(tokenUuid);
            setStatusMsg({
              text: "Couldn't reach server — scan saved offline and will sync when reconnected.",
              type: "info",
            });
            const count = await getPendingScansCount();
            setOfflineCount(count);
          } catch {
            setStatusMsg({ text: "Couldn't reach server and local save failed. Please try again.", type: "error" });
          }
          stopScanning();
          return;
        }

        // Smart Auto-Retry: keep camera warm when QR rotates mid-scan
        if (data?.code === "TOKEN_EXPIRED" || data?.error === "QR code expired — please scan the latest code.") {
          setScanPhase("retrying");
          setStatusMsg({ text: "Code rotated — locking onto new code…", type: "info" });
          resumeScanningAfterRetry(400);
          return;
        }

        stopScanning();
        setStatusMsg({ text: data?.error || "Error marking attendance", type: "error" });
      }
    } else {
      try {
        await saveScanOffline(tokenUuid);
        setStatusMsg({ text: "Offline: Scan saved. Will sync when connected.", type: "info" });
        const count = await getPendingScansCount();
        setOfflineCount(count);
      } catch {
        setStatusMsg({ text: "Failed to save scan locally.", type: "error" });
      }
      stopScanning();
    }
  };
  handleQRMarkRef.current = handleQRMark;

  const cancelScanToHome = useCallback(() => {
    isInScannerViewRef.current = false;
    stopScanning();
    setStatusMsg({ text: "", type: "" });
    // Always navigate explicitly to homepage — never call history.back() which can close fresh tabs
    navigateToView("grid", { replace: true });
  }, [stopScanning, navigateToView]);

  const statusConfig = {
    success: { cls: "alert-success", Icon: CheckCircle },
    error:   { cls: "alert-danger",  Icon: AlertCircle },
    info:    { cls: "alert-info",    Icon: Info },
  };
  const sc = statusConfig[statusMsg.type] || {};

  let totalAttended = 0;
  let totalSessions = 0;
  courses.forEach(c => {
    totalAttended += c.attended_count || 0;
    totalSessions += c.total_sessions || 0;
  });
  const overallPct = totalSessions > 0
    ? Math.round((totalAttended / totalSessions) * 1000) / 10
    : 0;
  const atRiskCount = courses.filter(c => c.is_at_risk).length;
  
  const filteredCourses = courses.filter(c => attendanceFilter === "risk" ? c.is_at_risk : true);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>

      {/* ── Unmistakable QR Scan Confirmation Popup Modal ── */}
      {typeof document !== "undefined" &&
        createPortal(
          <AnimatedPresence
            show={Boolean(scanConfirmModal)}
            duration={190}
            enterClass="ui-backdrop-in"
            exitClass="ui-backdrop-out"
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 1300,
              background: "rgba(6, 11, 24, 0.72)",
              backdropFilter: "blur(8px)",
              WebkitBackdropFilter: "blur(8px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "max(16px, env(safe-area-inset-top)) 16px max(16px, env(safe-area-inset-bottom))",
              boxSizing: "border-box",
            }}
          >
            {scanConfirmModal && (
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="scan-confirm-title"
                className="glass-a ui-modal-in"
                style={{
                  width: "100%",
                  maxWidth: 380,
                  margin: "0 auto",
                  padding: "26px 20px 20px",
                  borderRadius: 22,
                  textAlign: "center",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 16,
                  boxSizing: "border-box",
                  border: "1px solid var(--tier-safe-border)",
                  boxShadow: "0 24px 64px rgba(0, 0, 0, 0.46)",
                }}
              >
                <div
                  style={{
                    width: 60,
                    height: 60,
                    borderRadius: "50%",
                    background: "var(--emerald-dim)",
                    border: "1px solid var(--tier-safe-border)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <CheckCircle2 size={30} color="var(--emerald)" />
                </div>

                <div style={{ width: "100%", display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
                  <h2
                    id="scan-confirm-title"
                    style={{
                      margin: 0,
                      fontSize: 20,
                      fontWeight: 800,
                      lineHeight: 1.2,
                      letterSpacing: "-0.02em",
                      color: "var(--text-primary)",
                      textWrap: "balance",
                    }}
                  >
                    {scanConfirmModal.alreadyRecorded
                      ? "Already Marked Present"
                      : "Attendance Marked"}
                  </h2>

                  {scanConfirmModal.courseName && (
                    <div
                      style={{
                        width: "100%",
                        padding: "9px 12px",
                        borderRadius: 12,
                        background: "var(--emerald-dim)",
                        border: "1px solid var(--tier-safe-border)",
                        boxSizing: "border-box",
                      }}
                    >
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: 700,
                          lineHeight: 1.32,
                          color: "var(--emerald)",
                          textWrap: "balance",
                        }}
                      >
                        {scanConfirmModal.courseName}
                      </div>
                      {scanConfirmModal.sessionTopic && (
                        <div
                          style={{
                            fontSize: 12,
                            color: "var(--text-secondary)",
                            marginTop: 2,
                            textWrap: "balance",
                          }}
                        >
                          {scanConfirmModal.sessionTopic}
                        </div>
                      )}
                    </div>
                  )}

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                      flexWrap: "wrap",
                      fontSize: 12.5,
                      color: "var(--text-muted)",
                      marginTop: 2,
                    }}
                  >
                    <span>
                      {scanConfirmModal.alreadyRecorded
                        ? "Already recorded for this session"
                        : "Verified & saved"}
                    </span>
                    {scanConfirmModal.timestamp && (
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        · <Clock size={12} /> {scanConfirmModal.timestamp}
                      </span>
                    )}
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 10, width: "100%" }}>
                  {scanConfirmModal.courseId && (
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => {
                        const { courseId, courseName } = scanConfirmModal;
                        setScanConfirmModal(null);
                        openCourseById(courseId, courseName);
                      }}
                      style={{
                        width: "100%",
                        minHeight: 46,
                        padding: "11px 16px",
                        borderRadius: 12,
                        fontSize: 14,
                        fontWeight: 600,
                        justifyContent: "center",
                        boxSizing: "border-box",
                      }}
                    >
                      <BookOpen size={16} /> Confirm — Open Course
                    </button>
                  )}

                  <button
                    type="button"
                    className={scanConfirmModal.courseId ? "btn-secondary" : "btn-primary"}
                    onClick={() => {
                      setScanConfirmModal(null);
                      navigateToView("grid", { replace: true });
                    }}
                    style={{
                      width: "100%",
                      minHeight: 44,
                      padding: "11px 16px",
                      borderRadius: 12,
                      fontSize: 14,
                      fontWeight: 600,
                      justifyContent: "center",
                      boxSizing: "border-box",
                    }}
                  >
                    <Home size={16} /> Main Dashboard
                  </button>

                  {onLogout && (
                    <button
                      type="button"
                      onClick={() => {
                        setScanConfirmModal(null);
                        onLogout();
                      }}
                      style={{
                        width: "100%",
                        minHeight: 42,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 7,
                        padding: "10px 16px",
                        borderRadius: 12,
                        background: "transparent",
                        border: "1px solid var(--glass-border)",
                        color: "var(--text-muted)",
                        fontSize: 13.5,
                        fontWeight: 600,
                        cursor: "pointer",
                        fontFamily: "inherit",
                        boxSizing: "border-box",
                      }}
                    >
                      <LogOut size={15} /> Logout
                    </button>
                  )}
                </div>
              </div>
            )}
          </AnimatedPresence>,
          document.body
        )}

      {/* ── One-Time Congratulatory Promotion / Graduation Popout Modal ── */}
      {typeof document !== "undefined" &&
        createPortal(
          <AnimatedPresence
            show={Boolean(activeNotice && !scanConfirmModal)}
            duration={190}
            enterClass="ui-backdrop-in"
            exitClass="ui-backdrop-out"
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 1290,
              background: "rgba(6, 11, 24, 0.72)",
              backdropFilter: "blur(8px)",
              WebkitBackdropFilter: "blur(8px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "max(16px, env(safe-area-inset-top)) 16px max(16px, env(safe-area-inset-bottom))",
              boxSizing: "border-box",
            }}
          >
            {activeNotice && (
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="promotion-notice-title"
                className="glass-a ui-modal-in"
                style={{
                  position: "relative",
                  width: "100%",
                  maxWidth: 380,
                  margin: "0 auto",
                  padding: "30px 22px 22px",
                  borderRadius: 22,
                  textAlign: "center",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 14,
                  boxSizing: "border-box",
                  border: "1px solid var(--tier-safe-border)",
                  boxShadow: "0 24px 64px rgba(0, 0, 0, 0.46)",
                }}
              >
                <button
                  type="button"
                  aria-label="Dismiss congratulations"
                  disabled={dismissingNotice}
                  onClick={handleDismissPromotionNotice}
                  style={{
                    position: "absolute",
                    top: 12,
                    right: 12,
                    width: 32,
                    height: 32,
                    borderRadius: 99,
                    border: "1px solid var(--glass-border)",
                    background: "rgba(255, 255, 255, 0.05)",
                    color: "var(--text-muted)",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <X size={15} />
                </button>

                <div
                  style={{
                    width: 64,
                    height: 64,
                    borderRadius: "50%",
                    background: "var(--emerald-dim)",
                    border: "1px solid var(--tier-safe-border)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "var(--emerald)",
                    flexShrink: 0,
                  }}
                >
                  <GraduationCap size={32} />
                </div>

                <div style={{ width: "100%" }}>
                  <h2
                    id="promotion-notice-title"
                    style={{
                      margin: 0,
                      fontSize: 21,
                      fontWeight: 800,
                      lineHeight: 1.24,
                      letterSpacing: "-0.02em",
                      color: "var(--text-primary)",
                      textWrap: "balance",
                    }}
                  >
                    {activeNotice.title}
                  </h2>
                  <p
                    style={{
                      margin: "10px 0 0",
                      fontSize: 14,
                      color: "var(--text-secondary)",
                      lineHeight: 1.5,
                      textWrap: "balance",
                    }}
                  >
                    {activeNotice.message}
                  </p>
                </div>

                <button
                  type="button"
                  className="btn-primary"
                  disabled={dismissingNotice}
                  onClick={handleDismissPromotionNotice}
                  style={{
                    width: "100%",
                    minHeight: 46,
                    padding: "11px 16px",
                    borderRadius: 12,
                    fontSize: 14.5,
                    fontWeight: 700,
                    justifyContent: "center",
                    marginTop: 4,
                    boxSizing: "border-box",
                  }}
                >
                  {dismissingNotice ? "Saving…" : "Got it"}
                </button>
              </div>
            )}
          </AnimatedPresence>,
          document.body
        )}

      {/* ── Interactive Welcome Hero ── */}
      <div className="glass-a panel-pad" style={{ position: "relative", overflow: "hidden" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 14 }}>
          <div>
            <h1 style={{ fontSize: 24, marginBottom: 4 }}>Hello, {displayName} 👋</h1>
            <p style={{ color: "var(--text-secondary)", margin: 0, fontSize: 13 }}>Here's your quick attendance overview.</p>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span className={`badge ${isOnline ? "badge-good" : "badge-defaulter"}`} style={{ display: "flex", alignItems: "center", gap: 5 }}>
              {isOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
              {isOnline ? "Online" : "Offline"}
            </span>
            {offlineCount > 0 && <span className="badge badge-warning">{offlineCount} queued</span>}
          </div>
        </div>

        {/* Clickable Quick Filters */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12, marginTop: 18 }}>
          
          {/* Overall Action Card */}
          <div className="glass-c" 
               onClick={() => navigateToView("attendance", { filter: "all" })}
               style={{ padding: "12px 16px", display: "flex", alignItems: "center", gap: 12, cursor: "pointer", transition: "border-color 160ms ease, background 160ms ease" }}>
            <ProgressRing pct={totalSessions === 0 ? 0 : overallPct} size={46} color={totalSessions === 0 ? "var(--text-muted)" : overallPct >= 75 ? "var(--emerald)" : "var(--tier-critical)"} />
            <div>
              <p className="text-meta" style={{ margin: 0, fontSize: 11, fontWeight: 600 }}>Overall Standing</p>
              <div style={{ fontSize: 20, fontWeight: 700, fontVariantNumeric: "tabular-nums", color: totalSessions === 0 ? "var(--text-primary)" : overallPct >= 75 ? "var(--emerald)" : "var(--tier-critical)" }}>{totalSessions === 0 ? "—" : `${overallPct}%`}</div>
            </div>
          </div>
          
          {/* At Risk Action Card */}
          <div className="glass-c" 
               onClick={() => { if(atRiskCount > 0) navigateToView("attendance", { filter: "risk" }); }}
               style={{ padding: "12px 16px", display: "flex", alignItems: "center", gap: 12, cursor: atRiskCount > 0 ? "pointer" : "default", opacity: atRiskCount === 0 ? 0.78 : 1 }}>
            <div style={{ width: 46, height: 46, borderRadius: "50%", background: atRiskCount > 0 ? "var(--tier-critical-bg)" : "var(--emerald-dim)", border: `1px solid ${atRiskCount > 0 ? "var(--tier-critical-border)" : "rgba(79, 142, 247, 0.28)"}`, display: "flex", alignItems: "center", justifyContent: "center" }}>
              {atRiskCount > 0 ? <TrendingDown size={22} color="var(--tier-critical)" /> : <CheckCircle2 size={22} color="var(--emerald)" />}
            </div>
            <div>
              <p className="text-meta" style={{ margin: 0, fontSize: 11, fontWeight: 600 }}>Courses at Risk</p>
              <div style={{ fontSize: 20, fontWeight: 700, fontVariantNumeric: "tabular-nums", color: atRiskCount > 0 ? "var(--tier-critical)" : "var(--emerald)" }}>{atRiskCount} {atRiskCount === 0 && <span style={{fontSize: 11, fontWeight: "normal"}}>Safe</span>}</div>
            </div>
          </div>

        </div>
      </div>

      {/* ── Unified View Transitions (Back button + Scan shortcut animate together with zero layout jump) ── */}
      <FadeSwitch activeKey={activeView}>
        {activeView !== "grid" && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
              marginBottom: 14,
            }}
          >
            <button
              type="button"
              onClick={handleBackNavigation}
              className="btn-secondary"
              style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 14px", fontSize: 13, borderRadius: 8 }}
            >
              <ArrowLeft size={14} /> {activeView === "detail" ? "Back to Courses" : "Back to Dashboard"}
            </button>

            {activeView !== "scanner" && (
              <button
                type="button"
                onClick={() => navigateToView("scanner")}
                className="btn-primary"
                style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 14px", fontSize: 13, borderRadius: 8 }}
              >
                <ScanLine size={14} /> Scan QR
              </button>
            )}
          </div>
        )}

        {/* ── Premium Action Grid ── */}
        {activeView === "grid" && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16 }}>
            <DashboardActionCard
            icon={ScanLine} color="var(--emerald)" title="Scan QR Code"
            description="Tap here to instantly open your camera and mark your attendance."
            buttonText="Open Scanner"
            onClick={() => navigateToView("scanner")}
          />
          <DashboardActionCard
            icon={BookOpen} color="var(--purple)" title="Course Details"
            description="View your attendance history for all enrolled subjects."
            buttonText="View Details"
            onClick={() => navigateToView("attendance", { filter: "all" })}
          />
          <DashboardActionCard
            icon={Shield} color="var(--cyan)" title="Attendance Safety"
            description="See how many classes you can safely miss or need to attend."
            buttonText="Check Safety"
            onClick={() => navigateToView("calculator")}
          />
        </div>
      )}

      {/* ── QR Scanner Panel ── */}
      {activeView === "scanner" && (
        <div className="panel-pad glass-b" style={{ borderRadius: 16, maxWidth: 560, margin: "0 auto", width: "100%" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20 }}>
            <div style={{ width: 44, height: 44, borderRadius: 12, background: "rgba(79,142,247,0.15)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <ScanLine size={22} color="var(--emerald)" />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>QR Attendance Scanner</h2>
              <p style={{ margin: 0, fontSize: 13, color: "var(--text-muted)" }}>Point your camera at the instructor's QR code</p>
            </div>
          </div>

          {statusMsg.text && (
            <div className={`alert ${sc.cls}`} style={{ marginBottom: 20 }}>
              {sc.Icon && <sc.Icon size={16} style={{ flexShrink: 0, marginTop: 1 }} />}
              {statusMsg.text === "PERMISSION_DENIED" ? (
                <span>
                  Camera permission denied. If you already granted permission in Settings,{" "}
                  <button
                    onClick={() => window.location.reload()}
                    style={{
                      background: "none", border: "none", color: "inherit", cursor: "pointer",
                      textDecoration: "underline", padding: 0, font: "inherit", fontWeight: 700,
                    }}
                  >
                    tap here to reload the page
                  </button>{" "}
                  and try again.
                </span>
              ) : (
                <span>{statusMsg.text}</span>
              )}
            </div>
          )}

          <div
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            style={{
              position: "relative",
              width: "100%",
              aspectRatio: "4/3",
              background: "rgba(7,17,31,0.8)",
              borderRadius: 16,
              border: "1px solid rgba(255,255,255,0.12)",
              overflow: "hidden",
              marginBottom: 14,
              touchAction: "none",
            }}
          >
            <video
              ref={videoRef}
              muted
              playsInline
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                opacity: scanning ? 1 : 0,
                transform: !hasHardwareZoom && zoom > 1 ? `scale(${zoom})` : "none",
                transformOrigin: "center center",
                transition: "opacity 260ms ease, transform 180ms ease-out",
              }}
            />
            <canvas ref={canvasRef} style={{ display: "none" }} />
            {scanning && (
              <>
                {/* Crisp static hairline viewfinder frame (zero box-shadow repaint overhead on live video) */}
                <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>
                  <div
                    style={{
                      width: 184,
                      height: 184,
                      border: `1.5px solid ${scanPhase === "retrying" ? "var(--warning)" : "rgba(79, 142, 247, 0.85)"}`,
                      borderRadius: 14,
                      transition: "border-color 180ms ease",
                    }}
                  />
                </div>

                {/* Inline Retrying / Processing Pill (no backdrop-filter blur over live video) */}
                {scanPhase !== "idle" && (
                  <div
                    className="ui-fade-in"
                    style={{
                      position: "absolute",
                      top: 12,
                      left: "50%",
                      transform: "translateX(-50%)",
                      padding: "5px 12px",
                      borderRadius: 99,
                      background: "rgba(6, 11, 24, 0.88)",
                      border: `1px solid ${scanPhase === "retrying" ? "rgba(245,158,11,0.5)" : "rgba(79,142,247,0.5)"}`,
                      color: scanPhase === "retrying" ? "#FCD34D" : "#93C5FD",
                      fontSize: 12,
                      fontWeight: 600,
                      whiteSpace: "nowrap",
                      pointerEvents: "none",
                    }}
                  >
                    {scanPhase === "retrying" ? "Code rotated — retrying…" : "Verifying…"}
                  </div>
                )}

                {/* Back-Row Quick Zoom Pills (1x / 2x / 3x — no hint text, no blur overhead) */}
                <div
                  style={{
                    position: "absolute",
                    bottom: 12,
                    left: "50%",
                    transform: "translateX(-50%)",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    padding: 4,
                    borderRadius: 99,
                    background: "rgba(6, 11, 24, 0.82)",
                    border: "1px solid rgba(148, 187, 255, 0.22)",
                  }}
                >
                  {ZOOM_LEVELS.map((lvl) => {
                    const active = Math.abs(zoom - lvl) < 0.25;
                    return (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => applyZoom(lvl)}
                        aria-label={`Zoom ${lvl}x`}
                        aria-pressed={active}
                        style={{
                          border: "none",
                          cursor: "pointer",
                          borderRadius: 99,
                          padding: "5px 12px",
                          fontSize: 12,
                          fontWeight: 700,
                          fontFamily: "inherit",
                          background: active ? "var(--emerald)" : "transparent",
                          color: active ? "#07111F" : "rgba(255,255,255,0.88)",
                          transition: "background 140ms ease, color 140ms ease",
                        }}
                      >
                        {lvl}x
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            {!scanning && (
              <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14, background: "rgba(6,11,24,0.92)" }}>
                {cameraState === "starting" ? (
                  <>
                    <Camera size={26} color="var(--text-muted)" />
                    <span style={{ fontSize: 13, color: "var(--text-muted)", fontWeight: 500 }}>
                      Opening camera…
                    </span>
                  </>
                ) : (
                  <>
                    <div style={{ width: 56, height: 56, background: "var(--emerald-dim)", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", border: "1px solid rgba(79,142,247,0.3)" }}>
                      <Camera size={24} color="var(--emerald)" />
                    </div>
                    <button type="button" onClick={startScanning} className="btn-primary" style={{ gap: 8 }}>
                      <ScanLine size={16} /> {cameraState === "needs_permission" ? "Enable Camera" : "Retry Camera"}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {scanning && (
              <button type="button" onClick={cancelScanToHome} className="btn-secondary" style={{ width: "100%", justifyContent: "center" }}>
                Cancel Scan
              </button>
            )}
            {offlineCount > 0 && isOnline && (
              <button onClick={triggerSync} className="btn-primary" style={{ width: "100%", justifyContent: "center" }}>
                <RefreshCw size={15} /> Sync {offlineCount} Offline Scan{offlineCount > 1 ? "s" : ""}
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── Courses — Sleek Bento Card Grid (Concept 1) ── */}
      {activeView === "attendance" && !selectedCourse && (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Clean Header Row + Hairline Segmented Control */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
            <h2 style={{ margin: 0, fontSize: 22, fontWeight: 700, letterSpacing: "-0.02em", color: "var(--text-primary)" }}>
              Courses
            </h2>

            <div
              role="tablist"
              aria-label="Filter courses"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 2,
                padding: 3,
                borderRadius: 10,
                background: "var(--glass-b)",
                border: "1px solid var(--glass-border)",
              }}
            >
              {[
                { id: "all", label: `All (${courses.length})` },
                { id: "risk", label: `At Risk (${atRiskCount})` },
              ].map((tab) => {
                const isActive = attendanceFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setAttendanceFilter(tab.id)}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "6px 12px",
                      fontSize: 12.5,
                      fontWeight: isActive ? 600 : 500,
                      borderRadius: 7,
                      border: "none",
                      cursor: "pointer",
                      background: isActive ? "rgba(79, 142, 247, 0.16)" : "transparent",
                      color: isActive ? "var(--text-primary)" : "var(--text-muted)",
                      transition: "background 180ms ease, color 180ms ease",
                      fontFamily: "inherit",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {isActive && (
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: "50%",
                          background: tab.id === "risk" ? "var(--tier-critical)" : "var(--emerald)",
                          flexShrink: 0,
                        }}
                      />
                    )}
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {coursesLoading ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))", gap: 14 }}>
              {[1, 2, 3].map((i) => (
                <div key={i} className="skeleton-block" style={{ height: 126, borderRadius: 16 }} />
              ))}
            </div>
          ) : filteredCourses.length === 0 ? (
            <div
              className="glass-b"
              style={{
                textAlign: "center",
                padding: "40px 20px",
                borderRadius: 16,
                color: "var(--text-muted)",
                fontSize: 13.5,
              }}
            >
              No courses match this filter.
            </div>
          ) : (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
                gap: 14,
              }}
            >
              {filteredCourses.map((course) => {
                const total = course.total_sessions || 0;
                const attended = course.attended_count || 0;
                const isCleared = Boolean(course.is_cleared);
                const pct = total > 0 ? Number(course.attendance_percentage) : 0;
                const rawPct =
                  typeof course.raw_attendance_percentage === "number"
                    ? course.raw_attendance_percentage
                    : pct;
                const displayPct = total > 0 ? `${pct % 1 === 0 ? pct : pct.toFixed(1)}%` : "—";
                const accentColor =
                  total === 0
                    ? "var(--text-muted)"
                    : isCleared || pct >= 75
                    ? "var(--emerald)"
                    : "var(--tier-critical)";
                const safety = calculateSafetyMetrics(attended, total, 75);
                const sessionWord = total === 1 ? "session" : "sessions";
                const statusCopy =
                  total === 0
                    ? "No sessions yet"
                    : isCleared
                    ? `Cleared to 75% · Actual: ${rawPct.toFixed(1)}% (${attended} / ${total} ${sessionWord})`
                    : safety.status === "safe"
                    ? `${attended} / ${total} ${sessionWord} · Can miss ${safety.safeToMiss}`
                    : safety.status === "edge"
                    ? `${attended} / ${total} ${sessionWord} · On track`
                    : `Attend next ${safety.neededToRecover} ${safety.neededToRecover === 1 ? "class" : "classes"} · ${attended} / ${total} ${sessionWord}`;
                const highlightMeta = total > 0 && !isCleared && (safety.status === "warning" || safety.status === "critical");

                return (
                  <button
                    key={course.course_id}
                    type="button"
                    className="glass-a"
                    onClick={() => {
                      navigateToView("detail", { course });
                      fetchCourseDetail(course.course_id);
                    }}
                    style={{
                      width: "100%",
                      textAlign: "left",
                      fontFamily: "inherit",
                      padding: "20px 22px",
                      borderRadius: 16,
                      border: "1px solid var(--glass-border)",
                      cursor: "pointer",
                      display: "flex",
                      flexDirection: "column",
                      gap: 14,
                      color: "var(--text-primary)",
                      transition: "border-color 180ms ease, background 180ms ease",
                    }}
                  >
                    {/* Top Row: Bold Course Title + Large Tabular % */}
                    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 14 }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          style={{
                            fontSize: 16,
                            fontWeight: 600,
                            lineHeight: 1.32,
                            letterSpacing: "-0.015em",
                            color: "var(--text-primary)",
                          }}
                        >
                          {course.course_name}
                        </div>
                      </div>
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "flex-end",
                          gap: 4,
                          flexShrink: 0,
                        }}
                      >
                        <div
                          style={{
                            fontSize: 26,
                            fontWeight: 700,
                            lineHeight: 1.05,
                            letterSpacing: "-0.03em",
                            color: accentColor,
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {displayPct}
                        </div>
                        {isCleared && (
                          <span
                            className="badge badge-good"
                            style={{ fontSize: 10.5, padding: "2px 8px" }}
                          >
                            Cleared
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Slim 4px Hairline Progress Bar */}
                    <div
                      style={{
                        width: "100%",
                        height: 4,
                        borderRadius: 99,
                        background: "rgba(148, 187, 255, 0.14)",
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          width: "100%",
                          height: "100%",
                          borderRadius: 99,
                          background: accentColor,
                          transform: `scaleX(${Math.max(0, Math.min(1, total > 0 ? pct / 100 : 0))})`,
                          transformOrigin: "left center",
                        }}
                      />
                    </div>

                    {/* Quiet Bottom Meta Row */}
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        fontSize: 12.5,
                        color: highlightMeta ? accentColor : "var(--text-muted)",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      <span>{statusCopy}</span>
                      <ChevronRight size={15} color="var(--text-muted)" style={{ flexShrink: 0 }} />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── Individual Course Detail — Redesigned Bento View ── */}
      {activeView === "detail" && selectedCourse && (() => {
        const total = selectedCourse.total_sessions || 0;
        const attended = selectedCourse.attended_count || 0;
        const missed = Math.max(0, total - attended);
        const isCleared = Boolean(courseDetail?.is_cleared ?? selectedCourse.is_cleared);
        const pct = total > 0 ? Number(courseDetail?.attendance_percentage ?? selectedCourse.attendance_percentage) : 0;
        const rawPct =
          typeof (courseDetail?.raw_attendance_percentage ?? selectedCourse.raw_attendance_percentage) === "number"
            ? (courseDetail?.raw_attendance_percentage ?? selectedCourse.raw_attendance_percentage)
            : pct;
        const clearanceInfo = courseDetail?.clearance ?? selectedCourse.clearance;
        const displayPct = total > 0 ? `${pct % 1 === 0 ? pct : pct.toFixed(1)}%` : "—";
        const accentColor =
          total === 0
            ? "var(--text-muted)"
            : isCleared || pct >= 75
            ? "var(--emerald)"
            : "var(--tier-critical)";
        const safety = calculateSafetyMetrics(attended, total, 75);
        const standingText =
          total === 0
            ? "No sessions recorded yet"
            : isCleared
            ? `Cleared to 75% · Actual: ${rawPct.toFixed(1)}%${clearanceInfo?.reason ? ` (${clearanceInfo.reason})` : ""}`
            : safety.status === "safe"
            ? `Can miss ${safety.safeToMiss} ${safety.safeToMiss === 1 ? "class" : "classes"}`
            : safety.status === "edge"
            ? "On the 75% threshold"
            : `Attend next ${safety.neededToRecover} ${safety.neededToRecover === 1 ? "class" : "classes"}`;

        return (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* Bento Hero Summary Card */}
            <div className="glass-a" style={{ borderRadius: 18, padding: "22px 24px", display: "flex", flexDirection: "column", gap: 18 }}>
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
                <div style={{ minWidth: 0, flex: "1 1 200px" }}>
                  {selectedCourse.institution_name && (
                    <div style={{ fontSize: 11.5, fontWeight: 500, color: "var(--text-muted)", marginBottom: 6 }}>
                      {selectedCourse.institution_name}
                    </div>
                  )}
                  <h2 style={{ margin: 0, fontSize: 21, fontWeight: 700, lineHeight: 1.25, letterSpacing: "-0.025em", color: "var(--text-primary)" }}>
                    {selectedCourse.course_name}
                  </h2>
                </div>
                <div style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 8, justifyContent: "flex-end" }}>
                    {isCleared && (
                      <span className="badge badge-good" style={{ fontSize: 11, padding: "2px 9px" }}>
                        Cleared
                      </span>
                    )}
                    <div style={{ fontSize: 34, fontWeight: 700, lineHeight: 1, letterSpacing: "-0.035em", color: accentColor }}>
                      {displayPct}
                    </div>
                  </div>
                  <div style={{ fontSize: 12, fontWeight: 500, color: total > 0 && !isCleared && pct < 75 ? accentColor : "var(--text-muted)", marginTop: 6 }}>
                    {standingText}
                  </div>
                </div>
              </div>

              {/* Slim 4px Progress Bar */}
              <div style={{ width: "100%", height: 4, borderRadius: 99, background: "rgba(148, 187, 255, 0.14)", overflow: "hidden" }}>
                <div
                  style={{
                    width: "100%",
                    height: "100%",
                    borderRadius: 99,
                    background: accentColor,
                    transform: `scaleX(${Math.max(0, Math.min(1, total > 0 ? pct / 100 : 0))})`,
                    transformOrigin: "left center",
                  }}
                />
              </div>

              {/* 3-Column Hairline Metrics Strip */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(3, 1fr)",
                  paddingTop: 14,
                  borderTop: "1px solid var(--glass-inner)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <div style={{ paddingRight: 12 }}>
                  <div style={{ fontSize: 11.5, color: "var(--text-muted)", fontWeight: 500 }}>Attended</div>
                  <div style={{ fontSize: 20, fontWeight: 700, color: "var(--emerald)", marginTop: 2 }}>{attended}</div>
                </div>
                <div style={{ paddingInline: 12, borderLeft: "1px solid var(--glass-inner)" }}>
                  <div style={{ fontSize: 11.5, color: "var(--text-muted)", fontWeight: 500 }}>Missed</div>
                  <div style={{ fontSize: 20, fontWeight: 700, color: missed > 0 ? "var(--tier-critical)" : "var(--text-primary)", marginTop: 2 }}>{missed}</div>
                </div>
                <div style={{ paddingLeft: 12, borderLeft: "1px solid var(--glass-inner)" }}>
                  <div style={{ fontSize: 11.5, color: "var(--text-muted)", fontWeight: 500 }}>Total</div>
                  <div style={{ fontSize: 20, fontWeight: 700, color: "var(--text-primary)", marginTop: 2 }}>{total}</div>
                </div>
              </div>
            </div>

            {/* Session Overview Matrix */}
            {!detailLoading && courseDetail?.session_log?.length > 0 && (
              <AttendanceHeatmap sessionLog={courseDetail.session_log} />
            )}

            {/* Hairline Session Log Card */}
            <div className="glass-b" style={{ borderRadius: 16, padding: "18px 20px" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                <h3 style={{ fontSize: 13.5, fontWeight: 600, margin: 0, color: "var(--text-primary)" }}>
                  Session Log
                </h3>
                <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>PKT</span>
              </div>

              {detailLoading ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="skeleton-block" style={{ height: 54, borderRadius: 10 }} />
                  ))}
                </div>
              ) : courseDetail?.session_log?.length ? (
                <div style={{ display: "flex", flexDirection: "column" }}>
                  {courseDetail.session_log.map((s, idx) => {
                    const dt = formatSessionDateTime(s);
                    return (
                      <div
                        key={s.session_id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 12,
                          padding: "13px 2px",
                          borderTop: idx > 0 ? "1px solid var(--glass-inner)" : "none",
                        }}
                      >
                        <span
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: "50%",
                            background: s.present ? "var(--emerald)" : "var(--tier-critical)",
                            flexShrink: 0,
                          }}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 13.5, color: "var(--text-primary)" }}>
                            Session {s.session_number ?? s.session_id}
                            {s.topic ? (
                              <span style={{ fontWeight: 400, color: "var(--text-secondary)" }}> — {s.topic}</span>
                            ) : null}
                          </div>
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 10,
                              fontSize: 12,
                              color: "var(--text-muted)",
                              marginTop: 2,
                              fontVariantNumeric: "tabular-nums",
                              flexWrap: "wrap",
                            }}
                          >
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                              <Calendar size={11} /> {dt.date}
                            </span>
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                              <Clock size={11} /> {dt.time}
                            </span>
                          </div>
                        </div>
                        <span
                          style={{
                            fontSize: 12.5,
                            fontWeight: 600,
                            color: s.present ? "var(--emerald)" : "var(--tier-critical)",
                            flexShrink: 0,
                          }}
                        >
                          {s.present ? "Present" : "Absent"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div style={{ textAlign: "center", padding: "24px 0", color: "var(--text-muted)", fontSize: 13.5 }}>
                  No sessions have been conducted for this course yet.
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* ── Standalone Safety Calculator View ── */}
      {activeView === "calculator" && (
        <div className="panel-pad glass-b" style={{ borderRadius: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20 }}>
            <div style={{ width: 44, height: 44, borderRadius: 12, background: "rgba(79,142,247,0.15)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Shield size={22} color="var(--cyan)" />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Attendance Safety</h2>
              <p style={{ margin: 0, fontSize: 13, color: "var(--text-muted)" }}>See how many classes you can safely miss or need to attend</p>
            </div>
          </div>

          {courses.length === 0 ? (
            <div style={{ textAlign: "center", padding: "32px 0", color: "var(--text-muted)" }}>
              {coursesLoading ? "Loading your courses…" : "No enrolled courses found."}
            </div>
          ) : (
            <AttendanceSafetyCalculator courses={courses} />
          )}
        </div>
      )}
      </FadeSwitch>
    </div>
  );
}
