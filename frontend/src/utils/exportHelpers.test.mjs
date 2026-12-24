import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSafeExcelFooter,
  formatStackedDayMonth,
  makeUniqueExcelSheetName,
  sanitizeExportFilename,
  sanitizeSpreadsheetCell,
  splitCourseCodeAndName,
} from "./exportHelpers.js";

test("buildSafeExcelFooter prevents &8<digit> font-size collision bug", () => {
  const footer = buildSafeExcelFooter("UET Peshawar", "24 Dec 2026, 17:34");
  assert.doesNotMatch(footer, /&8\d/);
  assert.match(footer, /24 Dec 2026, 17:34/);
  assert.match(footer, /Page &P \/ &N/);
});

test("buildSafeExcelFooter protects digit-prefixed institution names and escapes &", () => {
  const footer = buildSafeExcelFooter("360 Science & Tech", "01 Jan 2027, 09:05");
  assert.doesNotMatch(footer, /&8\d/);
  assert.ok(footer.includes("360 Science && Tech"));
});

test("buildSafeExcelFooter outputs page number only when called with empty args", () => {
  const footer = buildSafeExcelFooter("", "");
  assert.doesNotMatch(footer, /Generated:/);
  assert.doesNotMatch(footer, /Quorum/);
  assert.equal(footer, '&C&"Times New Roman,Regular"&8 Page &P / &N');
});

test("makeUniqueExcelSheetName sanitizes invalid chars, caps at 31 chars, and deduplicates", () => {
  const used = new Set();
  const a = makeUniqueExcelSheetName("Data: Structures / [Lab]*?\\2026 Advanced Algorithms", used);
  assert.ok(a.length <= 31);
  assert.doesNotMatch(a, /[\\/?*[\]:]/);

  const b = makeUniqueExcelSheetName("Data: Structures / [Lab]*?\\2026 Advanced Algorithms", used);
  assert.ok(b.length <= 31);
  assert.notEqual(a.toLowerCase(), b.toLowerCase());
  assert.match(b, /\(2\)$/);

  const c = makeUniqueExcelSheetName("batch summary", used);
  const d = makeUniqueExcelSheetName("Batch Summary", used);
  assert.notEqual(c.toLowerCase(), d.toLowerCase());
});

test("sanitizeSpreadsheetCell neutralizes formula injection prefixes", () => {
  assert.equal(sanitizeSpreadsheetCell("=SUM(A1:A2)"), "'=SUM(A1:A2)");
  assert.equal(sanitizeSpreadsheetCell("+123"), "'+123");
  assert.equal(sanitizeSpreadsheetCell("-5"), "'-5");
  assert.equal(sanitizeSpreadsheetCell("@cmd"), "'@cmd");
  assert.equal(sanitizeSpreadsheetCell("Normal Name"), "Normal Name");
});

test("sanitizeExportFilename cleans unsafe characters", () => {
  assert.equal(sanitizeExportFilename("Semester 5 / Section A!", "batch"), "semester_5_section_a");
  assert.equal(sanitizeExportFilename("!!!", "fallback"), "fallback");
});

test("splitCourseCodeAndName separates explicit or embedded course codes cleanly", () => {
  assert.deepEqual(splitCourseCodeAndName("Database Systems", "CS-301"), {
    code: "CS-301",
    name: "Database Systems",
  });
  assert.deepEqual(splitCourseCodeAndName("CS301 Database Systems (Theory)"), {
    code: "CS301",
    name: "Database Systems (Theory)",
  });
  assert.deepEqual(splitCourseCodeAndName("Operating Systems"), {
    code: "—",
    name: "Operating Systems",
  });
});

test("formatStackedDayMonth outputs day and short month on two lines", () => {
  assert.equal(formatStackedDayMonth("2026-09-14T09:00:00Z"), "14\nSep");
  assert.equal(formatStackedDayMonth("invalid"), "");
});
