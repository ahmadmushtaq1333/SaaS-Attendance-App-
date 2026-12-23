/**
 * exportExcel.js
 * Multi-tenant institutional attendance workbook (.xlsx) & CSV export utilities.
 * Uses Quorum neutral Slate/Indigo styling driven dynamically by Institution/Course metadata.
 */
import { getStudentRegNo, sortStudentsByRegNo } from "./studentSort";

const SLATE_DARK = "0F172A";
const INDIGO = "334155";
const ACCENT = "2563EB";
const LGRAY = "F8FAFC";
const GREEN = "065F46";
const GFILL = "D1FAE5";
const RED = "991B1B";
const RFILL = "FEE2E2";
const PFILL = "DCFCE7";
const PTEXT = "166534";
const ABFILL = "FEF2F2";
const ABTEXT = "991B1B";
const WHITE = "FFFFFF";
const DARK = "1E293B";

const fill = (hex) => ({
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: `FF${hex}` },
});

const font = ({ hex = DARK, sz = 10, bold = false, italic = false, name = "Calibri" } = {}) => ({
  name,
  size: sz,
  bold,
  italic,
  color: { argb: `FF${hex}` },
});

const border = (style = "thin", hex = "CBD5E1") => ({
  top: { style, color: { argb: `FF${hex}` } },
  bottom: { style, color: { argb: `FF${hex}` } },
  left: { style, color: { argb: `FF${hex}` } },
  right: { style, color: { argb: `FF${hex}` } },
});

const thickBorder = border("medium", SLATE_DARK);
const thinBorder = border("thin", "CBD5E1");

const align = (h = "left", v = "middle", wrap = false) => ({
  horizontal: h,
  vertical: v,
  wrapText: wrap,
});

const fmtDate = (d) => {
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

const fmtShortDate = (d) => {
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
};

const fmtDateTime = () =>
  new Date().toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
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

/**
 * Multi-tenant Excel (.xlsx) export.
 */
export async function exportAttendanceExcel(report, courses = [], activeCourseId = null, options = {}) {
  const { Workbook } = await import("exceljs");
  const courseObj = courses.find((c) => String(c.id) === String(activeCourseId)) || {};

  const institutionName = report.institution_name || courseObj.institution || "Quorum Academic";
  const departmentName = report.department_name || courseObj.department || "";
  const semesterName = report.semester_name || courseObj.semester_name || "";
  const sectionName = report.section_name || courseObj.section_name || "";
  const instructorLine =
    (report.instructor_names && report.instructor_names.length > 0
      ? report.instructor_names.join(", ")
      : options.instructorName) || "";
  const courseCode = (options.courseCode || "").trim();

  const sessions = resolveSessionsForExport(report, options);
  const students = sortStudentsByRegNo(report.students || []);
  const threshold = Number(report.threshold || 75);

  const wb = new Workbook();
  wb.creator = `${institutionName} · Quorum`;
  wb.created = new Date();

  const sheetTitle = options.singleSessionId ? "Session Roll-Call" : "Attendance Report";
  const ws = wb.addWorksheet(sheetTitle, {
    pageSetup: {
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 9,
      margins: { left: 0.5, right: 0.5, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 },
    },
    headerFooter: {
      oddFooter: `&L&"Calibri,Italic"&8${institutionName} — Quorum&C&8Page &P of &N&R&8${fmtDateTime()}`,
    },
  });

  const cols = [
    { key: "a", width: 5 },
    { key: "b", width: 22 },
    { key: "n", width: 26 },
  ];
  sessions.forEach(() => cols.push({ width: 10 }));
  cols.push({ width: 10 }, { width: 12 }, { width: 12 });
  ws.columns = cols;

  const totalCols = cols.length;
  const layoutCols = Math.max(totalCols, 6);

  /* Row 1: Institution & Report Title Banner */
  ws.getRow(1).height = 38;
  ws.mergeCells(1, 1, 1, layoutCols);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = `${institutionName.toUpperCase()} — ATTENDANCE REPORT`;
  applyStyle(titleCell, {
    f: fill(SLATE_DARK),
    fnt: font({ hex: WHITE, sz: 15, bold: true }),
    aln: align("center", "middle"),
    brdr: thickBorder,
  });

  /* Build non-empty metadata pairs dynamically (no blank placeholder lines) */
  const metaItems = [
    { l: "Course: ", v: courseCode ? `${courseCode} · ${report.course_name || ""}` : report.course_name || "—" },
    ...(departmentName ? [{ l: "Department: ", v: departmentName }] : []),
    ...(semesterName ? [{ l: "Semester: ", v: semesterName }] : []),
    ...(sectionName ? [{ l: "Section: ", v: sectionName }] : []),
    ...(instructorLine ? [{ l: "Instructor: ", v: instructorLine }] : []),
    { l: "Sessions Included: ", v: String(sessions.length) },
    { l: "Report Date: ", v: fmtDate(new Date()) },
    { l: "Threshold: ", v: `${threshold}%` },
  ];

  // Pair items 2-per-row cleanly across layoutCols
  const half = Math.floor(layoutCols / 2);
  let r = 2;
  for (let i = 0; i < metaItems.length; i += 2) {
    ws.getRow(r).height = 19;
    const bg = fill(r % 2 === 0 ? LGRAY : WHITE);

    const left = metaItems[i];
    if (half > 1) ws.mergeCells(r, 1, r, half);
    const leftCell = ws.getCell(r, 1);
    leftCell.fill = bg;
    leftCell.border = thinBorder;
    leftCell.alignment = align("left", "middle");
    leftCell.value = {
      richText: [
        { font: { bold: true, color: { argb: `FF${INDIGO}` }, size: 10, name: "Calibri" }, text: left.l },
        { font: { color: { argb: `FF${DARK}` }, size: 10, name: "Calibri" }, text: left.v },
      ],
    };

    const right = metaItems[i + 1];
    if (half + 1 < layoutCols) ws.mergeCells(r, half + 1, r, layoutCols);
    const rightCell = ws.getCell(r, half + 1);
    rightCell.fill = bg;
    rightCell.border = thinBorder;
    rightCell.alignment = align("left", "middle");
    if (right) {
      rightCell.value = {
        richText: [
          { font: { bold: true, color: { argb: `FF${INDIGO}` }, size: 10, name: "Calibri" }, text: right.l },
          { font: { color: { argb: `FF${DARK}` }, size: 10, name: "Calibri" }, text: right.v },
        ],
      };
    }
    r++;
  }

  /* Spacer */
  ws.getRow(r).height = 8;
  ws.mergeCells(r, 1, r, layoutCols);
  ws.getCell(r, 1).fill = fill(LGRAY);
  r++;

  /* Table Headers */
  ws.getRow(r).height = 32;
  const hCells = ["#", "Registration No.", "Name"];
  sessions.forEach((s, si) => hCells.push(`S-${s.session_number ?? si + 1}\n${fmtShortDate(s.start_time)}`));
  hCells.push("Total", "Attend %", "Status");

  hCells.forEach((h, ci) => {
    const c = ws.getCell(r, ci + 1);
    c.value = h;
    applyStyle(c, {
      f: fill(INDIGO),
      fnt: font({ hex: WHITE, sz: 10, bold: true }),
      aln: align("center", "middle", true),
      brdr: thickBorder,
    });
  });

  const dataStartRow = r;
  ws.autoFilter = { from: { row: r, column: 1 }, to: { row: r, column: totalCols } };
  r++;

  const fullMatrixExport = !options.singleSessionId;
  const sanitizeSpreadsheetCell = (val) => {
    const str = String(val ?? "");
    return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  };

  let pctSum = 0;
  students.forEach((s, idx) => {
    ws.getRow(r).height = 18;
    const attended = sessions.filter((sess) => s.sessions?.[String(sess.id)] === true).length;
    const rawPct = sessions.length > 0 ? (attended / sessions.length) * 100 : 0;
    const isCleared = Boolean(fullMatrixExport && s.is_cleared && rawPct < threshold);
    const pct = isCleared ? threshold : rawPct;
    pctSum += pct;
    const isClear = isCleared || pct >= threshold;
    const statusLabel = isCleared
      ? `Cleared (Actual: ${rawPct.toFixed(1)}%)`
      : isClear
      ? "Clear"
      : "Short";

    const cNum = ws.getCell(r, 1);
    cNum.value = idx + 1;
    applyStyle(cNum, { f: fill(WHITE), fnt: font({ hex: DARK, sz: 10 }), aln: align("center", "middle"), brdr: thinBorder });

    const cReg = ws.getCell(r, 2);
    cReg.value = sanitizeSpreadsheetCell(getStudentRegNo(s));
    applyStyle(cReg, { f: fill(WHITE), fnt: font({ hex: DARK, sz: 10 }), aln: align("left", "middle"), brdr: thinBorder });

    const cName = ws.getCell(r, 3);
    cName.value = sanitizeSpreadsheetCell(s.full_name || getStudentRegNo(s));
    applyStyle(cName, { f: fill(WHITE), fnt: font({ hex: DARK, sz: 10 }), aln: align("left", "middle"), brdr: thinBorder });

    let colIdx = 4;
    sessions.forEach((sess) => {
      const present = s.sessions?.[String(sess.id)] === true;
      const c = ws.getCell(r, colIdx++);
      c.value = present ? "P" : "A";
      applyStyle(c, {
        f: fill(present ? PFILL : ABFILL),
        fnt: font({ hex: present ? PTEXT : ABTEXT, sz: 10, bold: true }),
        aln: align("center", "middle"),
        brdr: thinBorder,
      });
    });

    const cTot = ws.getCell(r, colIdx++);
    cTot.value = `${attended}/${sessions.length}`;
    applyStyle(cTot, {
      f: fill(isClear ? GFILL : RFILL),
      fnt: font({ hex: isClear ? GREEN : RED, sz: 10, bold: true }),
      aln: align("center", "middle"),
      brdr: thinBorder,
    });

    const cPct = ws.getCell(r, colIdx++);
    cPct.value = `${pct.toFixed(1)}%`;
    applyStyle(cPct, {
      f: fill(isClear ? GFILL : RFILL),
      fnt: font({ hex: isClear ? GREEN : RED, sz: 10, bold: true }),
      aln: align("center", "middle"),
      brdr: thinBorder,
    });

    const cStat = ws.getCell(r, colIdx++);
    cStat.value = statusLabel;
    applyStyle(cStat, {
      f: fill(isClear ? GFILL : RFILL),
      fnt: font({ hex: isClear ? GREEN : RED, sz: 10, bold: true }),
      aln: align("center", "middle"),
      brdr: thinBorder,
    });

    r++;
  });

  /* Outer thick border around data table */
  for (let row = dataStartRow; row < r; row++) {
    for (let c = 1; c <= totalCols; c++) {
      const cell = ws.getCell(row, c);
      cell.border = {
        ...cell.border,
        top: row === dataStartRow ? { style: "medium", color: { argb: `FF${SLATE_DARK}` } } : cell.border?.top,
        bottom: row === r - 1 ? { style: "medium", color: { argb: `FF${SLATE_DARK}` } } : cell.border?.bottom,
        left: c === 1 ? { style: "medium", color: { argb: `FF${SLATE_DARK}` } } : cell.border?.left,
        right: c === totalCols ? { style: "medium", color: { argb: `FF${SLATE_DARK}` } } : cell.border?.right,
      };
    }
  }

  /* Class Average summary row */
  ws.getRow(r).height = 22;
  ws.mergeCells(r, 1, r, 3 + sessions.length);
  const avgLabel = ws.getCell(r, 1);
  avgLabel.value = "Class Average";
  applyStyle(avgLabel, {
    f: fill(ACCENT),
    fnt: font({ hex: WHITE, sz: 11, bold: true }),
    aln: align("right", "middle"),
    brdr: thickBorder,
  });

  const avgPctVal = students.length > 0 ? pctSum / students.length : 0;
  const avgPctCell = ws.getCell(r, totalCols - 1);
  avgPctCell.value = `${avgPctVal.toFixed(1)}%`;
  applyStyle(avgPctCell, {
    f: fill(ACCENT),
    fnt: font({ hex: WHITE, sz: 11, bold: true }),
    aln: align("center", "middle"),
    brdr: thickBorder,
  });

  const avgStatCell = ws.getCell(r, totalCols);
  avgStatCell.value = "";
  applyStyle(avgStatCell, { f: fill(ACCENT), brdr: thickBorder });

  ws.views = [{ state: "frozen", xSplit: 3, ySplit: dataStartRow, topLeftCell: `D${dataStartRow + 1}` }];

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  const safeName = (report.course_name || `course_${activeCourseId}`).replace(/[^a-z0-9]/gi, "_").toLowerCase();
  const dateTag = new Date().toISOString().slice(0, 10);

  anchor.href = url;
  anchor.download = `Attendance_${safeName}_${dateTag}.xlsx`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

/**
 * Clean RFC-4180 CSV export using exact same sorting and registration numbers.
 */
export function exportAttendanceCsv(report, activeCourseId, options = {}) {
  const sessions = resolveSessionsForExport(report, options);
  const students = sortStudentsByRegNo(report.students || []);
  const threshold = Number(report.threshold || 75);

  const escapeCsv = (val) => {
    let str = String(val ?? "");
    if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
    if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
  };
  const fullMatrixExport = !options.singleSessionId;

  const headers = [
    "#",
    "Registration No.",
    "Name",
    "Email",
    ...sessions.map((s, idx) => `S-${s.session_number ?? idx + 1} (${fmtShortDate(s.start_time)})`),
    "Attended",
    "Total Sessions",
    "Attendance %",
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
        attended,
        sessions.length,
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
  const safeName = (report.course_name || `course_${activeCourseId}`).replace(/[^a-z0-9]/gi, "_").toLowerCase();
  const dateTag = new Date().toISOString().slice(0, 10);
  anchor.href = url;
  anchor.download = `Attendance_${safeName}_${dateTag}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
