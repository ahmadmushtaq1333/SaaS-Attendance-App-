export const TEACHER_TABS = new Set([
  "overview",
  "live",
  "courses",
  "reports",
]);

export const REPORT_SUBVIEWS = new Set([
  "summary",
  "alerts",
  "sessions",
  "trends",
]);

const PATH_TO_TAB = {
  "/": "overview",
  "/overview": "overview",
  "/live": "live",
  "/courses": "courses",
  "/reports": "reports",
  // Legacy top-level paths map cleanly into consolidated tabs
  "/alerts": "reports",
  "/history": "reports",
  "/activity": "overview",
};

const TAB_TO_PATH = {
  overview: "/",
  live: "/live",
  courses: "/courses",
  reports: "/reports",
};

export const DEFAULT_TEACHER_ROUTE = Object.freeze({
  tab: "overview",
  courseId: null,
  reportView: "summary",
  sessionId: null,
});

function normalizeReportView(rawView) {
  if (rawView === "override") return "sessions";
  return REPORT_SUBVIEWS.has(rawView) ? rawView : "summary";
}

export function isLegacyActivityPath(pathname = "/") {
  const normalizedPath = (pathname || "/").replace(/\/+$/, "") || "/";
  return normalizedPath === "/activity";
}

export function parseTeacherLocation(pathname = "/", search = "") {
  const normalizedPath = (pathname || "/").replace(/\/+$/, "") || "/";
  const tab = PATH_TO_TAB[normalizedPath] || "overview";
  const params = new URLSearchParams(search || "");

  const rawCourse = params.get("course");
  const parsedCourse =
    rawCourse && /^\d+$/.test(rawCourse.trim()) ? Number(rawCourse.trim()) : null;

  const rawView = params.get("view");
  let reportView = normalizeReportView(rawView);
  if (normalizedPath === "/alerts") reportView = "alerts";
  else if (normalizedPath === "/history") reportView = "sessions";

  const rawSession = params.get("session");
  const sessionId =
    rawSession && /^\d+$/.test(rawSession.trim()) ? Number(rawSession.trim()) : null;

  return {
    tab,
    courseId: tab === "reports" ? parsedCourse : null,
    reportView: tab === "reports" ? reportView : "summary",
    sessionId: tab === "reports" && reportView === "sessions" ? sessionId : null,
  };
}

export function buildTeacherUrl({ tab, courseId, reportView, sessionId }) {
  const safeTab = TEACHER_TABS.has(tab) ? tab : "overview";
  const basePath = TAB_TO_PATH[safeTab] || "/";
  const normalizedView = normalizeReportView(reportView);
  const params = new URLSearchParams();
  if (safeTab === "reports" && courseId) {
    params.set("course", String(courseId));
  }
  if (safeTab === "reports" && normalizedView !== "summary") {
    params.set("view", normalizedView);
  }
  if (safeTab === "reports" && normalizedView === "sessions" && sessionId) {
    params.set("session", String(sessionId));
  }
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

/**
 * Merges a navigation transition without leaking courseId, reportView, or sessionId
 * across unrelated tab switches. Maps legacy tab names ("alerts", "history")
 * cleanly into Reports sub-views.
 */
export function mergeTeacherRoute(prev, next = {}) {
  let requestedTab = next.tab;
  let requestedView = next.reportView;

  if (requestedTab === "alerts") {
    requestedTab = "reports";
    requestedView = requestedView || "alerts";
  } else if (requestedTab === "history") {
    requestedTab = "reports";
    requestedView = requestedView || "sessions";
  } else if (requestedTab === "activity") {
    requestedTab = "overview";
  }

  const targetTab = TEACHER_TABS.has(requestedTab) ? requestedTab : prev.tab;
  const tabChanged = targetTab !== prev.tab;

  const courseId =
    next.courseId !== undefined
      ? next.courseId
      : tabChanged
      ? null
      : prev.courseId;

  const reportView =
    requestedView !== undefined
      ? normalizeReportView(requestedView)
      : tabChanged
      ? "summary"
      : normalizeReportView(prev.reportView);

  const sessionId =
    next.sessionId !== undefined
      ? next.sessionId
      : tabChanged || reportView !== "sessions"
      ? null
      : prev.sessionId;

  return {
    tab: targetTab,
    courseId: targetTab === "reports" ? courseId : null,
    reportView: targetTab === "reports" ? reportView : "summary",
    sessionId: targetTab === "reports" && reportView === "sessions" ? sessionId : null,
  };
}

/**
 * Validates a candidate course ID against the teacher's loaded courses.
 * - If candidate exists in `courses`, returns String(candidate).
 * - If `allowEmpty` is true (e.g., "All Courses" filter), returns "" when invalid or empty.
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
