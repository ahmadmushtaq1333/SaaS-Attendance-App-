import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_TEACHER_ROUTE,
  TEACHER_TABS,
  REPORT_SUBVIEWS,
  isLegacyActivityPath,
  parseTeacherLocation,
  buildTeacherUrl,
  mergeTeacherRoute,
  reconcileSelectedCourseId,
} from "./teacherRouteUtils.js";
import { teacherCache, clearTeacherCache } from "./teacherCache.js";

test("canonical teacher navigation exposes exactly 4 top tabs and 4 report sub-views", () => {
  assert.deepEqual([...TEACHER_TABS], ["overview", "live", "courses", "reports"]);
  assert.deepEqual([...REPORT_SUBVIEWS], ["summary", "alerts", "sessions", "trends"]);
});

test("parseTeacherLocation parses valid deep links, legacy paths, and rejects malformed params", () => {
  // Legacy view=override normalizes cleanly to view=sessions preserving sessionId
  assert.deepEqual(
    parseTeacherLocation("/reports", "?course=42&view=override&session=99"),
    { tab: "reports", courseId: 42, reportView: "sessions", sessionId: 99 }
  );

  assert.deepEqual(
    parseTeacherLocation("/reports", "?course=42&view=alerts"),
    { tab: "reports", courseId: 42, reportView: "alerts", sessionId: null }
  );

  // Legacy /alerts and /history paths route into Reports sub-views
  assert.deepEqual(
    parseTeacherLocation("/alerts", "?course=12"),
    { tab: "reports", courseId: 12, reportView: "alerts", sessionId: null }
  );
  assert.deepEqual(
    parseTeacherLocation("/history", "?course=12"),
    { tab: "reports", courseId: 12, reportView: "sessions", sessionId: null }
  );
  assert.equal(isLegacyActivityPath("/activity"), true);
  assert.equal(isLegacyActivityPath("/reports"), false);

  // Malformed params are safely rejected (security allowlist check)
  assert.deepEqual(
    parseTeacherLocation("/reports", "?course=abc&view=invalid&session=xyz"),
    { tab: "reports", courseId: null, reportView: "summary", sessionId: null }
  );

  // Non-course tabs drop stray course/view/session query params
  assert.deepEqual(
    parseTeacherLocation("/overview", "?course=42&view=sessions&session=99"),
    { tab: "overview", courseId: null, reportView: "summary", sessionId: null }
  );
});

test("mergeTeacherRoute prevents stale courseId leakage across tab switches", () => {
  const onReports = { tab: "reports", courseId: 12, reportView: "sessions", sessionId: 77 };

  // Switching to Courses or Overview must NOT carry courseId=12 or sessionId=77
  const toCourses = mergeTeacherRoute(onReports, { tab: "courses" });
  assert.deepEqual(toCourses, {
    tab: "courses",
    courseId: null,
    reportView: "summary",
    sessionId: null,
  });
  assert.equal(buildTeacherUrl(toCourses), "/courses");

  // Legacy navigate({ tab: "alerts" }) from another tab routes cleanly to Reports -> alerts without leaking courseId
  const toAlerts = mergeTeacherRoute(toCourses, { tab: "alerts" });
  assert.deepEqual(toAlerts, {
    tab: "reports",
    courseId: null,
    reportView: "alerts",
    sessionId: null,
  });
  assert.equal(buildTeacherUrl(toAlerts), "/reports?view=alerts");

  // Explicit deep link preserves target course & session
  const toOverride = mergeTeacherRoute(toCourses, {
    tab: "reports",
    courseId: 20,
    reportView: "override",
    sessionId: 505,
  });
  assert.deepEqual(toOverride, {
    tab: "reports",
    courseId: 20,
    reportView: "sessions",
    sessionId: 505,
  });
  assert.equal(buildTeacherUrl(toOverride), "/reports?course=20&view=sessions&session=505");

  // Staying on Reports preserves courseId when switching sub-tabs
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

  // Optional "All Courses" filter (allowEmpty=true) resets stale IDs to ""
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
