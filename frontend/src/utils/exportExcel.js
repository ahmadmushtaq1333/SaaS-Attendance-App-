/**
 * exportExcel.js
 * Formal university-register attendance workbook (.xlsx) & CSV export utilities.
 * - Typography: Times New Roman throughout with strong bold hierarchy
 * - Density: ~50 students per A4 Landscape page (1 page for <=52 students, 2 pages for 53–100)
 * - Admin Batch Summary: 6-cell header (Dept, Sem, Sec, Subjects, Total Students, Date Range);
 *   columns: # | Reg. No. | Name | [Section] | Subject %... | Short Subj.
 * - Individual Subject (Admin & Teacher): 6-cell header (Course Code, Course Name, Dept, Sem, Sec, Instructor);
 *   detailed columns (# | Reg. No. | Name | sessions | Total | Attend % | Status).
 * - Teacher session headers show dates only (e.g. "14\nSep").
 * - Footer: Page X / Y only.
 */
import { getStudentRegNo, sortStudentsByRegNo } from "./studentSort";
import {
  buildSafeExcelFooter,
  formatCompactDayMonth,
  formatExportShortDate,
  formatStackedDayMonth,
  makeUniqueExcelSheetName,
  sanitizeExportFilename,
  sanitizeSpreadsheetCell,
  splitCourseCodeAndName,
} from "./exportHelpers";

const FONT_NAME = "Times New Roman";

const SLATE_DARK = "0F172A";
const HEADER_BG = "1E293B";
const AVG_BG = "1E3A8A";
const ZEBRA = "F8FAFC";
const LGRAY = "F1F5F9";
const WHITE = "FFFFFF";
const DARK = "0F172A";
const MUTED = "475569";
const PFILL = "E6F6EC";
const PTEXT = "14532D";
const ABFILL = "FDECEC";
const ABTEXT = "991B1B";
const GFILL = "D1FAE5";
const GTEXT = "065F46";
const RFILL = "FEE2E2";
const RTEXT = "991B1B";
const NFILL = "F8FAFC";
const NTEXT = "64748B";

const fill = (hex) => ({
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: `FF${hex}` },
});

const font = ({ hex = DARK, sz = 8.5, bold = false, italic = false, name = FONT_NAME } = {}) => ({
  name,
  size: sz,
  bold,
  italic,
  color: { argb: `FF${hex}` },
});

const border = (style = "thin", hex = "94A3B8") => ({
  top: { style, color: { argb: `FF${hex}` } },
  bottom: { style, color: { argb: `FF${hex}` } },
  left: { style, color: { argb: `FF${hex}` } },
  right: { style, color: { argb: `FF${hex}` } },
});

const thinBorder = border("thin", "94A3B8");
const thickBorder = border("medium", SLATE_DARK);

const align = (h = "left", v = "middle", wrap = false) => ({
  horizontal: h,
  vertical: v,
  wrapText: wrap,
});

function applyStyle(cell, { f, fnt, aln, brdr } = {}) {
  if (f) cell.fill = f;
  if (fnt) cell.font = fnt;
  if (aln) cell.alignment = aln;
  if (brdr) cell.border = brdr;
}

function resolveSessionsForExport(report, { singleSessionId = null } = {}) {
  const all = report.session_list || [];
  if (singleSessionId) {
    return all.filter((s) => String(s.id) === String(singleSessionId));
  }
  return all;
}

function downloadWorkbookBuffer(buffer, filename) {
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

/**
 * Renders the formal 2-column institutional metadata grid (exact 6 cells = 3 rows × 2 cols).
 */
function renderSixCellHeaderGrid(ws, items, totalCols, startRow = 2) {
  const half = Math.max(1, Math.floor(totalCols / 2));
  let r = startRow;
  for (let i = 0; i < 6; i += 2) {
    ws.getRow(r).height = 15;
    const bg = fill(r % 2 === 0 ? LGRAY : WHITE);

    const renderCell = (item, startCol, endCol) => {
      if (endCol > startCol) ws.mergeCells(r, startCol, r, endCol);
      const cell = ws.getCell(r, startCol);
      cell.fill = bg;
      cell.border = thinBorder;
      cell.alignment = align("left", "middle");
      if (item) {
        cell.value = {
          richText: [
            {
              font: { bold: true, color: { argb: `FF${HEADER_BG}` }, size: 8.5, name: FONT_NAME },
              text: item.l,
            },
            {
              font: {
                bold: Boolean(item.boldValue),
                color: { argb: `FF${DARK}` },
                size: 8.5,
                name: FONT_NAME,
              },
              text: item.v,
            },
          ],
        };
      }
    };

    renderCell(items[i], 1, half);
    renderCell(items[i + 1], half + 1, totalCols);
    r++;
  }
  return r;
}

/**
 * Appends a detailed single-course attendance matrix (~50 students per A4 Landscape page).
 */
export function appendCourseAttendanceSheet(wb, report, sheetTitle, options = {}) {
  const courseObj = options.courseObj || {};
  const institutionName = report.institution_name || courseObj.institution || "Quorum Academic";
  const departmentName = report.department_name || courseObj.department || "—";
  const semesterName = report.semester_name || courseObj.semester_name || "—";
  const sectionName = report.section_name || courseObj.section_name || "—";
  const instructorLine =
    (report.instructor_names && report.instructor_names.length > 0
      ? report.instructor_names.join(", ")
      : options.instructorName) || "—";
  const { code: courseCode, name: courseName } = splitCourseCodeAndName(
    report.course_name || "",
    options.courseCode || ""
  );
  const dateOnlyHeaders = Boolean(options.dateOnlyHeaders);

  const sessions = resolveSessionsForExport(report, options);
  const students = sortStudentsByRegNo(report.students || []);
  const threshold = Number(report.threshold || 75);
  // Fit ~50 students per page cleanly
  const targetPagesTall = students.length > 52 ? 2 : 1;

  const ws = wb.addWorksheet(sheetTitle, {
    pageSetup: {
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: targetPagesTall,
      horizontalCentered: true,
      paperSize: 9, // A4
      margins: { left: 0.16, right: 0.16, top: 0.18, bottom: 0.22, header: 0.08, footer: 0.1 },
    },
    headerFooter: {
      oddFooter: buildSafeExcelFooter("", ""),
    },
  });

  const cols = [
    { width: 3.8 }, // #
    { width: 15.5 }, // Reg. No.
    { width: 22.5 }, // Name
  ];
  sessions.forEach(() => cols.push({ width: 4.5 }));
  cols.push({ width: 7.2 }, { width: 8 }, { width: 14 }); // Total | Attend % | Status
  ws.columns = cols;

  const totalCols = cols.length;

  /* Row 1: Formal Institutional Title Banner (Page 1 only) */
  ws.getRow(1).height = 22;
  ws.mergeCells(1, 1, 1, totalCols);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = `${institutionName.toUpperCase()} — ATTENDANCE REPORT`;
  applyStyle(titleCell, {
    f: fill(SLATE_DARK),
    fnt: font({ hex: WHITE, sz: 12.5, bold: true }),
    aln: align("center", "middle"),
    brdr: thickBorder,
  });

  /* Rows 2–4: Exact 6 Header Cells (No Threshold, No Report Date) */
  const metaItems = [
    { l: "Course Code: ", v: courseCode, boldValue: true },
    { l: "Course Name: ", v: courseName, boldValue: true },
    { l: "Department: ", v: departmentName },
    { l: "Semester: ", v: semesterName },
    { l: "Section: ", v: sectionName },
    { l: "Instructor: ", v: instructorLine, boldValue: true },
  ];
  const headerRow = renderSixCellHeaderGrid(ws, metaItems, totalCols, 2);

  /* Row 5: Table Header (repeats on Page 2) */
  ws.getRow(headerRow).height = 22;
  const hCells = ["#", "Reg. No.", "Name"];
  sessions.forEach((s, si) => {
    if (dateOnlyHeaders) {
      hCells.push(formatStackedDayMonth(s.start_time) || "—");
    } else {
      const num = s.session_number ?? si + 1;
      const dm = formatCompactDayMonth(s.start_time);
      hCells.push(dm ? `S-${num}\n${dm}` : `S-${num}`);
    }
  });
  hCells.push("Total", "Attend %", "Status");

  hCells.forEach((h, ci) => {
    const c = ws.getCell(headerRow, ci + 1);
    c.value = h;
    applyStyle(c, {
      f: fill(HEADER_BG),
      fnt: font({ hex: WHITE, sz: ci >= 3 && ci < 3 + sessions.length ? 7 : 8, bold: true }),
      aln: align("center", "middle", true),
      brdr: thinBorder,
    });
  });

  ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow, column: totalCols } };
  ws.pageSetup.printTitlesRow = `${headerRow}:${headerRow}`;

  const fullMatrixExport = !options.singleSessionId;
  let r = headerRow + 1;
  let pctSum = 0;

  students.forEach((s, idx) => {
    ws.getRow(r).height = 12.2;
    const rowBg = fill(idx % 2 === 1 ? ZEBRA : WHITE);

    const attended = sessions.filter((sess) => s.sessions?.[String(sess.id)] === true).length;
    const rawPct = sessions.length > 0 ? (attended / sessions.length) * 100 : 0;
    const isCleared = Boolean(fullMatrixExport && s.is_cleared && rawPct < threshold);
    const pct = isCleared ? threshold : rawPct;
    pctSum += pct;
    const isClear = isCleared || pct >= threshold;
    const statusLabel =
      sessions.length === 0
        ? "N/A"
        : isCleared
        ? `Cleared (${rawPct.toFixed(1)}%)`
        : isClear
        ? "Clear"
        : "Short";

    const sumFill = sessions.length === 0 ? fill(NFILL) : fill(isClear ? GFILL : RFILL);
    const sumText = sessions.length === 0 ? NTEXT : isClear ? GTEXT : RTEXT;

    const cNum = ws.getCell(r, 1);
    cNum.value = idx + 1;
    applyStyle(cNum, { f: rowBg, fnt: font({ hex: MUTED, sz: 7.5 }), aln: align("center", "middle"), brdr: thinBorder });

    const cReg = ws.getCell(r, 2);
    cReg.value = sanitizeSpreadsheetCell(getStudentRegNo(s));
    applyStyle(cReg, { f: rowBg, fnt: font({ hex: DARK, sz: 7.8, bold: true }), aln: align("left", "middle"), brdr: thinBorder });

    const cName = ws.getCell(r, 3);
    cName.value = sanitizeSpreadsheetCell(s.full_name || getStudentRegNo(s));
    applyStyle(cName, { f: rowBg, fnt: font({ hex: DARK, sz: 7.8, bold: true }), aln: align("left", "middle"), brdr: thinBorder });

    let colIdx = 4;
    sessions.forEach((sess) => {
      const present = s.sessions?.[String(sess.id)] === true;
      const c = ws.getCell(r, colIdx++);
      c.value = present ? "P" : "A";
      applyStyle(c, {
        f: fill(present ? PFILL : ABFILL),
        fnt: font({ hex: present ? PTEXT : ABTEXT, sz: 7.2, bold: true }),
        aln: align("center", "middle"),
        brdr: thinBorder,
      });
    });

    const cTot = ws.getCell(r, colIdx++);
    cTot.value = `${attended}/${sessions.length}`;
    applyStyle(cTot, { f: sumFill, fnt: font({ hex: sumText, sz: 7.6, bold: true }), aln: align("center", "middle"), brdr: thinBorder });

    const cPct = ws.getCell(r, colIdx++);
    cPct.value = sessions.length > 0 ? `${pct.toFixed(1)}%` : "N/A";
    applyStyle(cPct, { f: sumFill, fnt: font({ hex: sumText, sz: 7.6, bold: true }), aln: align("center", "middle"), brdr: thinBorder });

    const cStat = ws.getCell(r, colIdx++);
    cStat.value = statusLabel;
    applyStyle(cStat, { f: sumFill, fnt: font({ hex: sumText, sz: 7.2, bold: true }), aln: align("center", "middle"), brdr: thinBorder });

    r++;
  });

  if (students.length === 0) {
    ws.getRow(r).height = 16;
    ws.mergeCells(r, 1, r, totalCols);
    const emptyCell = ws.getCell(r, 1);
    emptyCell.value = "No students enrolled.";
    applyStyle(emptyCell, { f: fill(WHITE), fnt: font({ hex: NTEXT, sz: 8.5, italic: true }), aln: align("center", "middle"), brdr: thinBorder });
    r++;
  }

  /* Class Average Row */
  ws.getRow(r).height = 15.5;
  ws.mergeCells(r, 1, r, 3 + sessions.length + 1);
  const avgLabel = ws.getCell(r, 1);
  avgLabel.value = "Class Average";
  applyStyle(avgLabel, { f: fill(AVG_BG), fnt: font({ hex: WHITE, sz: 8.5, bold: true }), aln: align("right", "middle"), brdr: thickBorder });

  const avgPctVal = students.length > 0 && sessions.length > 0 ? pctSum / students.length : 0;
  const avgPctCell = ws.getCell(r, totalCols - 1);
  avgPctCell.value = sessions.length > 0 ? `${avgPctVal.toFixed(1)}%` : "N/A";
  applyStyle(avgPctCell, { f: fill(AVG_BG), fnt: font({ hex: WHITE, sz: 8.5, bold: true }), aln: align("center", "middle"), brdr: thickBorder });

  const avgStatCell = ws.getCell(r, totalCols);
  avgStatCell.value = "";
  applyStyle(avgStatCell, { f: fill(AVG_BG), brdr: thickBorder });

  ws.views = [{ state: "frozen", xSplit: 3, ySplit: headerRow, topLeftCell: `D${headerRow + 1}` }];
  return ws;
}

/**
 * Single-course Excel (.xlsx) export (date-only headers by default for Teachers).
 */
export async function exportAttendanceExcel(report, courses = [], activeCourseId = null, options = {}) {
  const { Workbook } = await import("exceljs");
  const courseObj = courses.find((c) => String(c.id) === String(activeCourseId)) || {};

  const wb = new Workbook();
  wb.created = new Date();

  const sheetTitle = options.singleSessionId ? "Roll-Call" : "Attendance";
  appendCourseAttendanceSheet(wb, report, sheetTitle, {
    ...options,
    courseObj,
    dateOnlyHeaders: options.dateOnlyHeaders ?? true,
  });

  const buffer = await wb.xlsx.writeBuffer();
  const safeName = sanitizeExportFilename(report.course_name || `course_${activeCourseId}`, "course");
  const dateTag = new Date().toISOString().slice(0, 10);
  downloadWorkbookBuffer(buffer, `Attendance_${safeName}_${dateTag}.xlsx`);
}

/**
 * Multi-sheet Admin Batch / Class Excel (.xlsx) export (~50 students per page).
 */
export async function exportBatchAttendanceExcel(batchReport) {
  const { Workbook } = await import("exceljs");

  const institutionName = batchReport.institution_name || "Quorum Academic";
  const departmentName = batchReport.department_name || "—";
  const semesterName = batchReport.semester_name || "—";
  const sectionName = batchReport.section_name || "All Sections";
  const isMultiSection = batchReport.scope_mode === "semester";
  const threshold = Number(batchReport.threshold || 75);
  const subjects = batchReport.subjects || [];
  const students = sortStudentsByRegNo(batchReport.students || []);
  const targetPagesTall = students.length > 52 ? 2 : 1;

  const wb = new Workbook();
  wb.created = new Date();

  const usedSheetNames = new Set();
  const summarySheetName = makeUniqueExcelSheetName("Summary", usedSheetNames);

  const ws = wb.addWorksheet(summarySheetName, {
    pageSetup: {
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: targetPagesTall,
      horizontalCentered: true,
      paperSize: 9,
      margins: { left: 0.16, right: 0.16, top: 0.18, bottom: 0.22, header: 0.08, footer: 0.1 },
    },
    headerFooter: {
      oddFooter: buildSafeExcelFooter("", ""),
    },
  });

  const fixedLeadCols = [
    { width: 3.8 },
    { width: 15.5 },
    { width: 23 },
    ...(isMultiSection ? [{ width: 10 }] : []),
  ];
  const subjectCols = subjects.map(() => ({ width: 14 }));
  const tailCols = [{ width: 11 }]; // Short Subj.
  const cols = [...fixedLeadCols, ...subjectCols, ...tailCols];
  ws.columns = cols;

  const totalCols = cols.length;

  /* Row 1: Institutional Batch Banner (Page 1 only) */
  ws.getRow(1).height = 22;
  ws.mergeCells(1, 1, 1, totalCols);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = `${institutionName.toUpperCase()} — BATCH ATTENDANCE SUMMARY`;
  applyStyle(titleCell, {
    f: fill(SLATE_DARK),
    fnt: font({ hex: WHITE, sz: 12.5, bold: true }),
    aln: align("center", "middle"),
    brdr: thickBorder,
  });

  /* Rows 2–4: Exact 6 Header Cells */
  const dateRangeLabel =
    batchReport.date_from || batchReport.date_to
      ? `${batchReport.date_from || "Start"} to ${batchReport.date_to || "Now"}`
      : "All Sessions";
  const metaItems = [
    { l: "Department: ", v: departmentName, boldValue: true },
    { l: "Semester: ", v: semesterName, boldValue: true },
    { l: "Section: ", v: sectionName, boldValue: true },
    { l: "Subjects: ", v: String(subjects.length) },
    { l: "Total Students: ", v: String(students.length) },
    { l: "Date Range: ", v: dateRangeLabel },
  ];
  const headerRow = renderSixCellHeaderGrid(ws, metaItems, totalCols, 2);

  /* Row 5: Table Header (repeats on Page 2) */
  ws.getRow(headerRow).height = 25;
  const headers = [
    "#",
    "Reg. No.",
    "Name",
    ...(isMultiSection ? ["Section"] : []),
    ...subjects.map((sub) => {
      const secSuffix = isMultiSection && sub.section_name ? ` (${sub.section_name})` : "";
      return `${sub.course_name}${secSuffix}`;
    }),
    "Short Subj.",
  ];

  headers.forEach((h, ci) => {
    const c = ws.getCell(headerRow, ci + 1);
    c.value = sanitizeSpreadsheetCell(h);
    applyStyle(c, {
      f: fill(HEADER_BG),
      fnt: font({ hex: WHITE, sz: 8, bold: true }),
      aln: align("center", "middle", true),
      brdr: thinBorder,
    });
  });

  ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow, column: totalCols } };
  ws.pageSetup.printTitlesRow = `${headerRow}:${headerRow}`;

  let r = headerRow + 1;
  students.forEach((st, idx) => {
    ws.getRow(r).height = 12.6;
    const rowBg = fill(idx % 2 === 1 ? ZEBRA : WHITE);
    let colIdx = 1;

    const cNum = ws.getCell(r, colIdx++);
    cNum.value = idx + 1;
    applyStyle(cNum, { f: rowBg, fnt: font({ hex: MUTED, sz: 7.6 }), aln: align("center", "middle"), brdr: thinBorder });

    const cReg = ws.getCell(r, colIdx++);
    cReg.value = sanitizeSpreadsheetCell(getStudentRegNo(st));
    applyStyle(cReg, { f: rowBg, fnt: font({ hex: DARK, sz: 8, bold: true }), aln: align("left", "middle"), brdr: thinBorder });

    const cName = ws.getCell(r, colIdx++);
    cName.value = sanitizeSpreadsheetCell(st.full_name || getStudentRegNo(st));
    applyStyle(cName, { f: rowBg, fnt: font({ hex: DARK, sz: 8, bold: true }), aln: align("left", "middle"), brdr: thinBorder });

    if (isMultiSection) {
      const cSec = ws.getCell(r, colIdx++);
      cSec.value = sanitizeSpreadsheetCell(st.section_name || "—");
      applyStyle(cSec, { f: rowBg, fnt: font({ hex: DARK, sz: 7.8 }), aln: align("center", "middle"), brdr: thinBorder });
    }

    subjects.forEach((sub) => {
      const cell = ws.getCell(r, colIdx++);
      const entry = st.subjects?.[String(sub.course_id)];
      if (!entry || !entry.enrolled) {
        cell.value = "—";
        applyStyle(cell, { f: fill(NFILL), fnt: font({ hex: NTEXT, sz: 7.8 }), aln: align("center", "middle"), brdr: thinBorder });
        return;
      }
      if (entry.total_sessions === 0) {
        cell.value = "N/A";
        applyStyle(cell, { f: fill(NFILL), fnt: font({ hex: NTEXT, sz: 7.8 }), aln: align("center", "middle"), brdr: thinBorder });
        return;
      }
      const pct = Number(entry.attendance_percentage ?? 0);
      const isClear = Boolean(entry.is_cleared) || pct >= threshold;
      cell.value = `${pct.toFixed(1)}%${entry.is_cleared ? "*" : ""}`;
      applyStyle(cell, {
        f: fill(isClear ? PFILL : ABFILL),
        fnt: font({ hex: isClear ? PTEXT : ABTEXT, sz: 7.8, bold: true }),
        aln: align("center", "middle"),
        brdr: thinBorder,
      });
    });

    const shortCount = st.subjects_below_threshold ?? 0;
    const isNA = st.overall_status === "N/A";
    const sFill = isNA ? fill(NFILL) : fill(shortCount === 0 ? GFILL : RFILL);
    const sText = isNA ? NTEXT : shortCount === 0 ? GTEXT : RTEXT;

    const cShort = ws.getCell(r, colIdx++);
    cShort.value = isNA ? "—" : shortCount;
    applyStyle(cShort, { f: sFill, fnt: font({ hex: sText, sz: 8.2, bold: true }), aln: align("center", "middle"), brdr: thinBorder });

    r++;
  });

  if (students.length === 0) {
    ws.getRow(r).height = 16;
    ws.mergeCells(r, 1, r, totalCols);
    const emptyCell = ws.getCell(r, 1);
    emptyCell.value = "No students found.";
    applyStyle(emptyCell, { f: fill(WHITE), fnt: font({ hex: NTEXT, sz: 8.5, italic: true }), aln: align("center", "middle"), brdr: thinBorder });
    r++;
  }

  /* Class Average Row */
  ws.getRow(r).height = 15.5;
  const leadCount = fixedLeadCols.length;
  ws.mergeCells(r, 1, r, leadCount);
  const avgLabel = ws.getCell(r, 1);
  avgLabel.value = "Class Average";
  applyStyle(avgLabel, { f: fill(AVG_BG), fnt: font({ hex: WHITE, sz: 8.5, bold: true }), aln: align("right", "middle"), brdr: thickBorder });

  subjects.forEach((sub, si) => {
    const c = ws.getCell(r, leadCount + si + 1);
    c.value = sub.total_sessions > 0 ? `${Number(sub.average_percentage ?? 0).toFixed(1)}%` : "N/A";
    applyStyle(c, { f: fill(AVG_BG), fnt: font({ hex: WHITE, sz: 8, bold: true }), aln: align("center", "middle"), brdr: thickBorder });
  });

  const avgShortCell = ws.getCell(r, totalCols);
  avgShortCell.value = `${batchReport.students_with_short_attendance ?? 0} std`;
  applyStyle(avgShortCell, { f: fill(AVG_BG), fnt: font({ hex: WHITE, sz: 8, bold: true }), aln: align("center", "middle"), brdr: thickBorder });

  ws.views = [
    {
      state: "frozen",
      xSplit: leadCount,
      ySplit: headerRow,
      topLeftCell: `${String.fromCharCode(65 + leadCount)}${headerRow + 1}`,
    },
  ];

  /* Append Sheets 2..N: detailed full P/A sheet per subject */
  subjects.forEach((sub) => {
    const rawTab =
      isMultiSection && sub.section_name
        ? `${sub.course_name} - ${sub.section_name}`
        : sub.course_name || `Course ${sub.course_id}`;
    const sheetName = makeUniqueExcelSheetName(rawTab, usedSheetNames);
    appendCourseAttendanceSheet(wb, sub, sheetName, { dateOnlyHeaders: false });
  });

  const buffer = await wb.xlsx.writeBuffer();
  const scopeLabel = [semesterName, sectionName].filter(Boolean).join("_");
  const safeScope = sanitizeExportFilename(scopeLabel || "batch", "batch");
  const dateTag = new Date().toISOString().slice(0, 10);
  downloadWorkbookBuffer(buffer, `Batch_Attendance_${safeScope}_${dateTag}.xlsx`);
}

/**
 * Clean RFC-4180 CSV export (date-only session headers for Teachers).
 */
export function exportAttendanceCsv(report, activeCourseId, options = {}) {
  const sessions = resolveSessionsForExport(report, options);
  const students = sortStudentsByRegNo(report.students || []);
  const threshold = Number(report.threshold || 75);

  const escapeCsv = (val) => {
    let str = sanitizeSpreadsheetCell(val);
    if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
  };
  const fullMatrixExport = !options.singleSessionId;

  const headers = [
    "#",
    "Reg. No.",
    "Name",
    "Email",
    ...sessions.map((s) => formatExportShortDate(s.start_time) || "—"),
    "Total",
    "Attend %",
    "Status",
  ];

  const rows = [headers.map(escapeCsv).join(",")];
  students.forEach((st, idx) => {
    const attended = sessions.filter((sess) => st.sessions?.[String(sess.id)] === true).length;
    const rawPct = sessions.length > 0 ? (attended / sessions.length) * 100 : 0;
    const isCleared = Boolean(fullMatrixExport && st.is_cleared && rawPct < threshold);
    const pct = isCleared ? threshold : rawPct;
    const statusLabel = isCleared
      ? `Cleared (Actual: ${rawPct.toFixed(1)}%)`
      : pct >= threshold
      ? "Clear"
      : "Short";
    rows.push(
      [
        idx + 1,
        getStudentRegNo(st),
        st.full_name || getStudentRegNo(st),
        st.email || "",
        ...sessions.map((sess) => (st.sessions?.[String(sess.id)] === true ? "P" : "A")),
        `${attended}/${sessions.length}`,
        `${pct.toFixed(1)}%`,
        statusLabel,
      ]
        .map(escapeCsv)
        .join(",")
    );
  });

  const blob = new Blob([rows.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  const safeName = sanitizeExportFilename(report.course_name || `course_${activeCourseId}`, "course");
  const dateTag = new Date().toISOString().slice(0, 10);
  anchor.href = url;
  anchor.download = `Attendance_${safeName}_${dateTag}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
