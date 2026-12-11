import { useState, useEffect, useCallback } from "react";

export const TEACHER_TABS = new Set([
  "overview",
  "live",
  "courses",
  "alerts",
  "history",
  "reports",
  "activity",
]);

export const REPORT_SUBVIEWS = new Set(["summary", "override", "trends"]);

const PATH_TO_TAB = {
  "/": "overview",
  "/overview": "overview",
  "/live": "live",
  "/courses": "courses",
  "/alerts": "alerts",
  "/history": "history",
  "/reports": "reports",
  "/activity": "activity",
};

const TAB_TO_PATH = {
  overview: "/",
  live: "/live",
  courses: "/courses",
  alerts: "/alerts",
  history: "/history",
  reports: "/reports",
  activity: "/activity",
};

function parseRouteFromLocation() {
  if (typeof window === "undefined") {
    return { tab: "overview", courseId: null, reportView: "summary", sessionId: null };
  }
  const pathname = window.location.pathname.replace(/\/+$/, "") || "/";
  const tab = PATH_TO_TAB[pathname] || "overview";
  const params = new URLSearchParams(window.location.search);
  const rawCourse = params.get("course");
  const parsedCourse = rawCourse && !Number.isNaN(Number(rawCourse)) ? Number(rawCourse) : null;
  const rawView = params.get("view");
  const reportView = REPORT_SUBVIEWS.has(rawView) ? rawView : "summary";
  const rawSession = params.get("session");
  const sessionId = rawSession && !Number.isNaN(Number(rawSession)) ? Number(rawSession) : null;
  return { tab, courseId: parsedCourse, reportView, sessionId };
}

function buildUrl({ tab, courseId, reportView, sessionId }) {
  const basePath = TAB_TO_PATH[tab] || "/";
  const params = new URLSearchParams();
  if ((tab === "reports" || tab === "alerts" || tab === "history") && courseId) {
    params.set("course", String(courseId));
  }
  if (tab === "reports" && reportView && reportView !== "summary") {
    params.set("view", reportView);
  }
  if (tab === "reports" && reportView === "override" && sessionId) {
    params.set("session", String(sessionId));
  }
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

/**
 * Zero-dependency browser URL + history sync for the Teacher Console.
 * Keeps browser Back/Forward and F5 refresh aligned with the active tab & course.
 */
export function useTeacherRoute() {
  const [route, setRoute] = useState(parseRouteFromLocation);

  useEffect(() => {
    const onPopState = () => {
      setRoute(parseRouteFromLocation());
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = useCallback((next, { replace = false } = {}) => {
    setRoute((prev) => {
      const merged = {
        tab: TEACHER_TABS.has(next.tab) ? next.tab : prev.tab,
        courseId: next.courseId !== undefined ? next.courseId : prev.courseId,
        reportView:
          next.reportView && REPORT_SUBVIEWS.has(next.reportView)
            ? next.reportView
            : prev.reportView,
        sessionId: next.sessionId !== undefined ? next.sessionId : prev.sessionId,
      };
      const targetUrl = buildUrl(merged);
      const currentUrl = window.location.pathname + window.location.search;
      if (targetUrl !== currentUrl) {
        if (replace) {
          window.history.replaceState(merged, "", targetUrl);
        } else {
          window.history.pushState(merged, "", targetUrl);
        }
      }
      return merged;
    });
  }, []);

  return {
    tab: route.tab,
    courseId: route.courseId,
    reportView: route.reportView,
    sessionId: route.sessionId,
    navigate,
  };
}
