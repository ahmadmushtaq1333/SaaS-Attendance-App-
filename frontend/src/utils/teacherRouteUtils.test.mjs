import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_TEACHER_ROUTE,
  parseTeacherLocation,
  buildTeacherUrl,
  mergeTeacherRoute,
  reconcileSelectedCourseId,
} from "./teacherRouteUtils.js";
import { teacherCache, clearTeacherCache } from "./teacherCache.js";

test("parseTeacherLocation parses valid deep links and ignores malformed params", () => {
  assert.deepEqual(
    parseTeacherLocation("/reports", "?course=42&view=override&session=99"),
    { tab: "reports", courseId: 42, reportView: "override", sessionId: 99 }
  );

  assert.deepEqual(
    parseTeacherLocation("/reports", "?course=abc&view=invalid&session=xyz"),
    { tab: "reports", courseId: null, reportView: "summary", sessionId: null }
  );

  // Non-course tabs drop stray course/view/session query params
  assert.deepEqual(
    parseTeacherLocation("/overview", "?course=42&view=override&session=99"),
    { tab: "overview", courseId: null, reportView: "summary", sessionId: null }
  );
});

test("mergeTeacherRoute prevents stale courseId leakage across tab switches", () => {
  const onReports = { tab: "reports", courseId: 12, reportView: "override", sessionId: 77 };

  // Clicking History in the navbar must NOT carry courseId=12 or sessionId=77
  const toHistory = mergeTeacherRoute(onReports, { tab: "history" });
  assert.deepEqual(toHistory, {
    tab: "history",
    courseId: null,
    reportView: "summary",
    sessionId: null,
  });
  assert.equal(buildTeacherUrl(toHistory), "/history");

  // Clicking Alerts in the navbar must NOT carry courseId=12
  const toAlerts = mergeTeacherRoute(onReports, { tab: "alerts" });
  assert.deepEqual(toAlerts, {
    tab: "alerts",
    courseId: null,
    reportView: "summary",
    sessionId: null,
  });
  assert.equal(buildTeacherUrl(toAlerts), "/alerts");

  // Explicit deep link (e.g. Manage button from History) preserves target course & session
  const toOverride = mergeTeacherRoute(toHistory, {
    tab: "reports",
    courseId: 20,
    reportView: "override",
    sessionId: 505,
  });
  assert.deepEqual(toOverride, {
    tab: "reports",
    courseId: 20,
    reportView: "override",
    sessionId: 505,
  });
  assert.equal(buildTeacherUrl(toOverride), "/reports?course=20&view=override&session=505");

  // Staying on the same tab preserves courseId when only reportView changes
  const toTrends = mergeTeacherRoute(toOverride, { tab: "reports", reportView: "trends" });
  assert.deepEqual(toTrends, {
    tab: "reports",
    courseId: 20,
    reportView: "trends",
    sessionId: null,
  });
  assert.equal(buildTeacherUrl(toTrends), "/reports?course=20&view=trends");
});

test("reconcileSelectedCourseId recovers cleanly from stale/unassigned courseIds", () => {
  const teacherBCourses = [
    { id: 20, name: "Algorithms" },
    { id: 21, name: "Networks" },
  ];

  // Reports & Alerts: stale Teacher A courseId=12 falls back to Teacher B's first valid course ("20")
  assert.equal(reconcileSelectedCourseId(12, teacherBCourses), "20");
  assert.equal(reconcileSelectedCourseId("12", teacherBCourses), "20");
  assert.equal(reconcileSelectedCourseId("", teacherBCourses), "20");
  assert.equal(reconcileSelectedCourseId(null, teacherBCourses), "20");

  // Valid assigned course is preserved
  assert.equal(reconcileSelectedCourseId(21, teacherBCourses), "21");
  assert.equal(reconcileSelectedCourseId("21", teacherBCourses), "21");

  // History (allowEmpty=true): stale courseId=12 resets to "" ("All Courses"), never filtering by 12
  assert.equal(reconcileSelectedCourseId(12, teacherBCourses, { allowEmpty: true }), "");
  assert.equal(reconcileSelectedCourseId("", teacherBCourses, { allowEmpty: true }), "");
  assert.equal(reconcileSelectedCourseId("21", teacherBCourses, { allowEmpty: true }), "21");

  // Teacher with 0 assigned courses reconciles cleanly to ""
  assert.equal(reconcileSelectedCourseId(12, []), "");
  assert.equal(reconcileSelectedCourseId(12, [], { allowEmpty: true }), "");
});

test("DEFAULT_TEACHER_ROUTE and clearTeacherCache reset all session state cleanly", () => {
  assert.equal(buildTeacherUrl(DEFAULT_TEACHER_ROUTE), "/");

  teacherCache.courses = [{ id: 12, name: "Old Teacher Course" }];
  teacherCache.reports.set("12||", { course_id: 12 });
  teacherCache.history.set("1|12|||", { results: [], count: 0, total_pages: 1 });
  teacherCache.activity = [{ id: 1 }];

  clearTeacherCache();

  assert.equal(teacherCache.courses, null);
  assert.equal(teacherCache.reports.size, 0);
  assert.equal(teacherCache.history.size, 0);
  assert.equal(teacherCache.activity, null);
});
