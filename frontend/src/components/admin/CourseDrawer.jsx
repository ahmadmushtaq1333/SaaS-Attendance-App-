import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import API from "../../services/api";
import { X, Plus, Link as LinkIcon, Save } from "lucide-react";
import { useToast } from "../ui/ToastProvider";
import AnimatedPresence, { FadeSwitch } from "../ui/AnimatedPresence";

export default function CourseDrawer({
  open,
  onClose,
  onExited,
  course = null, // null => Create mode, object => Edit mode
  user,
  institutions = [],
  teachers = [],
  courses = [],
  courseLinks = [],
  onSaved,
}) {
  const toast = useToast();
  const isEdit = Boolean(course);

  const [isNarrow, setIsNarrow] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 1120
  );

  useEffect(() => {
    const onResize = () => setIsNarrow(window.innerWidth < 1120);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const [name, setName] = useState("");
  const [instId, setInstId] = useState("");
  const [deptId, setDeptId] = useState("");
  const [semId, setSemId] = useState("");
  const [secId, setSecId] = useState("");
  const [selectedTeacherIds, setSelectedTeacherIds] = useState([]);
  const [teacherPickerId, setTeacherPickerId] = useState("");

  const [linkEnabled, setLinkEnabled] = useState(false);
  const [existingLinkObj, setExistingLinkObj] = useState(null);
  const [linkTargetId, setLinkTargetId] = useState("");
  const [linkType, setLinkType] = useState("theory_lab");

  const [depts, setDepts] = useState([]);
  const [sems, setSems] = useState([]);
  const [secs, setSecs] = useState([]);
  const [saving, setSaving] = useState(false);

  // Hydrate cleanly whenever drawer opens or target course changes
  useEffect(() => {
    if (!open) return;
    if (course) {
      setName(course.name || "");
      const cInst = course.institution?.id ? String(course.institution.id) : "";
      const cDept = course.department?.id ? String(course.department.id) : "";
      const cSem = course.section?.semester ? String(course.section.semester) : "";
      const cSec = course.section?.id ? String(course.section.id) : "";
      setInstId(cInst);
      setDeptId(cDept);
      setSemId(cSem);
      setSecId(cSec);
      setSelectedTeacherIds((course.instructors || []).map((i) => i.id));

      const foundLink = courseLinks.find(
        (l) => l.source_course === course.id || l.target_course === course.id
      );
      if (foundLink) {
        setExistingLinkObj(foundLink);
        setLinkEnabled(true);
        setLinkTargetId(
          String(
            foundLink.source_course === course.id
              ? foundLink.target_course
              : foundLink.source_course
          )
        );
        setLinkType(foundLink.link_type || "theory_lab");
      } else {
        setExistingLinkObj(null);
        setLinkEnabled(false);
        setLinkTargetId("");
        setLinkType("theory_lab");
      }
    } else {
      const defaultInst =
        !user?.is_superuser && user?.institution
          ? String(user.institution)
          : institutions[0]?.id
            ? String(institutions[0].id)
            : "";
      setName("");
      setInstId(defaultInst);
      setDeptId("");
      setSemId("");
      setSecId("");
      setSelectedTeacherIds([]);
      setExistingLinkObj(null);
      setLinkEnabled(false);
      setLinkTargetId("");
      setLinkType("theory_lab");
    }
    setTeacherPickerId("");
  }, [open, course, user, institutions, courseLinks]);

  // Fetch cascade options cleanly without overwriting hydrated edit IDs
  useEffect(() => {
    if (!open || !instId) {
      setDepts([]);
      return;
    }
    let cancelled = false;
    API.get(`/admin/departments/?institution=${instId}`).then((r) => {
      if (cancelled) return;
      const data = r.data.results || r.data || [];
      setDepts(data);
      setDeptId((prev) => {
        if (prev && data.some((d) => String(d.id) === prev)) return prev;
        return !course && data.length > 0 ? String(data[0].id) : prev;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [open, instId, course]);

  useEffect(() => {
    if (!open || !deptId) {
      setSems([]);
      return;
    }
    let cancelled = false;
    API.get(`/admin/semesters/?department=${deptId}`).then((r) => {
      if (cancelled) return;
      const data = r.data.results || r.data || [];
      setSems(data);
      setSemId((prev) => {
        if (prev && data.some((s) => String(s.id) === prev)) return prev;
        return !course && data.length > 0 ? String(data[0].id) : prev;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [open, deptId, course]);

  useEffect(() => {
    if (!open || !semId) {
      setSecs([]);
      return;
    }
    let cancelled = false;
    API.get(`/admin/sections/?semester=${semId}`).then((r) => {
      if (cancelled) return;
      const data = r.data.results || r.data || [];
      setSecs(data);
      setSecId((prev) => {
        if (prev && data.some((s) => String(s.id) === prev)) return prev;
        return !course && data.length > 0 ? String(data[0].id) : prev;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [open, semId, course]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [open, saving, onClose]);

  const handleInstChange = (val) => {
    setInstId(val);
    setDeptId("");
    setSemId("");
    setSecId("");
  };

  const handleDeptChange = (val) => {
    setDeptId(val);
    setSemId("");
    setSecId("");
  };

  const handleSemChange = (val) => {
    setSemId(val);
    setSecId("");
  };

  const addInstructor = (idStr) => {
    const id = parseInt(idStr, 10);
    if (!id || selectedTeacherIds.includes(id)) return;
    setSelectedTeacherIds((prev) => [...prev, id]);
    setTeacherPickerId("");
  };

  const removeInstructor = (id) => {
    setSelectedTeacherIds((prev) => prev.filter((t) => t !== id));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim() || !instId || !deptId) {
      toast.error("Course title, institution, and department are required.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        institution: parseInt(instId, 10),
        department: parseInt(deptId, 10),
        section: secId ? parseInt(secId, 10) : null,
        teacher_ids: selectedTeacherIds,
      };

      let savedCourse;
      if (isEdit) {
        const res = await API.put(`/admin/courses/${course.id}/`, payload);
        savedCourse = res.data;
      } else {
        const res = await API.post("/admin/courses/", payload);
        savedCourse = res.data;
      }

      const courseId = savedCourse?.id || course?.id;

      // Sync Theory & Lab link
      if (!linkEnabled && existingLinkObj) {
        await API.delete(`/admin/course-links/${existingLinkObj.id}/`);
      } else if (linkEnabled && linkTargetId && courseId) {
        const targetIdInt = parseInt(linkTargetId, 10);
        const sameAsExisting =
          existingLinkObj &&
          ((existingLinkObj.source_course === courseId && existingLinkObj.target_course === targetIdInt) ||
            (existingLinkObj.target_course === courseId && existingLinkObj.source_course === targetIdInt)) &&
          existingLinkObj.link_type === linkType;

        if (!sameAsExisting && targetIdInt !== courseId) {
          if (existingLinkObj) {
            await API.delete(`/admin/course-links/${existingLinkObj.id}/`);
          }
          await API.post("/admin/course-links/", {
            source_course: courseId,
            target_course: targetIdInt,
            link_type: linkType,
          });
        }
      }

      toast.success(isEdit ? "Course updated." : "Course created.");
      onSaved?.();
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to save course.");
    } finally {
      setSaving(false);
    }
  };

  const availableTeachers = teachers.filter((t) => !selectedTeacherIds.includes(t.id));
  const linkedCourseName =
    linkTargetId &&
    courses.find((c) => String(c.id) === String(linkTargetId))?.name;

  const panelCard = (
    <div
      role="dialog"
      aria-modal={isNarrow ? "true" : undefined}
      aria-label={isEdit ? "Edit Course" : "Create Course"}
      className="admin-surface"
      style={{
        width: isNarrow ? "min(420px, 100vw)" : "100%",
        height: isNarrow ? "100%" : "auto",
        borderRadius: isNarrow ? "16px 0 0 16px" : 16,
        padding: 22,
        display: "flex",
        flexDirection: "column",
        gap: 16,
        overflowY: "auto",
        position: isNarrow ? "relative" : "sticky",
        top: isNarrow ? undefined : 20,
      }}
    >
      <FadeSwitch activeKey={course ? `course-${course.id}` : "new-course"} fadeOutDuration={140} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: "var(--text-primary)" }}>
            {isEdit ? "Edit Course" : "Create Course"}
          </h2>
          <p style={{ margin: "2px 0 0", fontSize: 12.5, color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {isEdit ? course.name : "Configure hierarchy, co-instructors & link"}
          </p>
        </div>
        <button
          type="button"
          onClick={() => !saving && onClose()}
          className="btn-secondary"
          style={{ padding: 7, borderRadius: 9 }}
          aria-label="Close course editor"
        >
          <X size={15} />
        </button>
      </div>

      <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div>
          <label>Course Title</label>
          <input
            type="text"
            className="form-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. CS-204 Data Structures"
            required
          />
        </div>

        <div className="form-grid-2">
          <div>
            <label>Institution</label>
            <select
              className="form-input"
              value={instId}
              onChange={(e) => handleInstChange(e.target.value)}
              disabled={!user?.is_superuser}
            >
              <option value="">Select</option>
              {institutions.map((i) => (
                <option key={i.id} value={String(i.id)}>
                  {i.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label>Department</label>
            <select
              className="form-input"
              value={deptId}
              onChange={(e) => handleDeptChange(e.target.value)}
              required
              disabled={!instId}
            >
              <option value="">Select</option>
              {depts.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="form-grid-2">
          <div>
            <label>Semester</label>
            <select
              className="form-input"
              value={semId}
              onChange={(e) => handleSemChange(e.target.value)}
              disabled={!deptId}
            >
              <option value="">Select</option>
              {sems.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  Sem {s.number}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label>Section</label>
            <select
              className="form-input"
              value={secId}
              onChange={(e) => setSecId(e.target.value)}
              disabled={!semId}
            >
              <option value="">Select</option>
              {secs.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Co-Instructors Card (Design 2 style) */}
        <div
          style={{
            background: "var(--glass-c)",
            border: "1px solid var(--glass-border)",
            borderRadius: 12,
            padding: 13,
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-primary)" }}>
            Co-Instructors ({selectedTeacherIds.length})
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {selectedTeacherIds.length === 0 ? (
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>No instructors assigned</span>
            ) : (
              selectedTeacherIds.map((tId, idx) => {
                const t = teachers.find((x) => x.id === tId);
                const label = t?.full_name || t?.email || `Teacher #${tId}`;
                return (
                  <span
                    key={tId}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "4px 9px",
                      borderRadius: 8,
                      background: "rgba(37, 99, 235, 0.12)",
                      border: "1px solid rgba(37, 99, 235, 0.28)",
                      color: "var(--text-primary)",
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    {idx === 0 && (
                      <span style={{ fontSize: 9.5, color: "var(--emerald)", textTransform: "uppercase" }}>
                        Primary
                      </span>
                    )}
                    {label}
                    <button
                      type="button"
                      onClick={() => removeInstructor(tId)}
                      aria-label={`Remove ${label}`}
                      style={{
                        background: "none",
                        border: "none",
                        color: "var(--text-muted)",
                        cursor: "pointer",
                        padding: 0,
                        display: "flex",
                      }}
                    >
                      <X size={12} />
                    </button>
                  </span>
                );
              })
            )}
          </div>

          <select
            className="form-input"
            value={teacherPickerId}
            onChange={(e) => addInstructor(e.target.value)}
            style={{ fontSize: 12.5, padding: "7px 10px" }}
          >
            <option value="">+ Add Instructor…</option>
            {availableTeachers.map((t) => (
              <option key={t.id} value={String(t.id)}>
                {t.full_name ? `${t.full_name} (${t.email})` : t.email}
              </option>
            ))}
          </select>
        </div>

        {/* Theory & Lab Link Card (Design 2 style) */}
        <div
          style={{
            background: "var(--glass-c)",
            border: "1px solid var(--glass-border)",
            borderRadius: 12,
            padding: 13,
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <LinkIcon size={14} color="var(--emerald)" />
              <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--text-primary)" }}>
                Theory &amp; Lab Link
              </span>
            </div>
            <input
              type="checkbox"
              checked={linkEnabled}
              onChange={(e) => setLinkEnabled(e.target.checked)}
              aria-label="Enable Theory and Lab Link"
            />
          </div>

          {linkEnabled && (
            <div className="ui-fade-in" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {linkedCourseName && (
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--emerald)",
                    background: "rgba(37, 99, 235, 0.08)",
                    border: "1px solid rgba(37, 99, 235, 0.22)",
                    borderRadius: 8,
                    padding: "6px 10px",
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    fontWeight: 600,
                  }}
                >
                  <LinkIcon size={12} /> Linked to {linkedCourseName}
                </div>
              )}
              <select
                className="form-input"
                value={linkTargetId}
                onChange={(e) => setLinkTargetId(e.target.value)}
                style={{ fontSize: 12.5, padding: "7px 10px" }}
              >
                <option value="">-- Select Paired Course --</option>
                {courses
                  .filter((c) => !course || c.id !== course.id)
                  .map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
              </select>
              <select
                className="form-input"
                value={linkType}
                onChange={(e) => setLinkType(e.target.value)}
                style={{ fontSize: 12.5, padding: "7px 10px" }}
              >
                <option value="theory_lab">Theory &amp; Lab</option>
                <option value="parallel">Parallel Sections</option>
                <option value="other">Other</option>
              </select>
            </div>
          )}
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 10,
            paddingTop: 12,
            borderTop: "1px solid var(--glass-border)",
          }}
        >
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {isEdit ? <Save size={14} /> : <Plus size={14} />}
            {saving ? "Saving…" : isEdit ? "Save Changes" : "Create Course"}
          </button>
        </div>
      </form>
      </FadeSwitch>
    </div>
  );

  // On desktop: render cleanly as a separate right-hand glass card with enter/exit fade.
  // On smaller viewports: render via Portal as a clean slide-over drawer.
  if (!isNarrow) {
    return (
      <AnimatedPresence
        show={open}
        duration={180}
        enterClass="ui-fade-in"
        exitClass="ui-fade-out"
        onExited={onExited}
      >
        {panelCard}
      </AnimatedPresence>
    );
  }

  return createPortal(
    <AnimatedPresence
      show={open}
      duration={210}
      enterClass="ui-backdrop-in"
      exitClass="ui-backdrop-out"
      onExited={onExited}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1100,
        background: "rgba(6, 11, 24, 0.55)",
        backdropFilter: "blur(6px)",
        display: "flex",
        justifyContent: "flex-end",
      }}
    >
      <div
        onClick={(e) => {
          if (e.target === e.currentTarget && !saving) onClose();
        }}
        className={open ? "ui-drawer-in" : "ui-drawer-out"}
        style={{ width: "100%", height: "100%", display: "flex", justifyContent: "flex-end" }}
      >
        {panelCard}
      </div>
    </AnimatedPresence>,
    document.body
  );
}
