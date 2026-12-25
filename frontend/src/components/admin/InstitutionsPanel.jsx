import { useState, useEffect, useCallback } from "react";
import API from "../../services/api";
import {
  Plus, School, Edit, Trash, Check, X, ChevronDown, ChevronRight,
  BookOpen, Layers, Layout, AlertTriangle, GraduationCap
} from "lucide-react";
import ConfirmModal from "../ui/ConfirmModal";
import { SkeletonTable } from "../ui/Skeleton";
import { useToast } from "../ui/ToastProvider";
import AnimatedPresence, { FadeSwitch } from "../ui/AnimatedPresence";

function InlineEdit({ value, onChange, onSave, onCancel, placeholder }) {
  return (
    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
      <input
        type="text"
        className="form-input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onSave();
          if (e.key === "Escape") onCancel();
        }}
        placeholder={placeholder}
        style={{ padding: "5px 10px", fontSize: 13 }}
        autoFocus
      />
      <button type="button" onClick={onSave} className="btn-primary" style={{ padding: "5px 10px", fontSize: 12 }} title="Confirm">
        <Check size={13} /> Save
      </button>
      <button type="button" onClick={onCancel} className="btn-secondary" style={{ padding: "5px 9px" }} title="Cancel">
        <X size={13} />
      </button>
    </div>
  );
}

function SectionRow({ section, onAskDelete, onEdit }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(section.name);
  const save = async () => {
    await onEdit(section.id, val);
    setEditing(false);
  };

  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        padding: "8px 12px",
        background: "rgba(255,255,255,0.04)",
        borderRadius: 8,
        border: "1px solid rgba(255,255,255,0.08)",
      }}
    >
      {editing ? (
        <InlineEdit
          value={val}
          onChange={setVal}
          onSave={save}
          onCancel={() => {
            setVal(section.name);
            setEditing(false);
          }}
          placeholder="Section name"
        />
      ) : (
        <span style={{ fontSize: 13, color: "var(--text-primary)" }}>{section.name}</span>
      )}
      {!editing && (
        <div style={{ display: "flex", gap: 4 }}>
          <button type="button" onClick={() => setEditing(true)} className="btn-secondary" style={{ padding: "4px 8px", fontSize: 12 }}>
            <Edit size={11} />
          </button>
          <button type="button" onClick={() => onAskDelete(section)} className="btn-danger" style={{ padding: "4px 8px" }}>
            <Trash size={11} />
          </button>
        </div>
      )}
    </div>
  );
}

function SemesterBlock({ semester, institutionId, departmentId, onAskDeleteSemester, onEditSemester, onPromoteSemester, askConfirm, toast }) {
  const [open, setOpen] = useState(false);
  const [sections, setSections] = useState([]);
  const [newSectionName, setNewSectionName] = useState("");
  const [addingSection, setAddingSection] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editVal, setEditVal] = useState(String(semester.number));

  const loadSections = useCallback(async () => {
    const res = await API.get(`/admin/sections/?semester=${semester.id}`);
    setSections(res.data.results || res.data || []);
  }, [semester.id]);

  useEffect(() => {
    if (open) loadSections();
  }, [open, loadSections]);

  const addSection = async () => {
    if (!newSectionName.trim()) return;
    await API.post("/admin/sections/", { name: newSectionName.trim(), semester: semester.id });
    setNewSectionName("");
    setAddingSection(false);
    toast.success("Section added.");
    loadSections();
  };

  const askDeleteSection = (sec) => {
    askConfirm({
      title: "Delete Section",
      description: `Delete "${sec.name}"? Enrolled students in this section will be unassigned.`,
      confirmLabel: "Delete Section",
      action: async () => {
        await API.delete(`/admin/sections/${sec.id}/`);
        toast.success("Section deleted.");
        loadSections();
      },
    });
  };

  const editSection = async (id, name) => {
    await API.patch(`/admin/sections/${id}/`, { name });
    toast.success("Section updated.");
    loadSections();
  };

  const saveSemesterEdit = async () => {
    await onEditSemester(semester.id, parseInt(editVal, 10));
    setEditing(false);
  };

  return (
    <div style={{ marginBottom: 8, border: "1px solid rgba(255,255,255,0.08)", borderRadius: 10, overflow: "hidden" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "8px 12px",
          background: "rgba(255,255,255,0.05)",
          cursor: "pointer",
          flexWrap: "wrap",
          gap: 8,
        }}
        onClick={() => !editing && setOpen(!open)}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {open ? <ChevronDown size={14} color="var(--emerald)" /> : <ChevronRight size={14} color="var(--emerald)" />}
          {editing ? (
            <InlineEdit
              value={editVal}
              onChange={setEditVal}
              onSave={saveSemesterEdit}
              onCancel={() => {
                setEditVal(String(semester.number));
                setEditing(false);
              }}
              placeholder="Semester number"
            />
          ) : (
            <span style={{ fontWeight: 600, fontSize: 13 }}>Semester {semester.number}</span>
          )}
        </div>
        {!editing && (
          <div style={{ display: "flex", gap: 4 }} onClick={(e) => e.stopPropagation()}>
            {onPromoteSemester && (
              <button
                type="button"
                onClick={() =>
                  onPromoteSemester({
                    institutionId,
                    departmentId,
                    semesterId: semester.id,
                  })
                }
                className="btn-secondary"
                style={{
                  padding: "3px 8px",
                  fontSize: 11.5,
                  color: "var(--emerald)",
                  borderColor: "var(--tier-safe-border)",
                }}
                title="Promote this semester batch to the next semester"
              >
                <GraduationCap size={12} /> Promote
              </button>
            )}
            <button type="button" onClick={() => setEditing(true)} className="btn-secondary" style={{ padding: "3px 7px" }}>
              <Edit size={11} />
            </button>
            <button type="button" onClick={() => onAskDeleteSemester(semester)} className="btn-danger" style={{ padding: "3px 7px" }}>
              <Trash size={11} />
            </button>
          </div>
        )}
      </div>

      <AnimatedPresence show={open} duration={170}>
        <div style={{ padding: 12, display: "flex", flexDirection: "column", gap: 6, background: "rgba(255,255,255,0.02)" }}>
          {sections.length === 0 && !addingSection && (
            <p style={{ color: "var(--text-muted)", fontSize: 12, margin: "0 0 6px 0" }}>No sections yet.</p>
          )}
          {sections.map((sec) => (
            <SectionRow key={sec.id} section={sec} onAskDelete={askDeleteSection} onEdit={editSection} />
          ))}
          {addingSection ? (
            <div style={{ display: "flex", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
              <input
                className="form-input"
                value={newSectionName}
                onChange={(e) => setNewSectionName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addSection()}
                placeholder="e.g. Section A"
                style={{ padding: "6px 10px", fontSize: 13 }}
                autoFocus
              />
              <button type="button" onClick={addSection} className="btn-primary" style={{ padding: "5px 10px", fontSize: 13 }}>Add</button>
              <button type="button" onClick={() => { setAddingSection(false); setNewSectionName(""); }} className="btn-secondary" style={{ padding: "5px 9px" }}>
                <X size={13} />
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setAddingSection(true)} className="btn-secondary" style={{ display: "flex", alignItems: "center", gap: 5, padding: "5px 10px", fontSize: 12, alignSelf: "flex-start", marginTop: 4 }}>
              <Plus size={12} /> Add Section
            </button>
          )}
        </div>
      </AnimatedPresence>
    </div>
  );
}

function DepartmentBlock({ dept, institutionId, onAskDeleteDept, onEditDept, onPromoteSemester, askConfirm, toast }) {
  const [open, setOpen] = useState(false);
  const [semesters, setSemesters] = useState([]);
  const [addingSem, setAddingSem] = useState(false);
  const [newSemNum, setNewSemNum] = useState("");
  const [editing, setEditing] = useState(false);
  const [editVal, setEditVal] = useState(dept.name);

  const loadSemesters = useCallback(async () => {
    const res = await API.get(`/admin/semesters/?department=${dept.id}`);
    setSemesters(res.data.results || res.data || []);
  }, [dept.id]);

  useEffect(() => {
    if (open) loadSemesters();
  }, [open, loadSemesters]);

  const addSemester = async () => {
    const num = parseInt(newSemNum, 10);
    if (!num || num < 1) return;
    await API.post("/admin/semesters/", { number: num, department: dept.id });
    setNewSemNum("");
    setAddingSem(false);
    toast.success(`Semester ${num} added.`);
    loadSemesters();
  };

  const askDeleteSemester = (sem) => {
    askConfirm({
      title: "Delete Semester",
      description: `Delete Semester ${sem.number} and all its sections?`,
      confirmLabel: "Delete Semester",
      action: async () => {
        await API.delete(`/admin/semesters/${sem.id}/`);
        toast.success("Semester deleted.");
        loadSemesters();
      },
    });
  };

  const editSemester = async (id, number) => {
    await API.patch(`/admin/semesters/${id}/`, { number });
    toast.success("Semester updated.");
    loadSemesters();
  };

  const saveDeptEdit = async () => {
    await onEditDept(dept.id, editVal);
    setEditing(false);
  };

  return (
    <div style={{ marginBottom: 10, border: "1px solid rgba(255,255,255,0.10)", borderRadius: 12, overflow: "hidden" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "10px 14px",
          background: "rgba(255,255,255,0.06)",
          cursor: "pointer",
          flexWrap: "wrap",
          gap: 8,
        }}
        onClick={() => !editing && setOpen(!open)}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {open ? <ChevronDown size={15} color="var(--cyan)" /> : <ChevronRight size={15} color="var(--cyan)" />}
          <BookOpen size={14} color="var(--cyan)" />
          {editing ? (
            <InlineEdit
              value={editVal}
              onChange={setEditVal}
              onSave={saveDeptEdit}
              onCancel={() => {
                setEditVal(dept.name);
                setEditing(false);
              }}
              placeholder="Department name"
            />
          ) : (
            <span style={{ fontWeight: 600, fontSize: 14 }}>{dept.name}</span>
          )}
        </div>
        {!editing && (
          <div style={{ display: "flex", gap: 4 }} onClick={(e) => e.stopPropagation()}>
            <button type="button" onClick={() => setEditing(true)} className="btn-secondary" style={{ padding: "4px 8px" }}>
              <Edit size={12} />
            </button>
            <button type="button" onClick={() => onAskDeleteDept(dept)} className="btn-danger" style={{ padding: "4px 8px" }}>
              <Trash size={12} />
            </button>
          </div>
        )}
      </div>

      <AnimatedPresence show={open} duration={170}>
        <div style={{ padding: 14, background: "rgba(255,255,255,0.02)" }}>
          {semesters.length === 0 && !addingSem && (
            <p style={{ color: "var(--text-muted)", fontSize: 12, margin: "0 0 8px 0" }}>
              No semesters yet. Add one below.
            </p>
          )}
          {semesters.map((sem) => (
            <SemesterBlock
              key={sem.id}
              semester={sem}
              institutionId={institutionId}
              departmentId={dept.id}
              onAskDeleteSemester={askDeleteSemester}
              onEditSemester={editSemester}
              onPromoteSemester={onPromoteSemester}
              askConfirm={askConfirm}
              toast={toast}
            />
          ))}
          {addingSem ? (
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
              <input
                type="number"
                className="form-input"
                value={newSemNum}
                onChange={(e) => setNewSemNum(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addSemester()}
                placeholder="Semester number"
                style={{ padding: "7px 12px", fontSize: 13, maxWidth: 200 }}
                autoFocus
                min={1}
              />
              <button type="button" onClick={addSemester} className="btn-primary" style={{ padding: "6px 12px", fontSize: 13 }}>Add</button>
              <button type="button" onClick={() => { setAddingSem(false); setNewSemNum(""); }} className="btn-secondary" style={{ padding: "6px 9px" }}>
                <X size={13} />
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setAddingSem(true)} className="btn-secondary" style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 12px", fontSize: 12, marginTop: 8 }}>
              <Plus size={13} /> Add Semester
            </button>
          )}
        </div>
      </AnimatedPresence>
    </div>
  );
}

function InstitutionBlock({ inst, onAskDelete, onEdit, onPromoteSemester, askConfirm, toast }) {
  const [open, setOpen] = useState(false);
  const [depts, setDepts] = useState([]);
  const [addingDept, setAddingDept] = useState(false);
  const [newDeptName, setNewDeptName] = useState("");
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState(inst.name);
  const [editSlug, setEditSlug] = useState(inst.slug);
  const [editDomain, setEditDomain] = useState(inst.domain || "");
  const [savingInst, setSavingInst] = useState(false);

  const loadDepts = useCallback(async () => {
    const res = await API.get(`/admin/departments/?institution=${inst.id}`);
    setDepts(res.data.results || res.data || []);
  }, [inst.id]);

  useEffect(() => {
    if (open) loadDepts();
  }, [open, loadDepts]);

  const addDept = async () => {
    if (!newDeptName.trim()) return;
    await API.post("/admin/departments/", { name: newDeptName.trim(), institution: inst.id });
    setNewDeptName("");
    setAddingDept(false);
    toast.success("Department added.");
    loadDepts();
  };

  const askDeleteDept = (dept) => {
    askConfirm({
      title: "Delete Department",
      description: `Delete department "${dept.name}" and its semesters/sections?`,
      confirmLabel: "Delete Department",
      action: async () => {
        await API.delete(`/admin/departments/${dept.id}/`);
        toast.success("Department deleted.");
        loadDepts();
      },
    });
  };

  const editDept = async (id, name) => {
    await API.patch(`/admin/departments/${id}/`, { name });
    toast.success("Department updated.");
    loadDepts();
  };

  const saveInstEdit = async () => {
    setSavingInst(true);
    try {
      await onEdit(inst.id, editName, editSlug, editDomain);
      setEditing(false);
      toast.success("Institution updated.");
    } catch (err) {
      const data = err.response?.data;
      toast.error(data?.detail || data?.slug?.[0] || data?.name?.[0] || "Failed to update institution.");
    } finally {
      setSavingInst(false);
    }
  };

  return (
    <div style={{ border: "1px solid var(--glass-border)", borderRadius: 14, overflow: "hidden", marginBottom: 14 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "14px 18px",
          background: "var(--glass-c)",
          cursor: "pointer",
          flexWrap: "wrap",
          gap: 10,
        }}
        onClick={() => !editing && setOpen(!open)}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {open ? <ChevronDown size={17} color="var(--emerald)" /> : <ChevronRight size={17} color="var(--emerald)" />}
          <School size={18} color="var(--emerald)" />
          {editing ? (
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }} onClick={(e) => e.stopPropagation()}>
              <input className="form-input" value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Name" style={{ padding: "6px 12px", width: 180 }} autoFocus />
              <input className="form-input" value={editSlug} onChange={(e) => setEditSlug(e.target.value)} placeholder="slug" style={{ padding: "6px 12px", width: 110 }} />
              <input className="form-input" value={editDomain} onChange={(e) => setEditDomain(e.target.value)} placeholder="Domain (e.g. mit.edu)" style={{ padding: "6px 12px", width: 160 }} />
              <button type="button" onClick={saveInstEdit} disabled={savingInst} className="btn-primary" style={{ padding: "6px 12px", fontSize: 12.5 }}>
                <Check size={14} /> {savingInst ? "Saving…" : "Save"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setEditName(inst.name);
                  setEditSlug(inst.slug);
                  setEditDomain(inst.domain || "");
                }}
                className="btn-secondary"
                style={{ padding: "6px 10px" }}
              >
                <X size={14} />
              </button>
            </div>
          ) : (
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{inst.name}</div>
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                <code style={{ color: "var(--cyan)", fontSize: 11 }}>{inst.slug}</code> · Domain:{" "}
                <code style={{ color: "var(--purple)", fontSize: 11 }}>{inst.domain || `${inst.slug}.edu`}</code> ·{" "}
                {inst.user_count} users · {inst.course_count} courses
              </div>
            </div>
          )}
        </div>
        {!editing && (onEdit || onAskDelete) && (
          <div style={{ display: "flex", gap: 6 }} onClick={(e) => e.stopPropagation()}>
            {onEdit && (
              <button type="button" onClick={() => setEditing(true)} className="btn-secondary" style={{ padding: "6px 10px", fontSize: 12 }}>
                <Edit size={13} /> Edit
              </button>
            )}
            {onAskDelete && (
              <button type="button" onClick={() => onAskDelete(inst)} className="btn-danger" style={{ padding: "6px 10px", fontSize: 12 }}>
                <Trash size={13} /> Delete
              </button>
            )}
          </div>
        )}
      </div>

      <AnimatedPresence show={open} duration={170}>
        <div style={{ padding: "16px 18px", background: "rgba(255,255,255,0.02)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <Layers size={14} color="var(--cyan)" />
            <span style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em" }}>
              Departments
            </span>
          </div>

          {depts.length === 0 && !addingDept && (
            <div className="alert alert-warning" style={{ marginBottom: 12 }}>
              <AlertTriangle size={15} />
              No departments yet. Add at least one department → semester → section before onboarding students.
            </div>
          )}

          {depts.map((dept) => (
            <DepartmentBlock
              key={dept.id}
              dept={dept}
              institutionId={inst.id}
              onAskDeleteDept={askDeleteDept}
              onEditDept={editDept}
              onPromoteSemester={onPromoteSemester}
              askConfirm={askConfirm}
              toast={toast}
            />
          ))}

          {addingDept ? (
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
              <input
                className="form-input"
                value={newDeptName}
                onChange={(e) => setNewDeptName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addDept()}
                placeholder="e.g. Computer Science"
                style={{ padding: "8px 12px", fontSize: 13 }}
                autoFocus
              />
              <button type="button" onClick={addDept} className="btn-primary" style={{ padding: "7px 14px" }}>Add</button>
              <button type="button" onClick={() => { setAddingDept(false); setNewDeptName(""); }} className="btn-secondary" style={{ padding: "7px 10px" }}>
                <X size={14} />
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setAddingDept(true)} className="btn-secondary" style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 14px", fontSize: 13, marginTop: 4 }}>
              <Plus size={14} /> Add Department
            </button>
          )}
        </div>
      </AnimatedPresence>
    </div>
  );
}

export default function InstitutionsPanel({ user, intent, searchFilter = "", onDataChanged, onPromoteSemester }) {
  const toast = useToast();
  const [subTab, setSubTab] = useState("hierarchy"); // "hierarchy" | "create"
  const [institutions, setInstitutions] = useState([]);
  const [loadingList, setLoadingList] = useState(true);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [domain, setDomain] = useState("");
  const [creating, setCreating] = useState(false);

  const [confirmState, setConfirmState] = useState(null);
  const [confirmLoading, setConfirmLoading] = useState(false);

  const isSuper = user?.is_superuser;

  const fetchInstitutions = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await API.get("/admin/institutions/");
      const data = res.data.results || res.data || [];
      setInstitutions(data.sort((a, b) => a.name.localeCompare(b.name)));
    } catch {
      toast.error("Failed to fetch institutions.");
    } finally {
      setLoadingList(false);
    }
  }, [toast]);

  useEffect(() => {
    fetchInstitutions();
  }, [fetchInstitutions]);

  useEffect(() => {
    if (intent?.openCreate && isSuper) {
      setSubTab("create");
    }
  }, [intent, isSuper]);

  const handleCreate = async (e) => {
    e.preventDefault();
    setCreating(true);
    try {
      await API.post("/admin/institutions/", {
        name,
        slug: slug.toLowerCase(),
        domain: domain.trim().toLowerCase() || `${slug.toLowerCase()}.edu`,
      });
      toast.success(`Created ${name}.`);
      setName("");
      setSlug("");
      setDomain("");
      setSubTab("hierarchy");
      fetchInstitutions();
      onDataChanged?.();
    } catch (err) {
      toast.error(err.response?.data?.slug?.[0] || err.response?.data?.name?.[0] || "Error creating institution.");
    } finally {
      setCreating(false);
    }
  };

  const handleEdit = async (id, newName, newSlug, newDomain) => {
    await API.put(`/admin/institutions/${id}/`, {
      name: newName,
      slug: newSlug.toLowerCase(),
      domain: newDomain.trim().toLowerCase(),
    });
    fetchInstitutions();
    onDataChanged?.();
  };

  const askDeleteInstitution = (inst) => {
    setConfirmState({
      title: "Delete Institution",
      description: `Delete "${inst.name}" and ALL associated departments, courses, and users? This cannot be undone.`,
      confirmLabel: "Delete Institution",
      action: async () => {
        await API.delete(`/admin/institutions/${inst.id}/`);
        toast.success(`Deleted ${inst.name}.`);
        fetchInstitutions();
        onDataChanged?.();
      },
    });
  };

  const runConfirmed = async () => {
    if (!confirmState) return;
    setConfirmLoading(true);
    try {
      await confirmState.action();
      setConfirmState(null);
    } catch {
      toast.error("Action failed.");
    } finally {
      setConfirmLoading(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.title}
        description={confirmState?.description}
        confirmLabel={confirmState?.confirmLabel || "Delete"}
        variant="danger"
        loading={confirmLoading}
        onConfirm={runConfirmed}
        onCancel={() => !confirmLoading && setConfirmState(null)}
      />

      {/* Direct Sub-Tabs */}
      {isSuper && (
        <div className="admin-subtabs" role="tablist" aria-label="Institutions tabs" style={{ alignSelf: "flex-start" }}>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "hierarchy"}
            className={`admin-subtab ${subTab === "hierarchy" ? "active" : ""}`}
            onClick={() => setSubTab("hierarchy")}
          >
            <Layout size={14} /> Hierarchy ({institutions.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "create"}
            className={`admin-subtab ${subTab === "create" ? "active" : ""}`}
            onClick={() => setSubTab("create")}
          >
            <Plus size={14} /> Create Institution
          </button>
        </div>
      )}

      <FadeSwitch activeKey={subTab} fadeOutDuration={150}>
        {isSuper && subTab === "create" && (
          <div className="admin-surface">
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 18 }}>
              <div style={{ width: 40, height: 40, borderRadius: 10, background: "rgba(79,142,247,0.15)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <School size={20} color="var(--emerald)" />
              </div>
              <div>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>Create New Institution</h2>
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-muted)" }}>Add a new top-level university tenant</p>
              </div>
            </div>
            <form onSubmit={handleCreate} style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 520 }}>
              <div>
                <label>Institution Name</label>
                <input
                  type="text"
                  className="form-input"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setSlug(e.target.value.toLowerCase().replace(/\s+/g, "-"));
                  }}
                  placeholder="e.g. COMSATS University"
                  required
                />
              </div>
              <div className="form-grid-2">
                <div>
                  <label>Slug Identifier</label>
                  <input type="text" className="form-input" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="e.g. comsats" required />
                </div>
                <div>
                  <label>Email Domain (optional)</label>
                  <input type="text" className="form-input" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="e.g. comsats.edu.pk" />
                </div>
              </div>
              <button type="submit" className="btn-primary" style={{ alignSelf: "flex-start" }} disabled={creating}>
                <Plus size={16} /> {creating ? "Creating…" : "Add Institution"}
              </button>
            </form>
          </div>
        )}

        {subTab === "hierarchy" && (
          <div className="admin-surface">
            {loadingList ? (
              <SkeletonTable rows={4} columns={3} />
            ) : institutions.length === 0 ? (
              <p className="text-meta" style={{ textAlign: "center", padding: "32px 0" }}>
                No institutions yet.{isSuper ? " Switch to Create Institution to add one." : " Contact your global admin."}
              </p>
            ) : (
              institutions
                .filter((i) => !searchFilter.trim() || i.name.toLowerCase().includes(searchFilter.toLowerCase()) || i.slug.toLowerCase().includes(searchFilter.toLowerCase()))
                .map((inst) => (
                  <InstitutionBlock
                    key={inst.id}
                    inst={inst}
                    onAskDelete={isSuper ? askDeleteInstitution : null}
                    onEdit={isSuper ? handleEdit : null}
                    onPromoteSemester={onPromoteSemester}
                    askConfirm={setConfirmState}
                    toast={toast}
                  />
                ))
            )}
          </div>
        )}
      </FadeSwitch>
    </div>
  );
}
