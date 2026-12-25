import test from "node:test";
import assert from "node:assert/strict";
import {
  buildReportCacheKey,
  canFetchCourseReportNow,
  haveCourseListsChanged,
  resolveStudentProfileArgs,
} from "./reportsHelpers.js";

test("resolveStudentProfileArgs handles 1-arg roster call (studentId)", () => {
  const res = resolveStudentProfileArgs("42", 107);
  assert.deepEqual(res, { courseId: 42, studentId: 107 });
});

test("resolveStudentProfileArgs handles 2-arg AttendanceAlertsPanel call (courseId, studentId)", () => {
  // Regression test for Bug #3: AttendanceAlertsPanel passes (courseId, studentId),
  // which previously passed courseId as studentId and caused 404 "Student is not enrolled".
  const res = resolveStudentProfileArgs("42", 42, 107);
  assert.deepEqual(res, { courseId: 42, studentId: 107 });

  const otherCourseRes = resolveStudentProfileArgs("42", 99, 205);
  assert.deepEqual(otherCourseRes, { courseId: 99, studentId: 205 });
});

test("resolveStudentProfileArgs returns null on invalid args", () => {
  assert.equal(resolveStudentProfileArgs("", null), null);
  assert.equal(resolveStudentProfileArgs("42", null), null);
});

test("buildReportCacheKey separates active vs archived scopes and date ranges", () => {
  assert.equal(buildReportCacheKey("12", "", "", "active"), "12|||active");
  assert.equal(buildReportCacheKey("12", "", "", "archived"), "12|||archived");
  assert.equal(
    buildReportCacheKey("12", "2026-09-01", "2026-12-01", "active"),
    "12|2026-09-01|2026-12-01|active"
  );
});

test("canFetchCourseReportNow avoids mount waterfall when activeCourseId is known", () => {
  assert.equal(
    canFetchCourseReportNow({ activeCourseId: "15", coursesLoading: true, courses: [] }),
    true
  );
  assert.equal(
    canFetchCourseReportNow({ activeCourseId: "", coursesLoading: true, courses: [] }),
    false
  );
  assert.equal(
    canFetchCourseReportNow({
      activeCourseId: "15",
      coursesLoading: false,
      courses: [{ id: 15, name: "CS-101" }],
    }),
    true
  );
  assert.equal(
    canFetchCourseReportNow({
      activeCourseId: "99",
      coursesLoading: false,
      courses: [{ id: 15, name: "CS-101" }],
    }),
    false
  );
});

test("haveCourseListsChanged avoids needless React identity churn on identical payloads", () => {
  const listA = [{ id: 1, name: "CS-101", enrolled_count: 30, total_sessions: 5, active_session_id: null }];
  const listB = [{ id: 1, name: "CS-101", enrolled_count: 30, total_sessions: 5, active_session_id: null }];
  const listC = [{ id: 1, name: "CS-101", enrolled_count: 31, total_sessions: 5, active_session_id: null }];
  assert.equal(haveCourseListsChanged(listA, listB), false);
  assert.equal(haveCourseListsChanged(listA, listC), true);
});
