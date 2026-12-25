import { useState, useEffect, useCallback, useMemo } from "react";
import API from "../../services/api";
import {
  BarChart3,
  FileSpreadsheet,
  FileDown,
  AlertTriangle,
  CheckCircle2,
  Users,
  Layers,
  BookOpen,
  RotateCcw,
} from "lucide-react";
import { exportAttendanceExcel, exportBatchAttendanceExcel } from "../../utils/exportExcel";
import { exportAttendancePdf, exportBatchAttendancePdf } from "../../utils/exportPdf";
import { getStudentRegNo, sortStudentsByRegNo } from "../../utils/studentSort";
import { SkeletonTable } from "../ui/Skeleton";
import { FadeSwitch } from "../ui/AnimatedPresence";
import { useToast } from "../ui/ToastProvider";

export default function AdminReportsPanel({ externalSearch = "" }) {
  const toast = useToast();
  const [mode, setMode] = useState("course"); // "course" | "batch"

  // Single-course report state
  const [courses, setCourses] = useState([]);
  const [selectedCourseId, setSelectedCourseId] = useState("");
  const [courseScope, setCourseScope] = useState("active"); // "active" | "archived"
  const [report, setReport] = useState(null);
  const [loadingCourses, setLoadingCourses] = useState(true);
  const [loadingReport, setLoadingReport] = useState(false);
  const [exportingSingle, setExportingSingle] = useState(null); // null | "excel" | "pdf"

  // Batch / Class multi-subject report state
  const [institutions, setInstitutions] = useState([]);
  const [selectedInstId, setSelectedInstId] = useState("");
  const [departments, setDepartments] = useState([]);
  const [selectedDeptId, setSelectedDeptId] = useState("");
  const [semesters, setSemesters] = useState([]);
  const [selectedSemId, setSelectedSemId] = useState("");
  const [sections, setSections] = useState([]);
  const [selectedSecId, setSelectedSecId] = useState("ALL"); // "ALL" | section id
  const [batchDateFrom, setBatchDateFrom] = useState("");
  const [batchDateTo, setBatchDateTo] = useState("");
  const [batchIncludeArchived, setBatchIncludeArchived] = useState(false);
  const [batchReport, setBatchReport] = useState(null);
  const [loadingHierarchy, setLoadingHierarchy] = useState(false);
  const [loadingBatch, setLoadingBatch] = useState(false);
  const [exportingBatch, setExportingBatch] = useState(null); // null | "excel" | "pdf"

  // Load courses for Single Course mode
  useEffect(() => {
    const loadCourses = async () => {
      setLoadingCourses(true);
      try {
        const res = await API.get("/admin/courses/?compact=true");
        const data = res.data.results || res.data || [];
        setCourses(data);
        if (data.length > 0) setSelectedCourseId(String(data[0].id));
      } catch {
        toast.error("Failed to load courses for reporting.");
      } finally {
        setLoadingCourses(false);
      }
    };
    loadCourses();
  }, [toast]);

  const fetchReport = useCallback(async () => {
    if (!selectedCourseId) return;
    setLoadingReport(true);
    try {
      const qs = courseScope === "archived" ? "?scope=archived" : "";
      const res = await API.get(`/reports/course/${selectedCourseId}/${qs}`);
      setReport(res.data);
    } catch {
      toast.error("Failed to load attendance report.");
      setReport(null);
    } finally {
      setLoadingReport(false);
    }
  }, [selectedCourseId, courseScope, toast]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  // Load Institutions when switching to Batch mode (once)
  useEffect(() => {
    if (mode !== "batch" || institutions.length > 0) return;
    const loadInsts = async () => {
      setLoadingHierarchy(true);
      try {
        const res = await API.get("/admin/institutions/");
        const list = res.data.results || res.data || [];
        setInstitutions(list);
        if (list.length > 0) setSelectedInstId(String(list[0].id));
      } catch {
        toast.error("Failed to load institutions.");
      } finally {
        setLoadingHierarchy(false);
      }
    };
    loadInsts();
  }, [mode, institutions.length, toast]);

  // Load Departments when Institution changes
  useEffect(() => {
    if (mode !== "batch" || !selectedInstId) return;
    let cancelled = false;
    const loadDepts = async () => {
      setDepartments([]);
      setSelectedDeptId("");
      setSemesters([]);
      setSelectedSemId("");
      setSections([]);
      setSelectedSecId("ALL");
      setBatchReport(null);
      try {
        const res = await API.get(`/admin/departments/?institution=${selectedInstId}`);
        if (cancelled) return;
        const list = res.data.results || res.data || [];
        setDepartments(list);
        if (list.length > 0) setSelectedDeptId(String(list[0].id));
      } catch {
        if (!cancelled) toast.error("Failed to load departments.");
      }
    };
    loadDepts();
    return () => {
      cancelled = true;
    };
  }, [mode, selectedInstId, toast]);

  // Load Semesters when Department changes
  useEffect(() => {
    if (mode !== "batch" || !selectedDeptId) return;
    let cancelled = false;
    const loadSems = async () => {
      setSemesters([]);
      setSelectedSemId("");
      setSections([]);
      setSelectedSecId("ALL");
      setBatchReport(null);
      try {
        const res = await API.get(`/admin/semesters/?department=${selectedDeptId}`);
        if (cancelled) return;
        const list = res.data.results || res.data || [];
        setSemesters(list);
        if (list.length > 0) setSelectedSemId(String(list[0].id));
      } catch {
        if (!cancelled) toast.error("Failed to load semesters.");
      }
    };
    loadSems();
    return () => {
      cancelled = true;
    };
  }, [mode, selectedDeptId, toast]);

  // Load Sections when Semester changes
  useEffect(() => {
    if (mode !== "batch" || !selectedSemId) return;
    let cancelled = false;
    const loadSecs = async () => {
      setSections([]);
      setSelectedSecId("ALL");
      try {
        const res = await API.get(`/admin/sections/?semester=${selectedSemId}`);
        if (cancelled) return;
        const list = res.data.results || res.data || [];
        setSections(list);
        setSelectedSecId(list.length === 1 ? String(list[0].id) : "ALL");
      } catch {
        if (!cancelled) toast.error("Failed to load sections.");
      }
    };
    loadSecs();
    return () => {
      cancelled = true;
    };
  }, [mode, selectedSemId, toast]);

  // Fetch Batch Report whenever Semester / Section / Date Range changes
  const fetchBatchReport = useCallback(async () => {
    if (mode !== "batch" || !selectedSemId) {
      setBatchReport(null);
      return;
    }
    setLoadingBatch(true);
    try {
      const params = new URLSearchParams();
      if (selectedSecId && selectedSecId !== "ALL") {
        params.set("section_id", selectedSecId);
      } else {
        params.set("semester_id", selectedSemId);
      }
      if (batchDateFrom) params.set("date_from", batchDateFrom);
      if (batchDateTo) params.set("date_to", batchDateTo);
      if (batchIncludeArchived) params.set("include_archived", "1");

      const res = await API.get(`/reports/admin/batch/?${params.toString()}`);
      setBatchReport(res.data);
    } catch (err) {
      const msg = err?.response?.data?.error || "Failed to load batch attendance report.";
      toast.error(msg);
      setBatchReport(null);
    } finally {
      setLoadingBatch(false);
    }
  }, [mode, selectedSemId, selectedSecId, batchDateFrom, batchDateTo, batchIncludeArchived, toast]);

  useEffect(() => {
    fetchBatchReport();
  }, [fetchBatchReport]);

  // Single-course exports
  const handleExportSingleExcel = async () => {
    if (!report) return;
    setExportingSingle("excel");
    try {
      await exportAttendanceExcel(report, courses, selectedCourseId);
      toast.success("Excel report downloaded.");
    } catch (err) {
      toast.error("Export failed: " + (err?.message || "Unknown error"));
    } finally {
      setExportingSingle(null);
    }
  };

  const handleExportSinglePdf = async () => {
    if (!report) return;
    setExportingSingle("pdf");
    try {
      await exportAttendancePdf(report, courses, selectedCourseId);
      toast.success("Landscape PDF report downloaded.");
    } catch (err) {
      toast.error("PDF export failed: " + (err?.message || "Unknown error"));
    } finally {
      setExportingSingle(null);
    }
  };

  // Batch exports
  const handleExportBatchExcel = async () => {
    if (!batchReport) return;
    setExportingBatch("excel");
    try {
      await exportBatchAttendanceExcel(batchReport);
      toast.success("Batch Excel workbook downloaded.");
    } catch (err) {
      toast.error("Batch Excel export failed: " + (err?.message || "Unknown error"));
    } finally {
      setExportingBatch(null);
    }
  };

  const handleExportBatchPdf = async () => {
    if (!batchReport) return;
    setExportingBatch("pdf");
    try {
      await exportBatchAttendancePdf(batchReport);
      toast.success("Batch Landscape PDF downloaded.");
    } catch (err) {
      toast.error("Batch PDF export failed: " + (err?.message || "Unknown error"));
    } finally {
      setExportingBatch(null);
    }
  };

  const searchLower = externalSearch.trim().toLowerCase();

  const singleStudents = useMemo(
    () =>
      (report?.students || []).filter(
        (st) =>
          !searchLower ||
          (st.full_name || "").toLowerCase().includes(searchLower) ||
          (st.email || "").toLowerCase().includes(searchLower) ||
          getStudentRegNo(st).toLowerCase().includes(searchLower)
      ),
    [report, searchLower]
  );

  const batchStudents = useMemo(
    () =>
      sortStudentsByRegNo(batchReport?.students || []).filter(
        (st) =>
          !searchLower ||
          (st.full_name || "").toLowerCase().includes(searchLower) ||
          (st.email || "").toLowerCase().includes(searchLower) ||
          getStudentRegNo(st).toLowerCase().includes(searchLower)
      ),
    [batchReport, searchLower]
  );

  const defaulters = report?.defaulters_list || [];
  const avgPct =
    singleStudents.length > 0
      ? Math.round(
          singleStudents.reduce((sum, s) => sum + (s.attendance_percentage || 0), 0) /
            singleStudents.length
        )
      : 0;

  const batchSubjects = batchReport?.subjects || [];
  const isMultiSectionBatch = batchReport?.scope_mode === "semester";
  const batchThreshold = Number(batchReport?.threshold || 75);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Top Mode Switcher */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <div className="quorum-segmented" role="tablist" aria-label="Report mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "course"}
            onClick={() => setMode("course")}
            className={`quorum-seg-btn ${mode === "course" ? "active" : ""}`}
          >
            <BookOpen size={14} /> Single Course
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "batch"}
            onClick={() => setMode("batch")}
            className={`quorum-seg-btn ${mode === "batch" ? "active" : ""}`}
          >
            <Layers size={14} /> Batch / Class Sheet
          </button>
        </div>
      </div>

      <FadeSwitch activeKey={mode} fadeOutDuration={120}>
        {mode === "course" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* Course Selector & Export Toolbar */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
              <select
                className="form-input"
                value={selectedCourseId}
                onChange={(e) => {
                  setSelectedCourseId(e.target.value);
                  setCourseScope("active");
                }}
                disabled={loadingCourses || courses.length === 0}
                style={{ width: "min(100%, 340px)", minWidth: 0, flex: "1 1 220px", padding: "8px 12px", fontSize: 13 }}
              >
                {courses.length === 0 ? (
                  <option value="">No courses available</option>
                ) : (
                  courses.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name} {c.section?.name ? `(${c.section.name})` : ""}
                    </option>
                  ))
                )}
              </select>

              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={handleExportSingleExcel}
                  disabled={!report || loadingReport || exportingSingle !== null}
                  className="btn-primary"
                  style={{ padding: "8px 14px", fontSize: 13 }}
                >
                  <FileSpreadsheet size={15} />{" "}
                  {exportingSingle === "excel" ? "Generating…" : "Export Excel"}
                </button>
                <button
                  type="button"
                  onClick={handleExportSinglePdf}
                  disabled={!report || loadingReport || exportingSingle !== null}
                  className="btn-secondary"
                  style={{
                    padding: "8px 14px",
                    fontSize: 13,
                    borderColor: "var(--tier-safe-border)",
                    color: "var(--emerald)",
                  }}
                >
                  <FileDown size={15} />{" "}
                  {exportingSingle === "pdf" ? "Generating…" : "Export PDF (Landscape)"}
                </button>
              </div>
            </div>

            {/* Previous Semester Attendance Read-Only Toggle (when archived enrollments exist) */}
            {((report?.archived_count || 0) > 0 || courseScope === "archived") && (
              <div
                className="admin-surface"
                style={{
                  padding: "10px 14px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 10,
                }}
              >
                <div className="quorum-segmented" role="group" aria-label="Course enrollment scope">
                  <button
                    type="button"
                    onClick={() => setCourseScope("active")}
                    aria-pressed={courseScope === "active"}
                    className={`quorum-seg-btn ${courseScope === "active" ? "active" : ""}`}
                  >
                    Active Students ({report?.active_count ?? 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCourseScope("archived")}
                    aria-pressed={courseScope === "archived"}
                    className={`quorum-seg-btn ${courseScope === "archived" ? "active" : ""}`}
                  >
                    Previous Semester Attendance ({report?.archived_count ?? 0})
                  </button>
                </div>
                <span className="text-meta" style={{ fontSize: 12 }}>
                  {courseScope === "archived"
                    ? "Read-only attendance records from students promoted out of this course."
                    : "Switch to view read-only historical attendance for promoted batches."}
                </span>
              </div>
            )}

            {/* Summary Cards */}
            {report && (
              <div className="admin-kpi-grid">
                <div className="admin-glass-card" style={{ padding: 16 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--emerald)", fontSize: 12, fontWeight: 700 }}>
                    <Users size={15} /> Enrolled Students
                  </div>
                  <div style={{ fontSize: 24, fontWeight: 800, marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
                    {singleStudents.length}
                  </div>
                </div>
                <div className="admin-glass-card" style={{ padding: 16 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--emerald)", fontSize: 12, fontWeight: 700 }}>
                    <BarChart3 size={15} /> Total Sessions
                  </div>
                  <div style={{ fontSize: 24, fontWeight: 800, marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
                    {report.total_sessions}
                  </div>
                </div>
                <div className="admin-glass-card" style={{ padding: 16 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--emerald)", fontSize: 12, fontWeight: 700 }}>
                    <CheckCircle2 size={15} /> Class Average
                  </div>
                  <div style={{ fontSize: 24, fontWeight: 800, marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
                    {avgPct}%
                  </div>
                </div>
                <div className="admin-glass-card" style={{ padding: 16 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--danger)", fontSize: 12, fontWeight: 700 }}>
                    <AlertTriangle size={15} /> Below 75%
                  </div>
                  <div style={{ fontSize: 24, fontWeight: 800, marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
                    {defaulters.length}
                  </div>
                </div>
              </div>
            )}

            {/* Attendance Table */}
            <div className="admin-surface" style={{ padding: 0, overflow: "hidden" }}>
              {loadingCourses || loadingReport ? (
                <SkeletonTable rows={6} columns={5} />
              ) : !report ? (
                <div style={{ textAlign: "center", padding: "32px 0", color: "var(--text-muted)", fontSize: 13 }}>
                  Select a course to view its attendance report.
                </div>
              ) : (
                <div className="table-container">
                  <table>
                    <thead>
                      <tr>
                        <th>Student</th>
                        <th>Email</th>
                        <th>Attended</th>
                        <th>Percentage</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {singleStudents.map((st) => {
                        const pct = st.attendance_percentage ?? 0;
                        const isCleared = Boolean(st.is_cleared);
                        const rawPct =
                          typeof st.raw_attendance_percentage === "number"
                            ? st.raw_attendance_percentage
                            : pct;
                        const statusBadge = isCleared
                          ? { label: "Cleared", cls: "badge-good" }
                          : pct >= 80
                          ? { label: "Good", cls: "badge-good" }
                          : pct >= 75
                          ? { label: "Watch", cls: "badge-warning" }
                          : { label: st.tier || "At Risk", cls: "badge-defaulter" };
                        return (
                          <tr key={st.id}>
                            <td style={{ fontWeight: 600 }}>{st.full_name || st.email.split("@")[0]}</td>
                            <td style={{ color: "var(--text-secondary)", fontSize: 12.5 }}>{st.email}</td>
                            <td style={{ fontVariantNumeric: "tabular-nums" }}>
                              {st.attended_count} / {report.total_sessions}
                            </td>
                            <td style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                              {Number(pct).toFixed(1)}%
                              {isCleared && (
                                <div style={{ fontSize: 11, fontWeight: 500, color: "var(--text-muted)" }}>
                                  Actual: {rawPct.toFixed(1)}%
                                </div>
                              )}
                            </td>
                            <td>
                              <span className={`badge ${statusBadge.cls}`}>{statusBadge.label}</span>
                            </td>
                          </tr>
                        );
                      })}
                      {singleStudents.length === 0 && (
                        <tr>
                          <td colSpan="5" style={{ textAlign: "center", padding: "28px 0", color: "var(--text-muted)" }}>
                            No students enrolled in this course.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* Batch Filters & Export Toolbar */}
            <div className="admin-surface" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
                  gap: 10,
                }}
              >
                {institutions.length > 1 && (
                  <div>
                    <label htmlFor="batch-inst" className="text-meta" style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>
                      Institution
                    </label>
                    <select
                      id="batch-inst"
                      className="form-input"
                      value={selectedInstId}
                      onChange={(e) => setSelectedInstId(e.target.value)}
                      disabled={loadingHierarchy}
                      style={{ fontSize: 13, padding: "8px 10px" }}
                    >
                      {institutions.map((inst) => (
                        <option key={inst.id} value={String(inst.id)}>
                          {inst.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label htmlFor="batch-dept" className="text-meta" style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>
                    Department
                  </label>
                  <select
                    id="batch-dept"
                    className="form-input"
                    value={selectedDeptId}
                    onChange={(e) => setSelectedDeptId(e.target.value)}
                    disabled={departments.length === 0}
                    style={{ fontSize: 13, padding: "8px 10px" }}
                  >
                    {departments.length === 0 ? (
                      <option value="">No departments</option>
                    ) : (
                      departments.map((d) => (
                        <option key={d.id} value={String(d.id)}>
                          {d.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label htmlFor="batch-sem" className="text-meta" style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>
                    Semester
                  </label>
                  <select
                    id="batch-sem"
                    className="form-input"
                    value={selectedSemId}
                    onChange={(e) => setSelectedSemId(e.target.value)}
                    disabled={semesters.length === 0}
                    style={{ fontSize: 13, padding: "8px 10px" }}
                  >
                    {semesters.length === 0 ? (
                      <option value="">No semesters</option>
                    ) : (
                      semesters.map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          {s.number}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label htmlFor="batch-sec" className="text-meta" style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>
                    Section
                  </label>
                  <select
                    id="batch-sec"
                    className="form-input"
                    value={selectedSecId}
                    onChange={(e) => setSelectedSecId(e.target.value)}
                    disabled={!selectedSemId || sections.length === 0}
                    style={{ fontSize: 13, padding: "8px 10px" }}
                  >
                    {sections.length > 1 && <option value="ALL">All Sections in Semester</option>}
                    {sections.length === 0 ? (
                      <option value="ALL">No sections</option>
                    ) : (
                      sections.map((sec) => (
                        <option key={sec.id} value={String(sec.id)}>
                          {sec.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label htmlFor="batch-from" className="text-meta" style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>
                    From (optional)
                  </label>
                  <input
                    id="batch-from"
                    type="date"
                    className="form-input"
                    value={batchDateFrom}
                    onChange={(e) => setBatchDateFrom(e.target.value)}
                    style={{ fontSize: 13, padding: "7px 10px" }}
                  />
                </div>

                <div>
                  <label htmlFor="batch-to" className="text-meta" style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>
                    To (optional)
                  </label>
                  <input
                    id="batch-to"
                    type="date"
                    className="form-input"
                    value={batchDateTo}
                    onChange={(e) => setBatchDateTo(e.target.value)}
                    style={{ fontSize: 13, padding: "7px 10px" }}
                  />
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    Both Excel and PDF exports include the <strong>Batch Summary</strong> sheet plus full session-by-session <strong>P / A</strong> sheets for every subject.
                  </div>
                  {((batchReport?.archived_enrollments_count || 0) > 0 || batchIncludeArchived) && (
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                      <div className="quorum-segmented" role="group" aria-label="Batch attendance scope">
                        <button
                          type="button"
                          onClick={() => setBatchIncludeArchived(false)}
                          aria-pressed={!batchIncludeArchived}
                          className={`quorum-seg-btn ${!batchIncludeArchived ? "active" : ""}`}
                          style={{ padding: "4px 10px", fontSize: 11.5 }}
                        >
                          Active Batch
                        </button>
                        <button
                          type="button"
                          onClick={() => setBatchIncludeArchived(true)}
                          aria-pressed={batchIncludeArchived}
                          className={`quorum-seg-btn ${batchIncludeArchived ? "active" : ""}`}
                          style={{ padding: "4px 10px", fontSize: 11.5 }}
                        >
                          Previous Semester Attendance
                        </button>
                      </div>
                      <span className="text-meta" style={{ fontSize: 11.5 }}>
                        {batchIncludeArchived
                          ? "Showing read-only historical records including promoted students."
                          : `${batchReport?.archived_enrollments_count || 0} archived enrollment(s) available from previous batch.`}
                      </span>
                    </div>
                  )}
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  {(batchDateFrom || batchDateTo) && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => {
                        setBatchDateFrom("");
                        setBatchDateTo("");
                      }}
                      style={{ padding: "8px 12px", fontSize: 12.5 }}
                    >
                      <RotateCcw size={13} /> Clear Dates
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleExportBatchExcel}
                    disabled={!batchReport || loadingBatch || exportingBatch !== null}
                    className="btn-primary"
                    style={{ padding: "8px 14px", fontSize: 13 }}
                  >
                    <FileSpreadsheet size={15} />{" "}
                    {exportingBatch === "excel" ? "Building Workbook…" : "Export Batch Excel (.xlsx)"}
                  </button>
                  <button
                    type="button"
                    onClick={handleExportBatchPdf}
                    disabled={!batchReport || loadingBatch || exportingBatch !== null}
                    className="btn-secondary"
                    style={{
                      padding: "8px 14px",
                      fontSize: 13,
                      borderColor: "var(--tier-safe-border)",
                      color: "var(--emerald)",
                    }}
                  >
                    <FileDown size={15} />{" "}
                    {exportingBatch === "pdf" ? "Generating…" : "Export Batch PDF (Landscape)"}
                  </button>
                </div>
              </div>
            </div>

            {/* Batch KPI Summary Cards */}
            {batchReport && (
              <div className="admin-kpi-grid">
                <div className="admin-glass-card" style={{ padding: 16 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--emerald)", fontSize: 12, fontWeight: 700 }}>
                    <Users size={15} /> Batch Students
                  </div>
                  <div style={{ fontSize: 24, fontWeight: 800, marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
                    {batchReport.total_students}
                  </div>
                </div>
                <div className="admin-glass-card" style={{ padding: 16 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--emerald)", fontSize: 12, fontWeight: 700 }}>
                    <BookOpen size={15} /> Subjects
                  </div>
                  <div style={{ fontSize: 24, fontWeight: 800, marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
                    {batchReport.total_subjects}
                  </div>
                </div>
                <div className="admin-glass-card" style={{ padding: 16 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--emerald)", fontSize: 12, fontWeight: 700 }}>
                    <CheckCircle2 size={15} /> Batch Average
                  </div>
                  <div style={{ fontSize: 24, fontWeight: 800, marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
                    {Number(batchReport.batch_average_percentage ?? 0).toFixed(1)}%
                  </div>
                </div>
                <div className="admin-glass-card" style={{ padding: 16 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--danger)", fontSize: 12, fontWeight: 700 }}>
                    <AlertTriangle size={15} /> Short (&lt;{batchThreshold}%)
                  </div>
                  <div style={{ fontSize: 24, fontWeight: 800, marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
                    {batchReport.students_with_short_attendance ?? 0}
                  </div>
                </div>
              </div>
            )}

            {/* Master Multi-Subject Preview Table */}
            <div className="admin-surface" style={{ padding: 0, overflow: "hidden" }}>
              {loadingHierarchy || loadingBatch ? (
                <SkeletonTable rows={6} columns={6} />
              ) : !batchReport ? (
                <div style={{ textAlign: "center", padding: "36px 16px", color: "var(--text-muted)", fontSize: 13 }}>
                  Select a department and semester to preview batch attendance across all subjects.
                </div>
              ) : batchSubjects.length === 0 ? (
                <div style={{ textAlign: "center", padding: "36px 16px", color: "var(--text-muted)", fontSize: 13 }}>
                  No courses are assigned to this {isMultiSectionBatch ? "semester" : "section"} yet.
                </div>
              ) : (
                <div className="table-container" style={{ overflowX: "auto" }}>
                  <table style={{ minWidth: Math.max(680, 420 + batchSubjects.length * 115) }}>
                    <thead>
                      <tr>
                        <th>Reg. No.</th>
                        <th>Student</th>
                        {isMultiSectionBatch && <th>Section</th>}
                        {batchSubjects.map((sub) => (
                          <th key={sub.course_id} style={{ textAlign: "center", whiteSpace: "normal", minWidth: 105 }}>
                            <div>{sub.course_name}</div>
                            {isMultiSectionBatch && sub.section_name && (
                              <div style={{ fontSize: 10.5, fontWeight: 500, opacity: 0.72, marginTop: 2 }}>
                                {sub.section_name}
                              </div>
                            )}
                          </th>
                        ))}
                        <th style={{ textAlign: "center" }}>Short Subj.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {batchStudents.map((st) => {
                        const isNA = st.overall_status === "N/A";
                        const shortCount = st.subjects_below_threshold ?? 0;
                        return (
                          <tr key={st.id}>
                            <td style={{ fontVariantNumeric: "tabular-nums", fontSize: 12.5, whiteSpace: "nowrap" }}>
                              {getStudentRegNo(st)}
                            </td>
                            <td style={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                              {st.full_name || getStudentRegNo(st)}
                            </td>
                            {isMultiSectionBatch && (
                              <td style={{ fontSize: 12, color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
                                {st.section_name || "—"}
                              </td>
                            )}
                            {batchSubjects.map((sub) => {
                              const entry = st.subjects?.[String(sub.course_id)];
                              if (!entry || !entry.enrolled) {
                                return (
                                  <td key={sub.course_id} style={{ textAlign: "center", color: "var(--text-muted)" }}>
                                    —
                                  </td>
                                );
                              }
                              if (entry.total_sessions === 0) {
                                return (
                                  <td key={sub.course_id} style={{ textAlign: "center", color: "var(--text-muted)", fontSize: 12 }}>
                                    N/A
                                  </td>
                                );
                              }
                              const pct = Number(entry.attendance_percentage ?? 0);
                              const ok = Boolean(entry.is_cleared) || pct >= batchThreshold;
                              return (
                                <td
                                  key={sub.course_id}
                                  style={{
                                    textAlign: "center",
                                    fontVariantNumeric: "tabular-nums",
                                    color: ok ? "var(--emerald)" : "var(--danger)",
                                    fontWeight: 600,
                                  }}
                                >
                                  {pct.toFixed(1)}%{entry.is_cleared ? "*" : ""}
                                </td>
                              );
                            })}
                            <td style={{ textAlign: "center", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                              {isNA ? (
                                <span style={{ fontSize: 12, color: "var(--text-muted)" }}>—</span>
                              ) : (
                                <span className={`badge ${shortCount === 0 ? "badge-good" : "badge-defaulter"}`}>
                                  {shortCount}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {batchStudents.length === 0 && (
                        <tr>
                          <td
                            colSpan={(isMultiSectionBatch ? 4 : 3) + batchSubjects.length}
                            style={{ textAlign: "center", padding: "28px 0", color: "var(--text-muted)" }}
                          >
                            No students found for this batch.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </FadeSwitch>
    </div>
  );
}
