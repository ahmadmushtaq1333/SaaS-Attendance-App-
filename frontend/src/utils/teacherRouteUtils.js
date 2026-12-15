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

export const DEFAULT_TEACHER_ROUTE = Object.freeze({
  tab: "overview",
  courseId: null,
  reportView: "summary",
  sessionId: null,
});

export function parseTeacherLocation(pathname = "/", search = "") {
  const normalizedPath = (pathname || "/").replace(/\/+$/, "") || "/";
  const tab = PATH_TO_TAB[normalizedPath] || "overview";
  const params = new URLSearchParams(search || "");

  const rawCourse = params.get("course");
  const parsedCourse =
    rawCourse && /^\d+$/.test(rawCourse.trim()) ? Number(rawCourse.trim()) : null;

  const rawView = params.get("view");
  const reportView = REPORT_SUBVIEWS.has(rawView) ? rawView : "summary";

  const rawSession = params.get("session");
  const sessionId =
    rawSession && /^\d+$/.test(rawSession.trim()) ? Number(rawSession.trim()) : null;

  return {
    tab,
    courseId: tab === "reports" || tab === "alerts" || tab === "history" ? parsedCourse : null,
    reportView: tab === "reports" ? reportView : "summary",
    sessionId: tab === "reports" && reportView === "override" ? sessionId : null,
  };
}

export function buildTeacherUrl({ tab, courseId, reportView, sessionId }) {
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
 * Merges a navigation transition without leaking courseId, reportView, or sessionId
 * across unrelated tab switches. Only retains prior course/view/session when staying
 * on the same tab or when explicitly provided in `next`.
 */
export function mergeTeacherRoute(prev, next = {}) {
  const targetTab = TEACHER_TABS.has(next.tab) ? next.tab : prev.tab;
  const tabChanged = targetTab !== prev.tab;

  const courseId =
    next.courseId !== undefined
      ? next.courseId
      : tabChanged
      ? null
      : prev.courseId;

  const reportView =
    next.reportView && REPORT_SUBVIEWS.has(next.reportView)
      ? next.reportView
      : tabChanged
      ? "summary"
      : prev.reportView;

  const sessionId =
    next.sessionId !== undefined
      ? next.sessionId
      : tabChanged || reportView !== "override"
      ? null
      : prev.sessionId;

  return {
    tab: targetTab,
    courseId,
    reportView: targetTab === "reports" ? reportView : "summary",
    sessionId: targetTab === "reports" && reportView === "override" ? sessionId : null,
  };
}

/**
 * Validates a candidate course ID against the teacher's loaded courses.
 * - If candidate exists in `courses`, returns String(candidate).
 * - If `allowEmpty` is true (e.g., History "All Courses" filter), returns "" when invalid or empty.
 * - Otherwise (Reports / Alerts), falls back to String(courses[0].id) or "" when no courses exist.
 */
export function reconcileSelectedCourseId(
  currentCourseId,
  courses = [],
  { allowEmpty = false } = {}
) {
  const list = Array.isArray(courses) ? courses : [];
  if (list.length === 0) return "";

  const candidate =
    currentCourseId !== null && currentCourseId !== undefined && currentCourseId !== ""
      ? String(currentCourseId)
      : "";

  if (candidate && list.some((c) => String(c.id) === candidate)) {
    return candidate;
  }

  if (allowEmpty) return "";
  return String(list[0].id);
}
