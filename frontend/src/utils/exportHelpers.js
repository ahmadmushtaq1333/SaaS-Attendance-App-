/**
 * exportHelpers.js
 * Pure, Node-testable helper utilities shared by Excel (.xlsx) and PDF exporters.
 */

/**
 * Neutralizes spreadsheet formula injection prefixes (=, +, -, @, tab, CR).
 */
export function sanitizeSpreadsheetCell(val) {
  const str = String(val ?? "");
  return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
}

/**
 * Builds an OOXML-safe Excel header/footer string.
 *
 * Prevents the Excel "&8<digit>" font-size collision bug where a font-size code
 * like `&8` followed immediately by a date starting with digits (e.g. `24 Dec 2026`)
 * is parsed by Excel as font size `82pt` (or clamped huge dark text) over the page.
 * Also escapes literal `&` characters as `&&`.
 */
export function buildSafeExcelFooter(institutionName = "", timestamp = "") {
  const safeInst = String(institutionName || "").replace(/&/g, "&&").trim();
  const safeTs = String(timestamp || "").replace(/&/g, "&&").trim();
  if (!safeInst && !safeTs) {
    return `&C&"Times New Roman,Regular"&8 Page &P / &N`;
  }
  const leftPart = safeInst ? `&L&"Times New Roman,Regular"&8 ${safeInst}` : "";
  const centerPart = `&C&"Times New Roman,Regular"&8 Page &P / &N`;
  const rightPart = safeTs ? `&R&"Times New Roman,Regular"&8 ${safeTs}` : "";
  return `${leftPart}${centerPart}${rightPart}`;
}

export function formatCompactDayMonth(d) {
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  const dd = String(dt.getDate()).padStart(2, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}`;
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Formats a session date as two compact stacked lines (e.g. "14\nSep") so narrow
 * landscape columns display real dates uniformly across all OS locales.
 */
export function formatStackedDayMonth(d) {
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  const day = String(dt.getDate()).padStart(2, "0");
  const mon = SHORT_MONTHS[dt.getMonth()];
  return `${day}\n${mon}`;
}

/**
 * Separates a course code from a course name for the 6-cell official header.
 * Prefers an explicit `courseCode` if provided; otherwise extracts a leading
 * code prefix like "CS301 " or "MT-301 " from `courseName`.
 */
export function splitCourseCodeAndName(courseName = "", explicitCode = "") {
  const rawName = String(courseName || "").trim();
  const rawCode = String(explicitCode || "").trim();
  if (rawCode) {
    return { code: rawCode, name: rawName || "—" };
  }
  const match = rawName.match(/^([A-Za-z]{2,6}[- ]?\d{2,4}[A-Za-z]?)\s+(.+)$/);
  if (match) {
    return { code: match[1].trim(), name: match[2].trim() };
  }
  return { code: "—", name: rawName || "—" };
}

/**
 * Sanitizes and deduplicates an Excel worksheet tab name.
 * Enforces Excel's 31-character limit, strips forbidden characters (\ / ? * [ ] :),
 * trims leading/trailing apostrophes, and ensures case-insensitive uniqueness.
 */
export function makeUniqueExcelSheetName(rawName, usedNames = new Set()) {
  const cleaned = String(rawName || "Sheet")
    .replace(/[\\/?*[\]:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^'+|'+$/g, "");

  const base = (cleaned || "Sheet").slice(0, 31).trim() || "Sheet";

  // Normalize tracked names to lowercase for Excel's case-insensitive uniqueness rule
  const lowerUsed = new Set();
  for (const name of usedNames) {
    lowerUsed.add(String(name).toLowerCase());
  }

  let candidate = base;
  let counter = 2;
  while (lowerUsed.has(candidate.toLowerCase())) {
    const suffix = ` (${counter})`;
    const maxBaseLen = Math.max(1, 31 - suffix.length);
    candidate = `${base.slice(0, maxBaseLen).trim()}${suffix}`;
    counter++;
  }

  usedNames.add(candidate);
  return candidate;
}

export function formatExportDate(d = new Date()) {
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export function formatExportShortDate(d) {
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

export function formatExportDateTime(d = new Date()) {
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function sanitizeExportFilename(rawName, fallback = "report") {
  const cleaned = String(rawName || fallback)
    .replace(/[^a-z0-9]+/gi, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  return cleaned || fallback;
}
