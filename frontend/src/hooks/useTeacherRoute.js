import { useState, useEffect, useCallback } from "react";
import {
  DEFAULT_TEACHER_ROUTE,
  TEACHER_TABS,
  REPORT_SUBVIEWS,
  parseTeacherLocation,
  buildTeacherUrl,
  mergeTeacherRoute,
} from "../utils/teacherRouteUtils";

export { TEACHER_TABS, REPORT_SUBVIEWS };

function parseRouteFromLocation() {
  if (typeof window === "undefined") {
    return { ...DEFAULT_TEACHER_ROUTE };
  }
  return parseTeacherLocation(window.location.pathname, window.location.search);
}

/**
 * Zero-dependency browser URL + history sync for the Teacher Console.
 * Keeps browser Back/Forward and F5 refresh aligned with the active tab & course
 * without leaking stale courseIds across tabs or across user sessions.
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
      const merged = mergeTeacherRoute(prev, next);
      const targetUrl = buildTeacherUrl(merged);
      if (typeof window !== "undefined") {
        const currentUrl = window.location.pathname + window.location.search;
        if (targetUrl !== currentUrl) {
          if (replace) {
            window.history.replaceState(merged, "", targetUrl);
          } else {
            window.history.pushState(merged, "", targetUrl);
          }
        }
      }
      return merged;
    });
  }, []);

  const reset = useCallback(() => {
    const clean = { ...DEFAULT_TEACHER_ROUTE };
    setRoute(clean);
    if (typeof window !== "undefined") {
      const currentUrl = window.location.pathname + window.location.search;
      if (currentUrl !== "/") {
        window.history.replaceState(clean, "", "/");
      }
    }
  }, []);

  return {
    tab: route.tab,
    courseId: route.courseId,
    reportView: route.reportView,
    sessionId: route.sessionId,
    navigate,
    reset,
  };
}
