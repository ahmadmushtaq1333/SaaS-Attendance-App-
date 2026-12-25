import { useState, useEffect, useCallback, useMemo } from "react";
import API from "../../services/api";
import {
  GraduationCap,
  ArrowRight,
  AlertTriangle,
  CheckCircle2,
  Users,
  BookOpen,
  UserMinus,
  Plus,
  RotateCcw,
  FileSpreadsheet,
  FileDown,
  Search,
  ChevronDown,
  ChevronRight,
  Sparkles,
  History,
  X,
} from "lucide-react";
import ConfirmModal from "../ui/ConfirmModal";
import { SkeletonTable } from "../ui/Skeleton";
import { FadeSwitch } from "../ui/AnimatedPresence";
import { useToast } from "../ui/ToastProvider";
import { exportBatchAttendanceExcel } from "../../utils/exportExcel";
import { exportBatchAttendancePdf } from "../../utils/exportPdf";

export default function BatchPromotionPanel({ user, intent, onDataChanged }) {
  const toast = useToast();
  const [subTab, setSubTab] = useState("promote"); // "promote" | "history"

  // Hierarchy selectors
  const [institutions, setInstitutions] = useState([]);
  const [selectedInstId, setSelectedInstId] = useState("");
  const [departments, setDepartments] = useState([]);
  const [selectedDeptId, setSelectedDeptId] = useState("");
  const [semesters, setSemesters] = useState([]);
  const [sourceSemId, setSourceSemId] = useState("");

  // Target configuration
  const [isGraduation, setIsGraduation] = useState(false);
  const [targetMode, setTargetMode] = useState("existing"); // "existing" | "new"
  const [targetSemId, setTargetSemId] = useState("");
  const [newTargetSemNumber, setNewTargetSemNumber] = useState("");

  // Preview & customization state
  const [preview, setPreview] = useState(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [excludedIds, setExcludedIds] = useState(() => new Set());
  const [sectionCourseMap, setSectionCourseMap] = useState({}); // { [sourceSectionId]: number[] }
  const [confirmCollision, setConfirmCollision] = useState(false);
  const [studentMessage, setStudentMessage] = useState("");
  const [notes, setNotes] = useState("");
  const [expandedSections, setExpandedSections] = useState({});
  const [studentSearch, setStudentSearch] = useState("");

  // Quick-create course inline state
  const [quickCreateSecId, setQuickCreateSecId] = useState(null);
  const [quickCourseName, setQuickCourseName] = useState("");
  const [quickTeacherIds, setQuickTeacherIds] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [creatingCourse, setCreatingCourse] = useState(false);

  // Export & Execute state
  const [exportingFinal, setExportingFinal] = useState(null); // null | "excel" | "pdf"
  const [confirmExecuteOpen, setConfirmExecuteOpen] = useState(false);
  const [executing, setExecuting] = useState(false);

  // History & Rollback state
  const [historyList, setHistoryList] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [rollbackTarget, setRollbackTarget] = useState(null); // { promo, force, conflictMessage }
  const [rollingBack, setRollingBack] = useState(false);

  // Pending intent from InstitutionsPanel ("Promote" shortcut)
  const [pendingIntent, setPendingIntent] = useState(null);
  useEffect(() => {
    if (intent?.semesterId) {
      setSubTab("promote");
      setPendingIntent(intent);
    }
  }, [intent]);

  // Load Institutions & Teachers once
  useEffect(() => {
    let cancelled = false;
    const loadBase = async () => {
      try {
        const [instRes, teacherRes] = await Promise.all([
          API.get("/admin/institutions/"),
          API.get("/admin/users/?role=teacher&all=true"),
        ]);
        if (cancelled) return;
        const insts = instRes.data.results || instRes.data || [];
        setInstitutions(insts);
        setTeachers(teacherRes.data.results || teacherRes.data || []);

        if (pendingIntent?.institutionId) {
          setSelectedInstId(String(pendingIntent.institutionId));
        } else if (!user?.is_superuser && user?.institution) {
          setSelectedInstId(String(user.institution));
        } else if (insts.length > 0) {
          setSelectedInstId(String(insts[0].id));
        }
      } catch {
        if (!cancelled) toast.error("Failed to load institutions for batch promotion.");
      }
    };
    loadBase();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Apply intent institution when institutions are already loaded
  useEffect(() => {
    if (pendingIntent?.institutionId && institutions.length > 0) {
      setSelectedInstId(String(pendingIntent.institutionId));
    }
  }, [pendingIntent, institutions.length]);

  // Load Departments on Institution change
  useEffect(() => {
    if (!selectedInstId) return;
    let cancelled = false;
    const loadDepts = async () => {
      setDepartments([]);
      setSelectedDeptId("");
      setSemesters([]);
      setSourceSemId("");
      setPreview(null);
      try {
        const res = await API.get(`/admin/departments/?institution=${selectedInstId}`);
        if (cancelled) return;
        const list = res.data.results || res.data || [];
        setDepartments(list);
        if (pendingIntent?.departmentId && list.some((d) => String(d.id) === String(pendingIntent.departmentId))) {
          setSelectedDeptId(String(pendingIntent.departmentId));
        } else if (list.length > 0) {
          setSelectedDeptId(String(list[0].id));
        }
      } catch {
        if (!cancelled) toast.error("Failed to load departments.");
      }
    };
    loadDepts();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedInstId]);

  // Load Semesters on Department change
  useEffect(() => {
    if (!selectedDeptId) return;
    let cancelled = false;
    const loadSems = async () => {
      setSemesters([]);
      setSourceSemId("");
      setTargetSemId("");
      setPreview(null);
      try {
        const res = await API.get(`/admin/semesters/?department=${selectedDeptId}`);
        if (cancelled) return;
        const list = res.data.results || res.data || [];
        setSemesters(list);
        if (pendingIntent?.semesterId && list.some((s) => String(s.id) === String(pendingIntent.semesterId))) {
          setSourceSemId(String(pendingIntent.semesterId));
          setPendingIntent(null);
        } else if (list.length > 0) {
          setSourceSemId(String(list[0].id));
        }
      } catch {
        if (!cancelled) toast.error("Failed to load semesters.");
      }
    };
    loadSems();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDeptId]);

  // Reset per-source selections when source semester changes
  useEffect(() => {
    setExcludedIds(new Set());
    setSectionCourseMap({});
    setConfirmCollision(false);
    setTargetSemId("");
    setNewTargetSemNumber("");
    setStudentMessage("");
    setQuickCreateSecId(null);
  }, [sourceSemId]);

  const otherSemesters = useMemo(
    () => semesters.filter((s) => String(s.id) !== String(sourceSemId)),
    [semesters, sourceSemId]
  );

  // Auto-select sensible default target semester when source changes
  useEffect(() => {
    if (!sourceSemId || isGraduation) return;
    const src = semesters.find((s) => String(s.id) === String(sourceSemId));
    if (!src) return;
    const numMatch = String(src.number || "").match(/(\d+)(?!.*\d)/);
    let nextSuggested = `${src.number} (Next)`;
    if (numMatch) {
      const nextNum = parseInt(numMatch[1], 10) + 1;
      const idx = numMatch.index;
      nextSuggested = `${src.number.slice(0, idx)}${nextNum}${src.number.slice(idx + numMatch[1].length)}`;
    }
    const matched = otherSemesters.find(
      (s) => String(s.number).trim().toLowerCase() === nextSuggested.trim().toLowerCase()
    );
    if (matched) {
      setTargetMode("existing");
      setTargetSemId(String(matched.id));
      setNewTargetSemNumber("");
    } else if (otherSemesters.length > 0 && !targetSemId) {
      setTargetMode("new");
      setTargetSemId("");
      setNewTargetSemNumber(nextSuggested);
    } else {
      setTargetMode("new");
      setTargetSemId("");
      setNewTargetSemNumber(nextSuggested);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceSemId, isGraduation, semesters.length]);

  // Fetch Dry-Run Preview
  const fetchPreview = useCallback(
    async ({ preserveSelections = false } = {}) => {
      if (!sourceSemId) {
        setPreview(null);
        return;
      }
      if (!isGraduation && targetMode === "existing" && !targetSemId) {
        setPreview(null);
        return;
      }
      if (!isGraduation && targetMode === "new" && !newTargetSemNumber.trim()) {
        setPreview(null);
        return;
      }

      setLoadingPreview(true);
      try {
        const body = {
          source_semester_id: Number(sourceSemId),
          is_graduation: isGraduation,
          excluded_student_ids: Array.from(excludedIds),
        };
        if (!isGraduation) {
          if (targetMode === "existing" && targetSemId) {
            body.target_semester_id = Number(targetSemId);
          } else {
            body.new_target_semester_number = newTargetSemNumber.trim();
          }
        }
        const res = await API.post("/admin/promotions/preview/", body);
        const data = res.data;
        setPreview(data);

        if (!preserveSelections) {
          const defaultCourses = {};
          const defaultExpand = {};
          for (const sec of data.sections || []) {
            defaultCourses[String(sec.source_section_id)] = sec.default_course_ids || [];
            defaultExpand[String(sec.source_section_id)] = (sec.students || []).length <= 15;
          }
          setSectionCourseMap(defaultCourses);
          setExpandedSections(defaultExpand);
          setStudentMessage(data.default_student_message || "");
          setConfirmCollision(false);
        }
      } catch (err) {
        const msg =
          err.response?.data?.detail ||
          err.response?.data?.target_semester_id ||
          err.response?.data?.new_target_semester_number ||
          "Failed to generate promotion preview.";
        toast.error(Array.isArray(msg) ? msg[0] : msg);
        setPreview(null);
      } finally {
        setLoadingPreview(false);
      }
    },
    [sourceSemId, isGraduation, targetMode, targetSemId, newTargetSemNumber, excludedIds, toast]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchPreview({ preserveSelections: false });
    }, 180);
    return () => clearTimeout(timer);
    // Intentionally omit excludedIds here so unchecking a student doesn't reset course choices;
    // held-back summary is computed live in the UI + passed on execute.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceSemId, isGraduation, targetMode, targetSemId, newTargetSemNumber]);

  const fetchHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await API.get("/admin/promotions/");
      setHistoryList(res.data?.results || []);
    } catch {
      toast.error("Failed to load promotion history.");
    } finally {
      setLoadingHistory(false);
    }
  }, [toast]);

  useEffect(() => {
    if (subTab === "history") {
      fetchHistory();
    }
  }, [subTab, fetchHistory]);

  const toggleStudentExcluded = (studentId) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  };

  const toggleAllInSection = (sec, promoteAll) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      for (const st of sec.students || []) {
        if (promoteAll) next.delete(st.id);
        else next.add(st.id);
      }
      return next;
    });
  };

  const toggleSectionCourse = (sourceSectionId, courseId) => {
    const key = String(sourceSectionId);
    setSectionCourseMap((prev) => {
      const current = prev[key] || [];
      const exists = current.includes(courseId);
      return {
        ...prev,
        [key]: exists ? current.filter((id) => id !== courseId) : [...current, courseId],
      };
    });
  };

  const handleQuickCreateCourse = async (sec) => {
    if (!quickCourseName.trim() || !preview) return;
    setCreatingCourse(true);
    try {
      // Ensure target semester and target section exist so the new course attaches cleanly
      let resolvedTargetSemId = preview.target_semester?.id || null;
      if (!resolvedTargetSemId) {
        const semRes = await API.post("/admin/semesters/", {
          number: preview.target_semester?.number || newTargetSemNumber.trim(),
          department: preview.department.id,
        });
        resolvedTargetSemId = semRes.data.id;
        // Refresh semesters list and switch to existing target mode
        const allSemsRes = await API.get(`/admin/semesters/?department=${preview.department.id}`);
        setSemesters(allSemsRes.data.results || allSemsRes.data || []);
        setTargetMode("existing");
        setTargetSemId(String(resolvedTargetSemId));
      }

      let resolvedTargetSecId = sec.target_section_id;
      if (!resolvedTargetSecId) {
        const secRes = await API.post("/admin/sections/", {
          name: sec.target_section_name || sec.source_section_name,
          semester: resolvedTargetSemId,
        });
        resolvedTargetSecId = secRes.data.id;
      }

      const courseRes = await API.post("/admin/courses/", {
        name: quickCourseName.trim(),
        institution: preview.institution.id,
        department: preview.department.id,
        section: resolvedTargetSecId,
        teacher_ids: quickTeacherIds,
      });
      const createdCourseId = courseRes.data.id;

      toast.success(`Created "${quickCourseName.trim()}" and selected it for ${sec.source_section_name}.`);
      setQuickCourseName("");
      setQuickTeacherIds([]);
      setQuickCreateSecId(null);

      // Refresh preview preserving selections, and select the newly created course
      const previewRes = await API.post("/admin/promotions/preview/", {
        source_semester_id: Number(sourceSemId),
        is_graduation: false,
        target_semester_id: Number(resolvedTargetSemId),
        excluded_student_ids: Array.from(excludedIds),
      });
      setPreview(previewRes.data);
      const key = String(sec.source_section_id);
      setSectionCourseMap((prev) => ({
        ...prev,
        [key]: Array.from(new Set([...(prev[key] || []), createdCourseId])),
      }));
      onDataChanged?.();
    } catch (err) {
      const msg =
        err.response?.data?.name?.[0] ||
        err.response?.data?.detail ||
        err.response?.data?.non_field_errors?.[0] ||
        "Failed to create course.";
      toast.error(msg);
    } finally {
      setCreatingCourse(false);
    }
  };

  const handleExportFinalReport = async (format) => {
    if (!sourceSemId) return;
    setExportingFinal(format);
    try {
      const res = await API.get(`/reports/admin/batch/?semester_id=${sourceSemId}`);
      if (format === "excel") {
        await exportBatchAttendanceExcel(res.data);
        toast.success("Final semester Excel workbook downloaded.");
      } else {
        await exportBatchAttendancePdf(res.data);
        toast.success("Final semester Landscape PDF downloaded.");
      }
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to export final semester report.");
    } finally {
      setExportingFinal(null);
    }
  };

  const handleExecutePromotion = async () => {
    if (!preview) return;
    setExecuting(true);
    try {
      const payload = {
        source_semester_id: Number(sourceSemId),
        is_graduation: isGraduation,
        excluded_student_ids: Array.from(excludedIds),
        confirm_collision: confirmCollision,
        student_message: studentMessage.trim(),
        notes: notes.trim(),
      };
      if (!isGraduation) {
        if (targetMode === "existing" && targetSemId) {
          payload.target_semester_id = Number(targetSemId);
        } else {
          payload.new_target_semester_number = newTargetSemNumber.trim();
        }
        payload.section_course_ids = sectionCourseMap;
      }

      const res = await API.post("/admin/promotions/execute/", payload);
      const promo = res.data;
      setConfirmExecuteOpen(false);
      toast.success(
        isGraduation
          ? `Graduated ${promo.student_count} student(s) and archived ${promo.archived_enrollments_count} enrollment(s).`
          : `Promoted ${promo.student_count} student(s) to ${promo.target_semester_label}!`
      );
      onDataChanged?.();
      setSubTab("history");
      fetchHistory();
    } catch (err) {
      const msg = err.response?.data?.detail || "Batch promotion failed.";
      toast.error(msg);
      setConfirmExecuteOpen(false);
    } finally {
      setExecuting(false);
    }
  };

  const handleConfirmRollback = async () => {
    if (!rollbackTarget) return;
    setRollingBack(true);
    try {
      await API.post(`/admin/promotions/${rollbackTarget.promo.id}/rollback/`, {
        force: Boolean(rollbackTarget.force),
      });
      toast.success("Batch promotion rolled back. Students, enrollments, and teachers restored.");
      setRollbackTarget(null);
      fetchHistory();
      onDataChanged?.();
    } catch (err) {
      if (err.response?.status === 409 && err.response?.data?.code === "ATTENDANCE_EXISTS") {
        setRollbackTarget({
          promo: rollbackTarget.promo,
          force: true,
          conflictMessage: err.response.data.detail,
        });
      } else {
        toast.error(err.response?.data?.detail || "Rollback failed.");
        setRollbackTarget(null);
      }
    } finally {
      setRollingBack(false);
    }
  };

  // Live computed summary accounting for live student checklist toggles
  const liveSummary = useMemo(() => {
    if (!preview) return null;
    const allStudents = (preview.sections || []).flatMap((s) => s.students || []);
    const total = allStudents.length;
    const heldBack = allStudents.filter((st) => excludedIds.has(st.id)).length;
    const promoted = total - heldBack;
    return {
      total,
      promoted,
      heldBack,
      sectionsToCreate: preview.summary?.sections_to_auto_create || 0,
      teachersToUnassign: preview.summary?.teachers_to_unassign_count || 0,
    };
  }, [preview, excludedIds]);

  const canExecute =
    Boolean(preview) &&
    (liveSummary?.promoted || 0) > 0 &&
    (!preview?.collision?.has_collision || confirmCollision) &&
    !executing;

  const deptTeachers = useMemo(() => {
    if (!preview?.institution?.id) return teachers;
    return teachers.filter(
      (t) =>
        !t.computed_institution ||
        Number(t.computed_institution) === Number(preview.institution.id)
    );
  }, [teachers, preview?.institution?.id]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Confirm Execute Modal */}
      <ConfirmModal
        open={confirmExecuteOpen}
        title={isGraduation ? "Graduate Final-Semester Batch?" : "Confirm Batch Semester Promotion?"}
        description={
          isGraduation
            ? `This will graduate ${liveSummary?.promoted || 0} student(s) from ${preview?.source_semester?.number}, soft-archive their old course enrollments (keeping all attendance records 100% intact), and unassign teachers from empty courses. You can undo this anytime from Promotion History.`
            : `This will promote ${liveSummary?.promoted || 0} student(s) from ${preview?.source_semester?.number} to ${preview?.target_semester?.number}, soft-archive old enrollments, link selected new courses, and unassign teachers from empty old courses. You can undo this anytime from Promotion History.`
        }
        confirmLabel={isGraduation ? `Graduate ${liveSummary?.promoted || 0} Students` : `Promote ${liveSummary?.promoted || 0} Students`}
        variant="primary"
        loading={executing}
        onConfirm={handleExecutePromotion}
        onCancel={() => !executing && setConfirmExecuteOpen(false)}
      />

      {/* Confirm Rollback Modal (supports 409 force-rollback escalation) */}
      <ConfirmModal
        open={Boolean(rollbackTarget)}
        title={rollbackTarget?.force ? "Force Rollback Promotion?" : "Undo Batch Promotion?"}
        description={
          rollbackTarget?.conflictMessage
            ? rollbackTarget.conflictMessage
            : `Restore all ${rollbackTarget?.promo?.student_count || 0} student(s) back to ${rollbackTarget?.promo?.source_semester_label}, reactivate their old enrollments, remove newly created enrollments, and restore unassigned teachers?`
        }
        confirmLabel={rollbackTarget?.force ? "Force Undo Anyway" : "Undo Promotion"}
        variant="danger"
        loading={rollingBack}
        onConfirm={handleConfirmRollback}
        onCancel={() => !rollingBack && setRollbackTarget(null)}
      />

      {/* Sub-Tabs */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <div className="admin-subtabs" role="tablist" aria-label="Batch promotion views">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "promote"}
            className={`admin-subtab ${subTab === "promote" ? "active" : ""}`}
            onClick={() => setSubTab("promote")}
          >
            <GraduationCap size={14} /> Promote Batch
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "history"}
            className={`admin-subtab ${subTab === "history" ? "active" : ""}`}
            onClick={() => setSubTab("history")}
          >
            <History size={14} /> Promotion History &amp; Undo
          </button>
        </div>
      </div>

      <FadeSwitch activeKey={subTab} fadeOutDuration={140}>
        {subTab === "promote" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* Step 1: Source & Target Configuration */}
            <div className="admin-surface" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 10,
                      background: "var(--emerald-dim)",
                      border: "1px solid var(--tier-safe-border)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: "var(--emerald)",
                    }}
                  >
                    <GraduationCap size={19} />
                  </div>
                  <div>
                    <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 700 }}>Select Semester Batch &amp; Destination</h2>
                    <p style={{ margin: "2px 0 0", fontSize: 12.5, color: "var(--text-muted)" }}>
                      Safely move all sections in a semester forward while preserving 100% of past attendance records.
                    </p>
                  </div>
                </div>

                {/* Action Mode Toggle */}
                <div className="quorum-segmented" role="group" aria-label="Promotion action">
                  <button
                    type="button"
                    onClick={() => setIsGraduation(false)}
                    aria-pressed={!isGraduation}
                    className={`quorum-seg-btn ${!isGraduation ? "active" : ""}`}
                  >
                    Next Semester
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsGraduation(true)}
                    aria-pressed={isGraduation}
                    className={`quorum-seg-btn ${isGraduation ? "active" : ""}`}
                  >
                    Graduate Batch
                  </button>
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                  gap: 12,
                }}
              >
                {institutions.length > 1 && (
                  <div>
                    <label className="text-meta" style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>
                      Institution
                    </label>
                    <select
                      className="form-input"
                      value={selectedInstId}
                      onChange={(e) => setSelectedInstId(e.target.value)}
                      style={{ fontSize: 13, padding: "8px 10px" }}
                    >
                      {institutions.map((i) => (
                        <option key={i.id} value={String(i.id)}>{i.name}</option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="text-meta" style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>
                    Department
                  </label>
                  <select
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
                        <option key={d.id} value={String(d.id)}>{d.name}</option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label className="text-meta" style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>
                    Source Semester (Batch)
                  </label>
                  <select
                    className="form-input"
                    value={sourceSemId}
                    onChange={(e) => setSourceSemId(e.target.value)}
                    disabled={semesters.length === 0}
                    style={{ fontSize: 13, padding: "8px 10px" }}
                  >
                    {semesters.length === 0 ? (
                      <option value="">No semesters</option>
                    ) : (
                      semesters.map((s) => (
                        <option key={s.id} value={String(s.id)}>{s.number}</option>
                      ))
                    )}
                  </select>
                </div>

                {!isGraduation && (
                  <div>
                    <label className="text-meta" style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>
                      Target Semester
                    </label>
                    <select
                      className="form-input"
                      value={targetMode === "new" ? "__NEW__" : targetSemId}
                      onChange={(e) => {
                        if (e.target.value === "__NEW__") {
                          setTargetMode("new");
                          setTargetSemId("");
                          if (!newTargetSemNumber && preview?.suggested_next_semester) {
                            setNewTargetSemNumber(preview.suggested_next_semester);
                          }
                        } else {
                          setTargetMode("existing");
                          setTargetSemId(e.target.value);
                        }
                      }}
                      disabled={!sourceSemId}
                      style={{ fontSize: 13, padding: "8px 10px" }}
                    >
                      {otherSemesters.map((s) => (
                        <option key={s.id} value={String(s.id)}>{s.number}</option>
                      ))}
                      <option value="__NEW__">+ Create New Semester…</option>
                    </select>
                  </div>
                )}

                {!isGraduation && targetMode === "new" && (
                  <div>
                    <label className="text-meta" style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>
                      New Semester Name
                    </label>
                    <input
                      type="text"
                      className="form-input"
                      value={newTargetSemNumber}
                      onChange={(e) => setNewTargetSemNumber(e.target.value)}
                      placeholder="e.g. Semester 2"
                      style={{ fontSize: 13, padding: "8px 10px" }}
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Step 2: Dry-Run Preview */}
            {loadingPreview ? (
              <div className="admin-surface">
                <SkeletonTable rows={4} columns={4} />
              </div>
            ) : !preview ? (
              <div className="admin-surface" style={{ textAlign: "center", padding: "36px 20px", color: "var(--text-muted)", fontSize: 13 }}>
                Select a source semester and target destination above to preview the batch promotion.
              </div>
            ) : (
              <>
                {/* Collision Warning Banner */}
                {preview.collision?.has_collision && (
                  <div
                    className="alert alert-danger"
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 10,
                      padding: "14px 16px",
                      borderRadius: 14,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                      <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>
                          Batch Collision Warning: {preview.target_semester?.number} already has {preview.collision.existing_student_count} active student(s)
                        </div>
                        <div style={{ fontSize: 12.5, opacity: 0.9, marginTop: 3 }}>
                          Recommended order: promote higher semesters first (e.g., Sem 4 → Graduate, Sem 3 → 4, Sem 2 → 3, Sem 1 → 2) so batches don&apos;t mix.
                          {" "}Existing counts:{" "}
                          {(preview.collision.by_section || [])
                            .map((b) => `${b.section_name} (${b.count})`)
                            .join(", ")}
                          .
                        </div>
                      </div>
                    </div>
                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={confirmCollision}
                        onChange={(e) => setConfirmCollision(e.target.checked)}
                      />
                      I understand this will merge promoted students with existing students in {preview.target_semester?.number}
                    </label>
                  </div>
                )}

                {/* Live QR Sessions Warning */}
                {(preview.live_sessions || []).length > 0 && (
                  <div className="alert alert-warning" style={{ display: "flex", alignItems: "center", gap: 10, borderRadius: 12 }}>
                    <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                    <span style={{ fontSize: 13 }}>
                      <strong>{preview.live_sessions.length} live QR session(s)</strong> currently running in {preview.source_semester?.number} (
                      {preview.live_sessions.map((s) => s.course_name).join(", ")}). Consider waiting until class ends before promoting.
                    </span>
                  </div>
                )}

                {/* Preview KPI Strip + 1-Click Final Report Export */}
                <div className="admin-surface" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span className="badge badge-good" style={{ fontSize: 12.5 }}>
                        {preview.source_semester?.number}
                      </span>
                      <ArrowRight size={15} color="var(--emerald)" />
                      <span
                        className="badge"
                        style={{
                          fontSize: 12.5,
                          background: "var(--emerald-dim)",
                          color: "var(--emerald)",
                          border: "1px solid var(--tier-safe-border)",
                        }}
                      >
                        {isGraduation
                          ? "Graduated Alumni"
                          : `${preview.target_semester?.number}${preview.target_semester?.will_create ? " (New)" : ""}`}
                      </span>
                      <span className="text-meta" style={{ fontSize: 12.5 }}>
                        · {preview.department?.name}
                      </span>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        onClick={() => handleExportFinalReport("excel")}
                        disabled={exportingFinal !== null}
                        className="btn-secondary"
                        style={{ padding: "7px 12px", fontSize: 12.5 }}
                        title="Download full multi-subject Excel workbook before promoting"
                      >
                        <FileSpreadsheet size={14} />{" "}
                        {exportingFinal === "excel" ? "Exporting…" : "Export Final Excel"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportFinalReport("pdf")}
                        disabled={exportingFinal !== null}
                        className="btn-secondary"
                        style={{ padding: "7px 12px", fontSize: 12.5 }}
                        title="Download full landscape PDF register before promoting"
                      >
                        <FileDown size={14} />{" "}
                        {exportingFinal === "pdf" ? "Exporting…" : "Export Final PDF"}
                      </button>
                    </div>
                  </div>

                  <div className="admin-kpi-grid">
                    <div className="admin-glass-card" style={{ padding: 14 }}>
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--emerald)", display: "flex", alignItems: "center", gap: 6 }}>
                        <Users size={14} /> Students Promoting
                      </div>
                      <div style={{ fontSize: 22, fontWeight: 800, marginTop: 4, fontVariantNumeric: "tabular-nums" }}>
                        {liveSummary?.promoted || 0}{" "}
                        <span style={{ fontSize: 12.5, fontWeight: 500, color: "var(--text-muted)" }}>
                          / {liveSummary?.total || 0}
                        </span>
                      </div>
                      {(liveSummary?.heldBack || 0) > 0 && (
                        <div style={{ fontSize: 11.5, color: "var(--warning)", marginTop: 2 }}>
                          {liveSummary.heldBack} held back
                        </div>
                      )}
                    </div>

                    <div className="admin-glass-card" style={{ padding: 14 }}>
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--emerald)", display: "flex", alignItems: "center", gap: 6 }}>
                        <BookOpen size={14} /> Old Courses Archived
                      </div>
                      <div style={{ fontSize: 22, fontWeight: 800, marginTop: 4, fontVariantNumeric: "tabular-nums" }}>
                        {preview.summary?.enrollments_to_archive || 0}
                      </div>
                      <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
                        Attendance preserved
                      </div>
                    </div>

                    <div className="admin-glass-card" style={{ padding: 14 }}>
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--emerald)", display: "flex", alignItems: "center", gap: 6 }}>
                        <UserMinus size={14} /> Teachers Unassigned
                      </div>
                      <div style={{ fontSize: 22, fontWeight: 800, marginTop: 4, fontVariantNumeric: "tabular-nums" }}>
                        {preview.summary?.teachers_to_unassign_count || 0}
                      </div>
                      <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
                        On empty old courses
                      </div>
                    </div>

                    <div className="admin-glass-card" style={{ padding: 14 }}>
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--emerald)", display: "flex", alignItems: "center", gap: 6 }}>
                        <Sparkles size={14} /> Auto-Created Sections
                      </div>
                      <div style={{ fontSize: 22, fontWeight: 800, marginTop: 4, fontVariantNumeric: "tabular-nums" }}>
                        {isGraduation ? 0 : liveSummary?.sectionsToCreate || 0}
                      </div>
                      <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
                        1:1 section matching
                      </div>
                    </div>
                  </div>
                </div>

                {/* Section-by-Section Mapping, Courses & Student Checklist */}
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  {(preview.sections || []).length > 0 && (
                    <div style={{ position: "relative", maxWidth: 340 }}>
                      <Search size={14} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
                      <input
                        type="search"
                        className="form-input"
                        value={studentSearch}
                        onChange={(e) => setStudentSearch(e.target.value)}
                        placeholder="Filter students to hold back…"
                        style={{ paddingLeft: 34, fontSize: 12.5, paddingTop: 7, paddingBottom: 7 }}
                      />
                    </div>
                  )}

                  {(preview.sections || []).map((sec) => {
                    const secKey = String(sec.source_section_id);
                    const isOpen = Boolean(expandedSections[secKey]);
                    const selectedCourseIds = sectionCourseMap[secKey] || [];
                    const secStudents = sec.students || [];
                    const q = studentSearch.trim().toLowerCase();
                    const visibleStudents = secStudents.filter(
                      (st) =>
                        !q ||
                        (st.full_name || "").toLowerCase().includes(q) ||
                        (st.email || "").toLowerCase().includes(q) ||
                        (st.registration_number || "").toLowerCase().includes(q)
                    );
                    const promotedInSec = secStudents.filter((st) => !excludedIds.has(st.id)).length;

                    // Combine matched target courses + department-wide courses
                    const selectableCourses = [
                      ...(sec.matched_courses || []),
                      ...(preview.available_target_courses || []).filter(
                        (c) =>
                          c.section_id === null &&
                          !(sec.matched_courses || []).some((m) => m.id === c.id)
                      ),
                    ];

                    return (
                      <div
                        key={sec.source_section_id}
                        className="admin-surface"
                        style={{ padding: 16, display: "flex", flexDirection: "column", gap: 14 }}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                            <span style={{ fontWeight: 700, fontSize: 14.5 }}>{sec.source_section_name}</span>
                            <ArrowRight size={14} color="var(--emerald)" />
                            <span style={{ fontWeight: 600, fontSize: 13.5, color: "var(--emerald)" }}>
                              {isGraduation ? "Graduated" : `${preview.target_semester?.number} · ${sec.target_section_name}`}
                            </span>
                            {sec.will_auto_create && !isGraduation && (
                              <span
                                className="badge"
                                style={{
                                  fontSize: 11,
                                  background: "var(--emerald-dim)",
                                  color: "var(--emerald)",
                                  border: "1px solid var(--tier-safe-border)",
                                }}
                              >
                                Auto-create section
                              </span>
                            )}
                          </div>

                          <span className="text-meta" style={{ fontSize: 12.5 }}>
                            <strong>{promotedInSec}</strong> / {secStudents.length} student(s) selected
                          </span>
                        </div>

                        {/* Target Courses Selector + Quick Create */}
                        {!isGraduation && (
                          <div
                            style={{
                              padding: 12,
                              borderRadius: 12,
                              background: "var(--glass-c)",
                              border: "1px solid var(--glass-inner)",
                              display: "flex",
                              flexDirection: "column",
                              gap: 10,
                            }}
                          >
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                              <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text-secondary)" }}>
                                New Semester Courses to Link ({selectedCourseIds.length} selected)
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setQuickCreateSecId(quickCreateSecId === sec.source_section_id ? null : sec.source_section_id)
                                }
                                className="btn-secondary"
                                style={{ padding: "4px 10px", fontSize: 12 }}
                              >
                                <Plus size={12} /> Quick Create Course
                              </button>
                            </div>

                            {selectableCourses.length === 0 ? (
                              <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                                No courses exist for {sec.target_section_name} yet. Click <strong>+ Quick Create Course</strong> above, or promote now and assign courses later.
                              </div>
                            ) : (
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                                {selectableCourses.map((c) => {
                                  const checked = selectedCourseIds.includes(c.id);
                                  return (
                                    <label
                                      key={c.id}
                                      style={{
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: 7,
                                        padding: "6px 11px",
                                        borderRadius: 9,
                                        cursor: "pointer",
                                        fontSize: 12.5,
                                        fontWeight: checked ? 600 : 500,
                                        background: checked ? "var(--emerald-dim)" : "var(--glass-a)",
                                        border: checked
                                          ? "1px solid var(--tier-safe-border)"
                                          : "1px solid var(--glass-border)",
                                        color: checked ? "var(--emerald)" : "var(--text-primary)",
                                      }}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => toggleSectionCourse(sec.source_section_id, c.id)}
                                      />
                                      <span>{c.name}</span>
                                    </label>
                                  );
                                })}
                              </div>
                            )}

                            {/* Inline Quick Create Course Form */}
                            {quickCreateSecId === sec.source_section_id && (
                              <div
                                style={{
                                  marginTop: 4,
                                  padding: 12,
                                  borderRadius: 10,
                                  background: "var(--glass-a)",
                                  border: "1px solid var(--tier-safe-border)",
                                  display: "flex",
                                  flexDirection: "column",
                                  gap: 10,
                                }}
                              >
                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                                  <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--emerald)" }}>
                                    Create Course in {preview.target_semester?.number} · {sec.target_section_name}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setQuickCreateSecId(null)}
                                    style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer" }}
                                    aria-label="Close quick create"
                                  >
                                    <X size={14} />
                                  </button>
                                </div>
                                <div className="form-grid-2">
                                  <input
                                    type="text"
                                    className="form-input"
                                    value={quickCourseName}
                                    onChange={(e) => setQuickCourseName(e.target.value)}
                                    placeholder="e.g. CS-201 Data Structures"
                                    style={{ fontSize: 13 }}
                                    autoFocus
                                  />
                                  <select
                                    className="form-input"
                                    value={quickTeacherIds[0] || ""}
                                    onChange={(e) =>
                                      setQuickTeacherIds(e.target.value ? [Number(e.target.value)] : [])
                                    }
                                    style={{ fontSize: 13 }}
                                  >
                                    <option value="">Assign Teacher (optional)</option>
                                    {deptTeachers.map((t) => (
                                      <option key={t.id} value={t.id}>
                                        {t.full_name || t.email}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                                  <button
                                    type="button"
                                    className="btn-secondary"
                                    style={{ padding: "6px 12px", fontSize: 12 }}
                                    onClick={() => setQuickCreateSecId(null)}
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    className="btn-primary"
                                    style={{ padding: "6px 14px", fontSize: 12 }}
                                    disabled={creatingCourse || !quickCourseName.trim()}
                                    onClick={() => handleQuickCreateCourse(sec)}
                                  >
                                    {creatingCourse ? "Creating…" : "Create & Select"}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Collapsible Student Checklist */}
                        <div>
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedSections((prev) => ({ ...prev, [secKey]: !prev[secKey] }))
                              }
                              style={{
                                background: "none",
                                border: "none",
                                color: "var(--text-primary)",
                                cursor: "pointer",
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 6,
                                padding: 0,
                                fontSize: 12.5,
                                fontWeight: 600,
                                fontFamily: "inherit",
                              }}
                            >
                              {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                              Student Checklist — Uncheck any held-back students ({secStudents.length})
                            </button>

                            {secStudents.length > 0 && (
                              <div style={{ display: "flex", gap: 8 }}>
                                <button
                                  type="button"
                                  className="btn-secondary"
                                  style={{ padding: "3px 8px", fontSize: 11.5 }}
                                  onClick={() => toggleAllInSection(sec, true)}
                                >
                                  Select All
                                </button>
                                <button
                                  type="button"
                                  className="btn-secondary"
                                  style={{ padding: "3px 8px", fontSize: 11.5 }}
                                  onClick={() => toggleAllInSection(sec, false)}
                                >
                                  Unselect All
                                </button>
                              </div>
                            )}
                          </div>

                          {isOpen && (
                            <div
                              style={{
                                marginTop: 10,
                                maxHeight: 240,
                                overflowY: "auto",
                                display: "grid",
                                gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))",
                                gap: 6,
                              }}
                            >
                              {visibleStudents.map((st) => {
                                const isHeldBack = excludedIds.has(st.id);
                                return (
                                  <label
                                    key={st.id}
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: 8,
                                      padding: "7px 10px",
                                      borderRadius: 9,
                                      cursor: "pointer",
                                      background: isHeldBack ? "rgba(245, 158, 11, 0.08)" : "var(--glass-c)",
                                      border: isHeldBack
                                        ? "1px solid rgba(245, 158, 11, 0.35)"
                                        : "1px solid var(--glass-inner)",
                                    }}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={!isHeldBack}
                                      onChange={() => toggleStudentExcluded(st.id)}
                                    />
                                    <div style={{ minWidth: 0, flex: 1 }}>
                                      <div
                                        style={{
                                          fontSize: 12.5,
                                          fontWeight: 600,
                                          whiteSpace: "nowrap",
                                          overflow: "hidden",
                                          textOverflow: "ellipsis",
                                        }}
                                      >
                                        {st.full_name}
                                      </div>
                                      <div style={{ fontSize: 11, color: "var(--text-muted)", fontFamily: "monospace" }}>
                                        {st.registration_number || st.email}
                                      </div>
                                    </div>
                                    {isHeldBack && (
                                      <span className="badge badge-warning" style={{ fontSize: 10, padding: "2px 6px" }}>
                                        Held Back
                                      </span>
                                    )}
                                  </label>
                                );
                              })}
                              {visibleStudents.length === 0 && (
                                <div style={{ fontSize: 12, color: "var(--text-muted)", padding: "8px 0" }}>
                                  No active students in this section.
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Teachers Auto-Unassignment Preview */}
                {(preview.instructors_to_unassign || []).length > 0 && (
                  <div className="admin-surface" style={{ padding: 16 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                      <UserMinus size={15} color="var(--emerald)" />
                      <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700 }}>
                        Teachers Automatically Unassigned from Empty Old Courses
                      </h3>
                    </div>
                    <p style={{ margin: "0 0 10px", fontSize: 12.5, color: "var(--text-muted)" }}>
                      Courses in {preview.source_semester?.number} with 0 active students left will have their instructors removed automatically (saved in snapshot for 1-click Undo).
                    </p>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      {preview.instructors_to_unassign.map((item) => (
                        <div
                          key={item.course_id}
                          style={{
                            padding: "8px 12px",
                            borderRadius: 10,
                            background: "var(--glass-c)",
                            border: "1px solid var(--glass-inner)",
                            fontSize: 12.5,
                          }}
                        >
                          <div style={{ fontWeight: 700 }}>
                            {item.course_name} {item.section_name ? `(${item.section_name})` : ""}
                          </div>
                          <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
                            {item.instructors.map((i) => i.full_name).join(", ")}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* One-Time Student Welcome Message & Execute Footer */}
                <div className="admin-surface" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <div className="form-grid-2">
                    <div>
                      <label className="text-meta" style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>
                        One-Time Student Welcome Banner (Short &amp; Crisp)
                      </label>
                      <input
                        type="text"
                        className="form-input"
                        maxLength={300}
                        value={studentMessage}
                        onChange={(e) => setStudentMessage(e.target.value)}
                        placeholder={preview.default_student_message}
                        style={{ fontSize: 13 }}
                      />
                    </div>
                    <div>
                      <label className="text-meta" style={{ fontSize: 11.5, fontWeight: 600, display: "block", marginBottom: 4 }}>
                        Admin Audit Note (optional)
                      </label>
                      <input
                        type="text"
                        className="form-input"
                        maxLength={500}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="e.g. Fall 2026 to Spring 2027 batch transition"
                        style={{ fontSize: 13 }}
                      />
                    </div>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
                    <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                      Atomic transaction · 100% reversible via <strong>Promotion History &amp; Undo</strong>
                    </span>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={!canExecute}
                      onClick={() => setConfirmExecuteOpen(true)}
                      style={{ padding: "10px 20px", fontSize: 13.5, fontWeight: 700 }}
                    >
                      <GraduationCap size={16} />{" "}
                      {isGraduation
                        ? `Graduate ${liveSummary?.promoted || 0} Student(s)`
                        : `Promote ${liveSummary?.promoted || 0} Student(s) to ${preview.target_semester?.number}`}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        ) : (
          /* Promotion History & Undo Sub-Tab */
          <div className="admin-surface" style={{ padding: 0, overflow: "hidden" }}>
            {loadingHistory ? (
              <SkeletonTable rows={5} columns={5} />
            ) : historyList.length === 0 ? (
              <div style={{ textAlign: "center", padding: "42px 20px", color: "var(--text-muted)", fontSize: 13.5 }}>
                <GraduationCap size={28} color="var(--emerald)" style={{ marginBottom: 10 }} />
                <div>No batch promotions have been executed yet.</div>
              </div>
            ) : (
              <div className="table-container">
                <table>
                  <thead>
                    <tr>
                      <th>Batch Transition</th>
                      <th>Students</th>
                      <th>Enrollments &amp; Faculty</th>
                      <th>Executed By</th>
                      <th>Status / Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyList.map((promo) => {
                      const isRolledBack = promo.status === "rolled_back";
                      return (
                        <tr key={promo.id}>
                          <td>
                            <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                              {promo.department_name}
                            </div>
                            <div style={{ fontSize: 12, color: "var(--text-secondary)", display: "flex", alignItems: "center", gap: 6, marginTop: 2 }}>
                              <span>{promo.source_semester_label}</span>
                              <ArrowRight size={12} color="var(--emerald)" />
                              <span style={{ fontWeight: 600, color: "var(--emerald)" }}>
                                {promo.is_graduation ? "Graduated" : promo.target_semester_label}
                              </span>
                            </div>
                            {promo.notes && (
                              <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
                                {promo.notes}
                              </div>
                            )}
                          </td>
                          <td style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                            {promo.student_count}
                          </td>
                          <td style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                            <div>{promo.archived_enrollments_count} old archived · {promo.created_enrollments_count} new linked</div>
                            {promo.unassigned_instructors_count > 0 && (
                              <div style={{ color: "var(--text-muted)", marginTop: 2 }}>
                                {promo.unassigned_instructors_count} teacher link(s) unassigned
                              </div>
                            )}
                          </td>
                          <td style={{ fontSize: 12.5 }}>
                            <div style={{ fontWeight: 600 }}>{promo.promoted_by_name}</div>
                            <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                              {new Date(promo.created_at).toLocaleString()}
                            </div>
                          </td>
                          <td>
                            {isRolledBack ? (
                              <div>
                                <span className="badge badge-warning">Rolled Back</span>
                                {promo.rolled_back_by_name && (
                                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 3 }}>
                                    by {promo.rolled_back_by_name}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                <span className="badge badge-good">
                                  <CheckCircle2 size={11} /> Completed
                                </span>
                                <button
                                  type="button"
                                  className="btn-secondary"
                                  style={{ padding: "5px 10px", fontSize: 12, color: "var(--danger)" }}
                                  onClick={() =>
                                    setRollbackTarget({ promo, force: false, conflictMessage: "" })
                                  }
                                >
                                  <RotateCcw size={12} /> Undo
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </FadeSwitch>
    </div>
  );
}
