/**
 * Pure helpers for Teacher Reports loading, cache keys, and Student 360 argument normalization.
 */

export function buildReportCacheKey(courseId, dateFrom = "", dateTo = "", scope = "active") {
  const normalizedScope = scope === "archived" ? "archived" : "active";
  return `${courseId || ""}|${dateFrom || ""}|${dateTo || ""}|${normalizedScope}`;
}

/**
 * Normalizes calls to openStudentProfile:
 *  - 1-arg call from Reports roster row: openStudentProfile(studentId)
 *  - 2-arg call from AttendanceAlertsPanel: openStudentProfile(courseId, studentId)
 */
export function resolveStudentProfileArgs(activeCourseId, firstArg, secondArg) {
  const hasTwoArgs = secondArg !== undefined && secondArg !== null && secondArg !== "";
  const resolvedCourseId = hasTwoArgs ? Number(firstArg) : Number(activeCourseId);
  const resolvedStudentId = hasTwoArgs ? secondArg : firstArg;
  if (!resolvedStudentId || Number.isNaN(resolvedCourseId) || resolvedCourseId <= 0) {
    return null;
  }
  return {
    courseId: resolvedCourseId,
    studentId: resolvedStudentId,
  };
}

/**
 * Returns true if Reports can fire GET /reports/course/<id>/ immediately without
 * waiting for /auth/courses/ to finish loading (eliminating the mount waterfall).
 */
export function canFetchCourseReportNow({ activeCourseId, coursesLoading, courses }) {
  if (!activeCourseId) return false;
  if (coursesLoading) {
    // Allow immediate fetch when we already have a target course ID (e.g., URL or click)
    return true;
  }
  if (!Array.isArray(courses) || courses.length === 0) return false;
  return courses.some((c) => String(c.id) === String(activeCourseId));
}

/**
 * Shallow structural check so silent background course refreshes don't cause
 * needless React array reference churn.
 */
export function haveCourseListsChanged(prevList, nextList) {
  if (!Array.isArray(prevList) || !Array.isArray(nextList)) return true;
  if (prevList.length !== nextList.length) return true;
  for (let i = 0; i < prevList.length; i += 1) {
    const a = prevList[i];
    const b = nextList[i];
    if (
      a.id !== b.id ||
      a.name !== b.name ||
      a.enrolled_count !== b.enrolled_count ||
      a.total_sessions !== b.total_sessions ||
      a.active_session_id !== b.active_session_id
    ) {
      return true;
    }
  }
  return false;
}
