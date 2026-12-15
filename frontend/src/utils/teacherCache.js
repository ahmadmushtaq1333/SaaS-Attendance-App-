import { AUTH_EVENTS } from "../constants/events.js";

/**
 * Lightweight in-memory stale-while-revalidate cache for Teacher Console tabs.
 * Eliminates blank/skeleton flashes when navigating between tabs, and automatically
 * clears on logout so multi-account browser sessions stay isolated.
 */
export const teacherCache = {
  courses: null,
  reports: new Map(),
  history: new Map(),
  activity: null,
};

export function clearTeacherCache() {
  teacherCache.courses = null;
  teacherCache.reports.clear();
  teacherCache.history.clear();
  teacherCache.activity = null;
}

if (typeof window !== "undefined") {
  window.addEventListener(AUTH_EVENTS.LOGOUT, clearTeacherCache);
}
