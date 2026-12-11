import { useState, useEffect, useCallback } from "react";
import API from "../../services/api";
import { BookOpen, UserCheck, Users, Edit, Trash, Link as LinkIcon, Plus } from "lucide-react";
import MultiStudentAssignmentForm from "./MultiStudentAssignmentForm";
import CourseDrawer from "./CourseDrawer";
import ConfirmModal from "../ui/ConfirmModal";
import { SkeletonTable } from "../ui/Skeleton";
import { useToast } from "../ui/ToastProvider";
import { FadeSwitch } from "../ui/AnimatedPresence";

export default function CoursesPanel({ user, intent, externalSearch = "", onDataChanged }) {
  const toast = useToast();
  const [subTab, setSubTab] = useState("all"); // "all" | "links" | "enroll"

  const [courses, setCourses] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [students, setStudents] = useState([]);
  const [institutions, setInstitutions] = useState([]);
  const [courseLinks, setCourseLinks] = useState([]);
  const [loading, setLoading] = useState(true);

  const [sortField, setSortField] = useState("name");
  const [sortDesc, setSortDesc] = useState(false);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [splitMounted, setSplitMounted] = useState(false);
  const [editingCourse, setEditingCourse] = useState(null);

  const [enrollCourse, setEnrollCourse] = useState("");
  const [selectedStudentId, setSelectedStudentId] = useState("");
  const [assignmentMode, setAssignmentMode] = useState("single");
  const [enrollLoading, setEnrollLoading] = useState(false);

  const [linkSource, setLinkSource] = useState("");
  const [linkTarget, setLinkTarget] = useState("");
  const [linkType, setLinkType] = useState("theory_lab");

  const [confirmState, setConfirmState] = useState(null);
  const [confirmLoading, setConfirmLoading] = useState(false);

  const fetchCourses = useCallback(async () => {
    setLoading(true);
    try {
      const res = await API.get("/admin/courses/");
      const data = res.data.results || res.data || [];
      setCourses(data);
      if (data.length > 0) setEnrollCourse((prev) => prev || String(data[0].id));
    } catch {
      toast.error("Failed to fetch courses.");
    } finally {
      setLoading(false);
    }
  }, [toast]);

  const fetchCourseLinks = useCallback(async () => {
    try {
      const res = await API.get("/admin/course-links/");
      setCourseLinks(res.data.results || res.data || []);
    } catch {
      // ignore
    }
  }, []);

  const fetchMeta = useCallback(async () => {
    try {
      const [ri, rt, rs] = await Promise.all([
        API.get("/admin/institutions/"),
        API.get("/admin/users/?role=teacher&all=true"),
        API.get("/admin/users/?role=student&all=true"),
      ]);
      setInstitutions(ri.data.results || ri.data || []);
      setTeachers(rt.data.results || rt.data || []);
      setStudents(rs.data.results || rs.data || []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    fetchCourses();
    fetchCourseLinks();
    fetchMeta();
  }, [fetchCourses, fetchCourseLinks, fetchMeta]);

  useEffect(() => {
    if (intent?.openCreateDrawer) {
      setEditingCourse(null);
      setDrawerOpen(true);
      setSplitMounted(true);
    }
  }, [intent]);

  const refreshAll = () => {
    fetchCourses();
    fetchCourseLinks();
    onDataChanged?.();
  };

  const handleManualEnroll = async (e) => {
    e.preventDefault();
    if (!enrollCourse || !selectedStudentId) return;
    setEnrollLoading(true);
    try {
      await API.post("/admin/enrollments/", {
        student: parseInt(selectedStudentId, 10),
        course: parseInt(enrollCourse, 10),
      });
      toast.success("Student enrolled successfully.");
      setSelectedStudentId("");
      refreshAll();
    } catch (err) {
      const msg = err.response?.data?.non_field_errors?.[0] || "";
      toast.error(msg.includes("unique set") ? "Student already enrolled in this course." : msg || "Enrollment failed.");
    } finally {
      setEnrollLoading(false);
    }
  };

  const handleCreateLink = async (e) => {
    e.preventDefault();
    if (!linkSource || !linkTarget) return;
    try {
      await API.post("/admin/course-links/", {
        source_course: parseInt(linkSource, 10),
        target_course: parseInt(linkTarget, 10),
        link_type: linkType,
      });
      toast.success("Course link created.");
      setLinkSource("");
      setLinkTarget("");
      refreshAll();
    } catch (err) {
      toast.error(err.response?.data?.error || "Error creating course link.");
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmState) return;
    setConfirmLoading(true);
    try {
      await confirmState.action();
      setConfirmState(null);
    } finally {
      setConfirmLoading(false);
    }
  };

  const handleSort = (field) => {
    if (sortField === field) setSortDesc(!sortDesc);
    else {
      setSortField(field);
      setSortDesc(false);
    }
  };

  const filteredCourses = courses.filter((c) => {
    if (!externalSearch.trim()) return true;
    const q = externalSearch.toLowerCase();
    const instructorMatch = (c.instructors || []).some(
      (ins) =>
        (ins.full_name || "").toLowerCase().includes(q) ||
        (ins.email || "").toLowerCase().includes(q)
    );
    return (
      (c.name || "").toLowerCase().includes(q) ||
      (c.department?.name || "").toLowerCase().includes(q) ||
      (c.institution?.name || "").toLowerCase().includes(q) ||
      instructorMatch
    );
  });

  const sortedCourses = [...filteredCourses].sort((a, b) => {
    if (sortField === "institution") {
      const cmp = (a.department?.name || "").localeCompare(b.department?.name || "");
      return sortDesc ? -cmp : cmp;
    }
    const valA = a[sortField];
    const valB = b[sortField];
    let cmp = 0;
    if (typeof valA === "string" && typeof valB === "string") cmp = valA.localeCompare(valB);
    else if (valA < valB) cmp = -1;
    else if (valA > valB) cmp = 1;
    return sortDesc ? -cmp : cmp;
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.title}
        description={confirmState?.description}
        confirmLabel={confirmState?.confirmLabel || "Delete"}
        variant="danger"
        loading={confirmLoading}
        onConfirm={handleConfirmDelete}
        onCancel={() => !confirmLoading && setConfirmState(null)}
      />

      {/* Design 2 Segmented Pill Bar */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <div className="admin-subtabs" role="tablist" aria-label="Courses workspace tabs">
          {[
            { id: "all", label: "All Courses", Icon: BookOpen },
            { id: "links", label: "Theory & Lab Links", Icon: LinkIcon },
            { id: "enroll", label: "Enroll Students", Icon: UserCheck },
          ].map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={subTab === id}
              className={`admin-subtab ${subTab === id ? "active" : ""}`}
              onClick={() => setSubTab(id)}
            >
              <Icon size={14} />
              {label}
            </button>
          ))}
        </div>
        <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
          {sortedCourses.length} course{sortedCourses.length === 1 ? "" : "s"}
        </span>
      </div>

      <FadeSwitch activeKey={subTab} fadeOutDuration={150}>
        {subTab === "all" && (
          <div className={splitMounted ? "admin-split-workspace" : ""}>
            <div className="admin-surface" style={{ padding: 0, overflow: "hidden", minWidth: 0 }}>
            {loading ? (
              <div style={{ padding: 20 }}>
                <SkeletonTable rows={5} columns={5} />
              </div>
            ) : (
              <div className="table-container" style={{ border: "none", borderRadius: 0 }}>
                <table>
                  <thead>
                    <tr>
                      <th onClick={() => handleSort("name")} style={{ cursor: "pointer" }}>
                        Course {sortField === "name" ? (sortDesc ? "↓" : "↑") : ""}
                      </th>
                      <th onClick={() => handleSort("institution")} style={{ cursor: "pointer" }}>
                        Dept / Section {sortField === "institution" ? (sortDesc ? "↓" : "↑") : ""}
                      </th>
                      <th>Instructors</th>
                      <th onClick={() => handleSort("enrollment_count")} style={{ cursor: "pointer" }}>
                        Enrolled {sortField === "enrollment_count" ? (sortDesc ? "↓" : "↑") : ""}
                      </th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedCourses.map((c) => {
                      const isEditingRow = drawerOpen && editingCourse?.id === c.id;
                      return (
                        <tr
                          key={c.id}
                          style={{
                            background: isEditingRow ? "rgba(79, 142, 247, 0.12)" : undefined,
                            boxShadow: isEditingRow ? "inset 3px 0 0 #60A5FA" : undefined,
                          }}
                        >
                          <td>
                            <div style={{ fontWeight: 700, fontSize: 14, color: "var(--text-primary)" }}>{c.name}</div>
                            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                              {c.institution?.name}
                            </div>
                          </td>
                          <td>
                            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                              {c.department?.name && (
                                <span
                                  style={{
                                    fontSize: 11.5,
                                    fontWeight: 600,
                                    padding: "3px 9px",
                                    borderRadius: 99,
                                    background: "rgba(129,140,248,0.14)",
                                    border: "1px solid rgba(129,140,248,0.28)",
                                    color: "var(--cyan)",
                                  }}
                                >
                                  {c.department.name}
                                </span>
                              )}
                              {c.section?.name && (
                                <span
                                  style={{
                                    fontSize: 11.5,
                                    fontWeight: 600,
                                    padding: "3px 9px",
                                    borderRadius: 99,
                                    background: "rgba(255,255,255,0.06)",
                                    border: "1px solid rgba(255,255,255,0.10)",
                                    color: "var(--text-secondary)",
                                  }}
                                >
                                  {c.section.name}
                                </span>
                              )}
                            </div>
                          </td>
                          <td>
                            {c.instructors && c.instructors.length > 0 ? (
                              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                {c.instructors.map((ins) => {
                                  const label = ins.full_name || ins.email;
                                  const initials = label.slice(0, 2).toUpperCase();
                                  return (
                                    <div key={ins.id} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                      <span
                                        style={{
                                          width: 22,
                                          height: 22,
                                          borderRadius: "50%",
                                          background: "linear-gradient(135deg, #4F8EF7, #818CF8)",
                                          color: "#fff",
                                          fontSize: 9.5,
                                          fontWeight: 700,
                                          display: "inline-flex",
                                          alignItems: "center",
                                          justifyContent: "center",
                                          flexShrink: 0,
                                        }}
                                      >
                                        {initials}
                                      </span>
                                      <span style={{ fontSize: 12.5, fontWeight: 500, color: "var(--text-primary)" }}>
                                        {label}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <span style={{ color: "var(--text-muted)", fontSize: 12 }}>Unassigned</span>
                            )}
                          </td>
                          <td>
                            <span
                              style={{
                                minWidth: 32,
                                height: 26,
                                padding: "0 10px",
                                borderRadius: 99,
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                                background: "rgba(255,255,255,0.06)",
                                border: "1px solid rgba(148,187,255,0.14)",
                                fontSize: 12,
                                fontWeight: 700,
                                color: "var(--text-primary)",
                              }}
                            >
                              {c.enrollment_count}
                            </span>
                          </td>
                          <td>
                            <div style={{ display: "flex", gap: 8 }}>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCourse(c);
                                  setDrawerOpen(true);
                                  setSplitMounted(true);
                                }}
                                className="btn-secondary"
                                style={{ padding: "6px 13px", fontSize: 12.5, borderRadius: 8 }}
                              >
                                <Edit size={12} /> Edit
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmState({
                                    title: "Delete Course",
                                    description: `Delete "${c.name}" and all associated enrollments and attendance records?`,
                                    confirmLabel: "Delete Course",
                                    action: async () => {
                                      await API.delete(`/admin/courses/${c.id}/`);
                                      toast.success(`Deleted ${c.name}.`);
                                      refreshAll();
                                    },
                                  })
                                }
                                className="btn-danger"
                                style={{ padding: "6px 10px", fontSize: 12.5, borderRadius: 8 }}
                                aria-label={`Delete ${c.name}`}
                              >
                                <Trash size={12} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {sortedCourses.length === 0 && (
                      <tr>
                        <td colSpan="5" style={{ textAlign: "center", padding: "36px 0", color: "var(--text-muted)" }}>
                          No courses match your search.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
            </div>

            <CourseDrawer
              open={drawerOpen}
              onClose={() => setDrawerOpen(false)}
              onExited={() => setSplitMounted(false)}
              course={editingCourse}
              user={user}
              institutions={institutions}
              teachers={teachers}
              courses={courses}
              courseLinks={courseLinks}
              onSaved={refreshAll}
            />
          </div>
        )}

        {subTab === "links" && (
          <div className="admin-surface">
            <form onSubmit={handleCreateLink} style={{ display: "flex", flexDirection: "column", gap: 14, marginBottom: 22 }}>
              <div className="form-grid-3">
                <div>
                  <label>Source Course</label>
                  <select className="form-input" value={linkSource} onChange={(e) => setLinkSource(e.target.value)} required>
                    <option value="">-- Select Source --</option>
                    {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label>Target Course</label>
                  <select className="form-input" value={linkTarget} onChange={(e) => setLinkTarget(e.target.value)} required>
                    <option value="">-- Select Target --</option>
                    {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label>Link Type</label>
                  <select className="form-input" value={linkType} onChange={(e) => setLinkType(e.target.value)} required>
                    <option value="theory_lab">Theory &amp; Lab</option>
                    <option value="parallel">Parallel Sections</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>
              <button type="submit" className="btn-primary" style={{ alignSelf: "flex-start" }}>
                <Plus size={14} /> Create Link
              </button>
            </form>

            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th>Source Course</th>
                    <th>Target Course</th>
                    <th>Type</th>
                    <th>Created By</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {courseLinks.map((link) => (
                    <tr key={link.id}>
                      <td style={{ fontWeight: 600 }}>{link.source_course_name}</td>
                      <td style={{ fontWeight: 600 }}>{link.target_course_name}</td>
                      <td>
                        <span className="badge badge-good">
                          {link.link_type === "theory_lab" ? "Theory & Lab" : link.link_type}
                        </span>
                      </td>
                      <td style={{ color: "var(--text-muted)", fontSize: 12 }}>{link.created_by_email}</td>
                      <td>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmState({
                              title: "Delete Course Link",
                              description: `Remove the link between "${link.source_course_name}" and "${link.target_course_name}"?`,
                              confirmLabel: "Delete Link",
                              action: async () => {
                                await API.delete(`/admin/course-links/${link.id}/`);
                                toast.success("Course link deleted.");
                                refreshAll();
                              },
                            })
                          }
                          className="btn-danger"
                          style={{ padding: "6px 10px" }}
                        >
                          <Trash size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {courseLinks.length === 0 && (
                    <tr>
                      <td colSpan="5" style={{ textAlign: "center", padding: "30px 0", color: "var(--text-muted)" }}>
                        No course links configured.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {subTab === "enroll" && (
          <div className="admin-surface">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 18 }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)" }}>
                Assign Students to Courses
              </div>
              <div className="admin-subtabs">
                <button
                  type="button"
                  className={`admin-subtab ${assignmentMode === "single" ? "active" : ""}`}
                  onClick={() => setAssignmentMode("single")}
                >
                  <UserCheck size={13} /> Single Student
                </button>
                <button
                  type="button"
                  className={`admin-subtab ${assignmentMode === "multi" ? "active" : ""}`}
                  onClick={() => setAssignmentMode("multi")}
                >
                  <Users size={13} /> Batch Assignment
                </button>
              </div>
            </div>

            {assignmentMode === "single" ? (
              <form onSubmit={handleManualEnroll} style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 680 }}>
                <div className="form-grid-2">
                  <div>
                    <label>Target Course</label>
                    <select className="form-input" value={enrollCourse} onChange={(e) => setEnrollCourse(e.target.value)}>
                      {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label>Select Student</label>
                    <select className="form-input" value={selectedStudentId} onChange={(e) => setSelectedStudentId(e.target.value)} required>
                      <option value="">-- Select Student --</option>
                      {students.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.full_name ? `${s.full_name} (${s.email})` : s.email}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <button type="submit" className="btn-primary" style={{ alignSelf: "flex-start" }} disabled={enrollLoading}>
                  <UserCheck size={15} /> {enrollLoading ? "Assigning…" : "Assign Student"}
                </button>
              </form>
            ) : (
              <MultiStudentAssignmentForm
                courses={courses}
                students={students}
                onAssignmentComplete={refreshAll}
                initialCourseId={enrollCourse}
              />
            )}
          </div>
        )}
      </FadeSwitch>
    </div>
  );
}
