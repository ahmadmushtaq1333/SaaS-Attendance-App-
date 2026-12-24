/**
 * exportPdf.js
 * Formal university-register A4 Landscape PDF generator.
 * - Typography: Classic Times New Roman ("times") with strong bold hierarchy
 * - Density: ~50 students per A4 Landscape page (1 page for <=50, 2 pages for 51–100+)
 * - Admin Batch Summary: Banner + 6-cell header; # | Reg. No. | Name | [Sec] | Subject %... | Short Subj.
 * - Individual Subject (Admin & Teacher): Banner + 6-cell header (Course Code, Course Name, Dept, Sem, Sec, Instructor);
 *   detailed columns (# | Reg. No. | Name | sessions | Total | Attend % | Status).
 * - Teacher session headers show dates only (e.g. "14\nSep").
 * - Footer: Page X / Y only.
 */
import { getStudentRegNo, sortStudentsByRegNo } from "./studentSort";
import {
  formatCompactDayMonth,
  formatStackedDayMonth,
  sanitizeExportFilename,
  splitCourseCodeAndName,
} from "./exportHelpers";

const FONT = "times";

const COLORS = {
  slateDark: [15, 23, 42],
  headerBg: [30, 41, 59],
  avgBg: [30, 58, 138],
  lgray: [241, 245, 249],
  zebra: [248, 250, 252],
  border: [148, 163, 184],
  white: [255, 255, 255],
  dark: [15, 23, 42],
  muted: [71, 85, 105],
  pFill: [230, 246, 236],
  pText: [20, 83, 45],
  abFill: [253, 236, 236],
  abText: [153, 27, 27],
  gFill: [209, 250, 229],
  gText: [6, 95, 70],
  rFill: [254, 226, 226],
  rText: [153, 27, 27],
  nFill: [248, 250, 252],
  nText: [100, 116, 139],
};

// A4 Landscape = 297mm × 210mm -> usable width = 289mm
const MARGIN_X = 4;
const MARGIN_TOP_FIRST = 4;
const MARGIN_TOP_NEXT = 4.5;
const MARGIN_BOTTOM = 5.5;

/**
 * Draws the formal institutional banner + exact 6-cell (3 rows × 2 cols) metadata grid on Page 1 only.
 */
function drawBannerAndSixCells(doc, bannerTitle, items) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - MARGIN_X * 2;

  /* Banner */
  doc.setFillColor(...COLORS.slateDark);
  doc.rect(MARGIN_X, MARGIN_TOP_FIRST, contentWidth, 6.8, "F");
  doc.setTextColor(...COLORS.white);
  doc.setFont(FONT, "bold");
  doc.setFontSize(10.5);
  doc.text(bannerTitle, pageWidth / 2, MARGIN_TOP_FIRST + 4.8, { align: "center" });

  /* 3 rows × 2 cols = 6 cells */
  let y = MARGIN_TOP_FIRST + 6.8;
  const halfW = contentWidth / 2;
  const rowH = 4.2;

  for (let i = 0; i < 6; i += 2) {
    const bg = (i / 2) % 2 === 0 ? COLORS.lgray : COLORS.white;
    doc.setFillColor(...bg);
    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.18);
    doc.rect(MARGIN_X, y, halfW, rowH, "FD");
    doc.rect(MARGIN_X + halfW, y, halfW, rowH, "FD");

    const drawPair = (item, x) => {
      if (!item) return;
      doc.setFont(FONT, "bold");
      doc.setFontSize(7.4);
      doc.setTextColor(...COLORS.headerBg);
      doc.text(item.l, x + 2, y + 3.0);
      const labelW = doc.getTextWidth(item.l);

      doc.setFont(FONT, item.boldValue ? "bold" : "normal");
      doc.setTextColor(...COLORS.dark);
      const maxValW = Math.max(10, halfW - labelW - 4);
      const clipped = doc.splitTextToSize(String(item.v ?? ""), maxValW)[0] || "";
      doc.text(clipped, x + 2 + labelW, y + 3.0);
    };

    drawPair(items[i], MARGIN_X);
    drawPair(items[i + 1], MARGIN_X + halfW);
    y += rowH;
  }

  return y + 0.8;
}

/**
 * Footer = Page X / Y only (Times New Roman).
 */
function drawPageNumberFooters(doc) {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const y = pageHeight - 2.6;

  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont(FONT, "bold");
    doc.setFontSize(6.8);
    doc.setTextColor(...COLORS.muted);
    doc.text(`Page ${p} / ${totalPages}`, pageWidth / 2, y, { align: "center" });
  }
}

function resolveSessionsForExport(report, { singleSessionId = null } = {}) {
  const all = report.session_list || [];
  if (singleSessionId) {
    return all.filter((s) => String(s.id) === String(singleSessionId));
  }
  return all;
}

/**
 * Tuned so ~50 students fit cleanly on a single A4 Landscape page
 * (~3.35mm per row) with crisp readable Times New Roman typography.
 */
function computeMatrixLayout(sessionCount) {
  const usableW = 297 - MARGIN_X * 2; // 289mm
  const numW = 5.5;
  const regW = sessionCount > 32 ? 18 : 20.5;
  const nameW = sessionCount > 32 ? 27 : sessionCount > 20 ? 32 : 38;
  const totW = 9;
  const pctW = 9.5;
  const statW = sessionCount > 32 ? 12 : 16;

  const fixedW = numW + regW + nameW + totW + pctW + statW;
  const sessAvailW = Math.max(20, usableW - fixedW);
  const perSessW = sessionCount > 0 ? sessAvailW / sessionCount : 0;

  const manyCols = sessionCount > 32;
  const midCols = sessionCount > 20;
  const fontSize = manyCols ? 5.2 : midCols ? 5.8 : 6.4;
  const headFontSize = manyCols ? 4.8 : midCols ? 5.4 : 6.2;

  return {
    numW,
    regW,
    nameW,
    totW,
    pctW,
    statW,
    perSessW,
    fontSize,
    headFontSize,
    vPad: 0.34, // -> ~3.35mm total row height => ~50 students per page
    hPad: manyCols ? 0.25 : midCols ? 0.45 : 0.75,
  };
}

/**
 * Renders a detailed single-course attendance matrix (~50 students per A4 Landscape page).
 */
function appendCourseAttendancePdfSection(doc, autoTable, report, options = {}) {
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
  const fullMatrixExport = !options.singleSessionId;

  const metaItems = [
    { l: "Course Code: ", v: courseCode, boldValue: true },
    { l: "Course Name: ", v: courseName, boldValue: true },
    { l: "Department: ", v: departmentName },
    { l: "Semester: ", v: semesterName },
    { l: "Section: ", v: sectionName },
    { l: "Instructor: ", v: instructorLine, boldValue: true },
  ];

  const tableStartY = drawBannerAndSixCells(
    doc,
    `${institutionName.toUpperCase()} — ATTENDANCE REPORT`,
    metaItems
  );
  const L = computeMatrixLayout(sessions.length);

  const headRow = [
    "#",
    "Reg. No.",
    "Name",
    ...sessions.map((s, si) => {
      if (dateOnlyHeaders) {
        return formatStackedDayMonth(s.start_time) || "—";
      }
      const n = s.session_number ?? si + 1;
      const dm = formatCompactDayMonth(s.start_time);
      return dm ? `S-${n}\n${dm}` : `S-${n}`;
    }),
    "Total",
    "Attend %",
    "Status",
  ];

  let pctSum = 0;
  const rowStates = [];

  const bodyRows = students.map((st, idx) => {
    const attended = sessions.filter((sess) => st.sessions?.[String(sess.id)] === true).length;
    const rawPct = sessions.length > 0 ? (attended / sessions.length) * 100 : 0;
    const isCleared = Boolean(fullMatrixExport && st.is_cleared && rawPct < threshold);
    const pct = isCleared ? threshold : rawPct;
    pctSum += pct;
    const isClear = isCleared || pct >= threshold;
    const statusLabel =
      sessions.length === 0
        ? "N/A"
        : isCleared
        ? `Clr (${rawPct.toFixed(1)}%)`
        : isClear
        ? "Clear"
        : "Short";

    rowStates.push({ isNA: sessions.length === 0, isClear });

    return [
      idx + 1,
      getStudentRegNo(st),
      st.full_name || getStudentRegNo(st),
      ...sessions.map((sess) => (st.sessions?.[String(sess.id)] === true ? "P" : "A")),
      `${attended}/${sessions.length}`,
      sessions.length > 0 ? `${pct.toFixed(1)}%` : "N/A",
      statusLabel,
    ];
  });

  const avgPctVal = students.length > 0 && sessions.length > 0 ? pctSum / students.length : 0;
  const sessStartIdx = 3;
  const totalColIdx = 3 + sessions.length;
  const pctColIdx = totalColIdx + 1;
  const statusColIdx = totalColIdx + 2;

  const footRow = [
    {
      content: "Class Average",
      colSpan: 3 + sessions.length + 1,
      styles: { halign: "right", fontStyle: "bold" },
    },
    {
      content: sessions.length > 0 ? `${avgPctVal.toFixed(1)}%` : "N/A",
      styles: { halign: "center", fontStyle: "bold" },
    },
    { content: "" },
  ];

  const columnStyles = {
    0: { halign: "center", cellWidth: L.numW },
    1: { halign: "left", cellWidth: L.regW, fontStyle: "bold" },
    2: { halign: "left", cellWidth: L.nameW, fontStyle: "bold" },
    [totalColIdx]: { halign: "center", cellWidth: L.totW },
    [pctColIdx]: { halign: "center", cellWidth: L.pctW },
    [statusColIdx]: { halign: "center", cellWidth: L.statW },
  };
  sessions.forEach((_, si) => {
    columnStyles[sessStartIdx + si] = { halign: "center", cellWidth: L.perSessW };
  });

  autoTable(doc, {
    startY: tableStartY,
    margin: { left: MARGIN_X, right: MARGIN_X, top: MARGIN_TOP_NEXT, bottom: MARGIN_BOTTOM },
    tableWidth: 297 - MARGIN_X * 2,
    head: [headRow],
    body:
      bodyRows.length > 0
        ? bodyRows
        : [[{ content: "No students enrolled.", colSpan: headRow.length, styles: { halign: "center", textColor: COLORS.muted } }]],
    foot: students.length > 0 ? [footRow] : undefined,
    showFoot: "lastPage",
    theme: "grid",
    rowPageBreak: "avoid",
    styles: {
      font: FONT,
      fontSize: L.fontSize,
      cellPadding: { top: L.vPad, bottom: L.vPad, left: L.hPad, right: L.hPad },
      lineColor: COLORS.border,
      lineWidth: 0.14,
      textColor: COLORS.dark,
      valign: "middle",
      overflow: "ellipsize",
      minCellHeight: 3.15,
    },
    headStyles: {
      font: FONT,
      fillColor: COLORS.headerBg,
      textColor: COLORS.white,
      fontStyle: "bold",
      halign: "center",
      fontSize: L.headFontSize,
      cellPadding: { top: 0.75, bottom: 0.75, left: 0.15, right: 0.15 },
    },
    footStyles: {
      font: FONT,
      fillColor: COLORS.avgBg,
      textColor: COLORS.white,
      fontStyle: "bold",
      fontSize: 6.4,
      cellPadding: { top: 0.85, bottom: 0.85, left: 0.8, right: 0.8 },
    },
    columnStyles,
    didParseCell: (data) => {
      if (data.section !== "body" || students.length === 0) return;
      const col = data.column.index;
      const stState = rowStates[data.row.index];
      if (!stState) return;

      if (col < 3) {
        data.cell.styles.fillColor = data.row.index % 2 === 1 ? COLORS.zebra : COLORS.white;
        if (col === 0) {
          data.cell.styles.textColor = COLORS.muted;
          data.cell.styles.fontStyle = "normal";
        } else {
          data.cell.styles.fontStyle = "bold";
          data.cell.styles.textColor = COLORS.dark;
        }
      } else if (col >= sessStartIdx && col < totalColIdx) {
        const isPresent = data.cell.raw === "P";
        data.cell.styles.fillColor = isPresent ? COLORS.pFill : COLORS.abFill;
        data.cell.styles.textColor = isPresent ? COLORS.pText : COLORS.abText;
        data.cell.styles.fontStyle = "bold";
      } else if (col >= totalColIdx && col <= statusColIdx) {
        data.cell.styles.fillColor = stState.isNA
          ? COLORS.nFill
          : stState.isClear
          ? COLORS.gFill
          : COLORS.rFill;
        data.cell.styles.textColor = stState.isNA
          ? COLORS.nText
          : stState.isClear
          ? COLORS.gText
          : COLORS.rText;
        data.cell.styles.fontStyle = "bold";
      }
    },
  });
}

/**
 * Exports a single-course attendance matrix directly as an A4 Landscape PDF (~50 students/page).
 */
export async function exportAttendancePdf(report, courses = [], activeCourseId = null, options = {}) {
  const [{ jsPDF }, autoTableModule] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const autoTable = autoTableModule.default || autoTableModule;

  const courseObj = courses.find((c) => String(c.id) === String(activeCourseId)) || {};
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  appendCourseAttendancePdfSection(doc, autoTable, report, {
    ...options,
    courseObj,
    dateOnlyHeaders: options.dateOnlyHeaders ?? true,
  });
  drawPageNumberFooters(doc);

  const safeName = sanitizeExportFilename(report.course_name || `course_${activeCourseId}`, "course");
  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`Attendance_${safeName}_${dateTag}.pdf`);
}

/**
 * Exports Admin Batch Summary (~50 students/page) followed by detailed P/A registers per subject.
 */
export async function exportBatchAttendancePdf(batchReport) {
  const [{ jsPDF }, autoTableModule] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const autoTable = autoTableModule.default || autoTableModule;

  const institutionName = batchReport.institution_name || "Quorum Academic";
  const departmentName = batchReport.department_name || "—";
  const semesterName = batchReport.semester_name || "—";
  const sectionName = batchReport.section_name || "All Sections";
  const isMultiSection = batchReport.scope_mode === "semester";
  const threshold = Number(batchReport.threshold || 75);
  const subjects = batchReport.subjects || [];
  const students = sortStudentsByRegNo(batchReport.students || []);

  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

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

  const tableStartY = drawBannerAndSixCells(
    doc,
    `${institutionName.toUpperCase()} — BATCH ATTENDANCE SUMMARY`,
    metaItems
  );

  const leadCount = isMultiSection ? 4 : 3;
  const headRow = [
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

  const cellStates = [];
  const bodyRows = students.map((st, idx) => {
    const subjStates = [];
    const subjCells = subjects.map((sub) => {
      const entry = st.subjects?.[String(sub.course_id)];
      if (!entry || !entry.enrolled) {
        subjStates.push("none");
        return "—";
      }
      if (entry.total_sessions === 0) {
        subjStates.push("na");
        return "N/A";
      }
      const pct = Number(entry.attendance_percentage ?? 0);
      const isClear = Boolean(entry.is_cleared) || pct >= threshold;
      subjStates.push(isClear ? "clear" : "short");
      return `${pct.toFixed(1)}%${entry.is_cleared ? "*" : ""}`;
    });

    const isNA = st.overall_status === "N/A";
    const shortCount = st.subjects_below_threshold ?? 0;
    cellStates.push({
      subjStates,
      shortState: isNA ? "na" : shortCount === 0 ? "clear" : "short",
    });

    return [
      idx + 1,
      getStudentRegNo(st),
      st.full_name || getStudentRegNo(st),
      ...(isMultiSection ? [st.section_name || "—"] : []),
      ...subjCells,
      isNA ? "—" : shortCount,
    ];
  });

  const footRow = [
    { content: "Class Average", colSpan: leadCount, styles: { halign: "right", fontStyle: "bold" } },
    ...subjects.map((sub) => ({
      content: sub.total_sessions > 0 ? `${Number(sub.average_percentage ?? 0).toFixed(1)}%` : "N/A",
      styles: { halign: "center", fontStyle: "bold" },
    })),
    {
      content: `${batchReport.students_with_short_attendance ?? 0} std`,
      styles: { halign: "center", fontStyle: "bold" },
    },
  ];

  const usableW = 297 - MARGIN_X * 2;
  const fixedW = 5.5 + 22 + 34 + (isMultiSection ? 13 : 0) + 15;
  const subjW = subjects.length > 0 ? Math.max(12, (usableW - fixedW) / subjects.length) : 20;
  const shortColIdx = leadCount + subjects.length;

  const columnStyles = {
    0: { halign: "center", cellWidth: 5.5 },
    1: { halign: "left", cellWidth: 22, fontStyle: "bold" },
    2: { halign: "left", cellWidth: 34, fontStyle: "bold" },
    ...(isMultiSection ? { 3: { halign: "center", cellWidth: 13 } } : {}),
    [shortColIdx]: { halign: "center", cellWidth: 15 },
  };
  subjects.forEach((_, si) => {
    columnStyles[leadCount + si] = { halign: "center", cellWidth: subjW };
  });

  autoTable(doc, {
    startY: tableStartY,
    margin: { left: MARGIN_X, right: MARGIN_X, top: MARGIN_TOP_NEXT, bottom: MARGIN_BOTTOM },
    tableWidth: usableW,
    head: [headRow],
    body:
      bodyRows.length > 0
        ? bodyRows
        : [[{ content: "No students found.", colSpan: headRow.length, styles: { halign: "center", textColor: COLORS.muted } }]],
    foot: students.length > 0 ? [footRow] : undefined,
    showFoot: "lastPage",
    theme: "grid",
    rowPageBreak: "avoid",
    styles: {
      font: FONT,
      fontSize: subjects.length > 8 ? 5.8 : 6.4,
      cellPadding: { top: 0.34, bottom: 0.34, left: 0.65, right: 0.65 },
      lineColor: COLORS.border,
      lineWidth: 0.14,
      textColor: COLORS.dark,
      valign: "middle",
      overflow: "ellipsize",
      minCellHeight: 3.15,
    },
    headStyles: {
      font: FONT,
      fillColor: COLORS.headerBg,
      textColor: COLORS.white,
      fontStyle: "bold",
      halign: "center",
      fontSize: subjects.length > 8 ? 5.8 : 6.6,
      cellPadding: { top: 1, bottom: 1, left: 0.45, right: 0.45 },
    },
    footStyles: {
      font: FONT,
      fillColor: COLORS.avgBg,
      textColor: COLORS.white,
      fontStyle: "bold",
      fontSize: 6.6,
      cellPadding: { top: 0.85, bottom: 0.85, left: 0.65, right: 0.65 },
    },
    columnStyles,
    didParseCell: (data) => {
      if (data.section !== "body" || students.length === 0) return;
      const col = data.column.index;
      const state = cellStates[data.row.index];
      if (!state) return;

      if (col < leadCount) {
        data.cell.styles.fillColor = data.row.index % 2 === 1 ? COLORS.zebra : COLORS.white;
        if (col === 0) {
          data.cell.styles.textColor = COLORS.muted;
          data.cell.styles.fontStyle = "normal";
        } else if (col === 1 || col === 2) {
          data.cell.styles.fontStyle = "bold";
          data.cell.styles.textColor = COLORS.dark;
        }
      } else if (col >= leadCount && col < shortColIdx) {
        const s = state.subjStates[col - leadCount];
        if (s === "clear") {
          data.cell.styles.fillColor = COLORS.pFill;
          data.cell.styles.textColor = COLORS.pText;
          data.cell.styles.fontStyle = "bold";
        } else if (s === "short") {
          data.cell.styles.fillColor = COLORS.abFill;
          data.cell.styles.textColor = COLORS.abText;
          data.cell.styles.fontStyle = "bold";
        } else {
          data.cell.styles.fillColor = COLORS.nFill;
          data.cell.styles.textColor = COLORS.nText;
        }
      } else if (col === shortColIdx) {
        const ov = state.shortState;
        data.cell.styles.fillColor =
          ov === "clear" ? COLORS.gFill : ov === "short" ? COLORS.rFill : COLORS.nFill;
        data.cell.styles.textColor =
          ov === "clear" ? COLORS.gText : ov === "short" ? COLORS.rText : COLORS.nText;
        data.cell.styles.fontStyle = "bold";
      }
    },
  });

  /* Append detailed full P/A register for every subject */
  subjects.forEach((sub) => {
    doc.addPage("a4", "landscape");
    appendCourseAttendancePdfSection(doc, autoTable, sub, { dateOnlyHeaders: false });
  });

  drawPageNumberFooters(doc);

  const scopeLabel = [semesterName, sectionName].filter(Boolean).join("_");
  const safeScope = sanitizeExportFilename(scopeLabel || "batch", "batch");
  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`Batch_Attendance_${safeScope}_${dateTag}.pdf`);
}
