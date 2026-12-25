import { useState, useEffect, useCallback, useRef } from "react";
import API from "../../services/api";
import { Plus, UserPlus, Check, Download, AlertTriangle, Users, FileSpreadsheet, Sparkles } from "lucide-react";
import ExcelImportPanel from "./ExcelImportPanel";
import UserDirectory from "./directory/UserDirectory";
import { useToast } from "../ui/ToastProvider";
import { FadeSwitch } from "../ui/AnimatedPresence";

export default function UsersPanel({ user, intent, externalSearch = "", onDataChanged }) {
  const toast = useToast();
  const [subTab, setSubTab] = useState("directory"); // "directory" | "add" | "bulk" | "import"

  // Server-paginated Directory State
  const [users, setUsers] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [fetchError, setFetchError] = useState("");
  const [roleTab, setRoleTab] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("all");
  const [unverifiedOnly, setUnverifiedOnly] = useState(false);
  const [roleCounts, setRoleCounts] = useState({ all: 0, teacher: 0, student: 0, admin: 0 });
  const usersAbortRef = useRef(null);
  const usersSeqRef = useRef(0);

  // Shared metadata
  const [institutions, setInstitutions] = useState([]);
  const [courses, setCourses] = useState([]);
  const [allDepartments, setAllDepartments] = useState([]);

  // Individual Create Form
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [registrationNumber, setRegistrationNumber] = useState("");
  const [role, setRole] = useState("student");
  const [selectedInst, setSelectedInst] = useState("");
  const [departments, setDepartments] = useState([]);
  const [semesters, setSemesters] = useState([]);
  const [sections, setSections] = useState([]);
  const [selectedDept, setSelectedDept] = useState("");
  const [selectedSem, setSelectedSem] = useState("");
  const [selectedSec, setSelectedSec] = useState("");
  const [createLoading, setCreateLoading] = useState(false);

  // Bulk Generator
  const [bulkInst, setBulkInst] = useState("");
  const [bulkDepts, setBulkDepts] = useState([]);
  const [bulkDept, setBulkDept] = useState("");
  const [bulkSems, setBulkSems] = useState([]);
  const [bulkSem, setBulkSem] = useState("");
  const [bulkSecs, setBulkSecs] = useState([]);
  const [bulkSec, setBulkSec] = useState("");
  const [bulkPrefix, setBulkPrefix] = useState("std_");
  const [bulkCount, setBulkCount] = useState(5);
  const [bulkPassword, setBulkPassword] = useState("");
  const [bulkCourse, setBulkCourse] = useState("");
  const [generatedAccounts, setGeneratedAccounts] = useState([]);
  const [bulkLoading, setBulkLoading] = useState(false);

  // Sync top-bar search input into directory search
  useEffect(() => {
    setSearchQuery(externalSearch);
  }, [externalSearch]);

  // Handle navigation intents from Overview shortcuts / Notifications
  useEffect(() => {
    if (!intent) return;
    if (intent.subTab) setSubTab(intent.subTab);
    if (intent.filterUnverified) {
      setSubTab("directory");
      setUnverifiedOnly(true);
      setPage(1);
    }
  }, [intent]);

  // Debounce search input (resets page synchronously when debounced term changes)
  useEffect(() => {
    const trimmed = searchQuery.trim();
    const t = setTimeout(() => {
      if (trimmed !== debouncedSearch) {
        setDebouncedSearch(trimmed);
        setPage(1);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [searchQuery, debouncedSearch]);

  // Synchronous filter setters so page=1 applies in the same render batch (eliminates DRF 404 Invalid page race)
  const handleRoleTabChange = useCallback((nextRole) => {
    setRoleTab(nextRole);
    setPage(1);
  }, []);

  const handleDepartmentFilterChange = useCallback((nextDept) => {
    setDepartmentFilter(nextDept);
    setPage(1);
  }, []);

  const handleUnverifiedOnlyChange = useCallback((nextVal) => {
    setUnverifiedOnly((prev) => (typeof nextVal === "function" ? nextVal(prev) : nextVal));
    setPage(1);
  }, []);

  const fetchCounts = useCallback(async () => {
    try {
      const res = await API.get("/admin/stats/");
      const c = res.data?.counts || {};
      setRoleCounts({
        all: c.total_users ?? 0,
        teacher: c.teachers ?? 0,
        student: c.students ?? 0,
        admin: c.admins ?? 0,
      });
    } catch {
      // ignore count error
    }
  }, []);

  const fetchUsers = useCallback(async () => {
    if (usersAbortRef.current) {
      usersAbortRef.current.abort();
    }
    const ctrl = new AbortController();
    usersAbortRef.current = ctrl;
    const seq = ++usersSeqRef.current;

    setLoadingUsers(true);
    setFetchError("");
    try {
      const params = { page };
      if (roleTab !== "all") params.role = roleTab;
      if (debouncedSearch) params.search = debouncedSearch;
      if (departmentFilter !== "all") params.department = departmentFilter;
      if (unverifiedOnly) params.is_email_verified = "false";

      const res = await API.get("/admin/users/", { params, signal: ctrl.signal });
      if (seq !== usersSeqRef.current) return;
      const results = res.data.results || res.data || [];
      setUsers(results);
      setTotalCount(res.data.count ?? results.length);
      setFetchError("");
    } catch (err) {
      if (
        err?.code === "ERR_CANCELED" ||
        err?.name === "CanceledError" ||
        err?.name === "AbortError" ||
        seq !== usersSeqRef.current
      ) {
        return;
      }
      // Auto-recover if a page > 1 becomes out of range after filtering/deletion
      if (err?.response?.status === 404 && page > 1) {
        setPage(1);
        return;
      }
      const msg = err?.response?.data?.detail || "Failed to fetch user accounts.";
      setFetchError(msg);
      toast.error(msg);
    } finally {
      if (seq === usersSeqRef.current) {
        setLoadingUsers(false);
      }
    }
  }, [page, roleTab, debouncedSearch, departmentFilter, unverifiedOnly, toast]);

  useEffect(() => {
    fetchUsers();
    return () => {
      usersAbortRef.current?.abort();
    };
  }, [fetchUsers]);

  useEffect(() => {
    fetchCounts();
  }, [fetchCounts]);

  useEffect(() => {
    const loadMeta = async () => {
      try {
        const [ri, rc, rd] = await Promise.all([
          API.get("/admin/institutions/"),
          API.get("/admin/courses/?compact=true"),
          API.get("/admin/departments/"),
        ]);
        const insts = ri.data.results || ri.data || [];
        setInstitutions(insts);
        if (!user?.is_superuser && user?.institution) {
          setSelectedInst(String(user.institution));
          setBulkInst(String(user.institution));
        } else if (insts.length > 0) {
          setSelectedInst(String(insts[0].id));
          setBulkInst(String(insts[0].id));
        }
        setCourses(rc.data.results || rc.data || []);
        setAllDepartments(rd.data.results || rd.data || []);
      } catch {
        toast.error("Failed to load institution metadata.");
      }
    };
    loadMeta();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Creation cascades
  useEffect(() => {
    if (selectedInst) {
      API.get(`/admin/departments/?institution=${selectedInst}`).then((r) => {
        const data = r.data.results || r.data || [];
        setDepartments(data);
        setSelectedDept(data.length > 0 ? String(data[0].id) : "");
      });
    } else {
      setDepartments([]);
      setSelectedDept("");
    }
  }, [selectedInst]);

  useEffect(() => {
    if (selectedDept) {
      API.get(`/admin/semesters/?department=${selectedDept}`).then((r) => {
        const data = r.data.results || r.data || [];
        setSemesters(data);
        setSelectedSem(data.length > 0 ? String(data[0].id) : "");
      });
    } else {
      setSemesters([]);
      setSelectedSem("");
    }
  }, [selectedDept]);

  useEffect(() => {
    if (selectedSem) {
      API.get(`/admin/sections/?semester=${selectedSem}`).then((r) => {
        const data = r.data.results || r.data || [];
        setSections(data);
        setSelectedSec(data.length > 0 ? String(data[0].id) : "");
      });
    } else {
      setSections([]);
      setSelectedSec("");
    }
  }, [selectedSem]);

  // Bulk cascades
  useEffect(() => {
    if (bulkInst) {
      API.get(`/admin/departments/?institution=${bulkInst}`).then((r) => {
        const data = r.data.results || r.data || [];
        setBulkDepts(data);
        setBulkDept(data.length > 0 ? String(data[0].id) : "");
      });
    } else {
      setBulkDepts([]);
      setBulkDept("");
    }
  }, [bulkInst]);

  useEffect(() => {
    if (bulkDept) {
      API.get(`/admin/semesters/?department=${bulkDept}`).then((r) => {
        const data = r.data.results || r.data || [];
        setBulkSems(data);
        setBulkSem(data.length > 0 ? String(data[0].id) : "");
      });
    } else {
      setBulkSems([]);
      setBulkSem("");
    }
  }, [bulkDept]);

  useEffect(() => {
    if (bulkSem) {
      API.get(`/admin/sections/?semester=${bulkSem}`).then((r) => {
        const data = r.data.results || r.data || [];
        setBulkSecs(data);
        setBulkSec(data.length > 0 ? String(data[0].id) : "");
      });
    } else {
      setBulkSecs([]);
      setBulkSec("");
    }
  }, [bulkSem]);

  const refreshAll = () => {
    fetchUsers();
    fetchCounts();
    onDataChanged?.();
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    setCreateLoading(true);
    try {
      await API.post("/admin/users/", {
        email,
        password,
        role,
        full_name: fullName.trim() || null,
        registration_number: registrationNumber.trim() || null,
        institution: selectedInst ? parseInt(selectedInst, 10) : null,
        department: (role === "student" || role === "teacher") && selectedDept ? parseInt(selectedDept, 10) : null,
        section: role === "student" && selectedSec ? parseInt(selectedSec, 10) : null,
      });
      toast.success(`Registered ${email}`);
      setFullName("");
      setEmail("");
      setPassword("");
      setRegistrationNumber("");
      refreshAll();
    } catch (err) {
      toast.error(err.response?.data?.email?.[0] || err.response?.data?.error || "Registration error occurred.");
    } finally {
      setCreateLoading(false);
    }
  };

  const handleBulkGenerate = async (e) => {
    e.preventDefault();
    setBulkLoading(true);
    try {
      const res = await API.post("/admin/users/bulk-generate/", {
        section_id: parseInt(bulkSec, 10),
        count: parseInt(bulkCount, 10),
        prefix: bulkPrefix.trim(),
        password: bulkPassword.trim() || null,
        course_id: bulkCourse ? parseInt(bulkCourse, 10) : null,
      });
      setGeneratedAccounts(res.data.users || []);
      toast.success(res.data.message || `Generated ${res.data.users?.length || bulkCount} student accounts.`);
      setBulkPrefix("std_");
      setBulkCount(5);
      setBulkPassword("");
      setBulkCourse("");
      refreshAll();
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to bulk generate accounts.");
    } finally {
      setBulkLoading(false);
    }
  };

  const downloadCredentialsAsCSV = () => {
    if (!generatedAccounts.length) return;
    let csv = "Email Address,Generated Password,Department,Semester,Section,Auto-Enrolled Course\n";
    generatedAccounts.forEach((a) => {
      csv += `${a.email},${a.password},${a.department_name},${a.semester_number},${a.section_name},${a.enrolled_course || "None"}\n`;
    });
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "generated_student_credentials.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Direct Sub-Tabs */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <div className="admin-subtabs" role="tablist" aria-label="User workspace tabs">
          {[
            { id: "directory", label: "Directory", Icon: Users },
            { id: "add", label: "Add User", Icon: UserPlus },
            { id: "bulk", label: "Bulk Generate", Icon: Sparkles },
            { id: "import", label: "Excel Import", Icon: FileSpreadsheet },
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
          {totalCount} matching accounts
        </span>
      </div>

      <FadeSwitch activeKey={subTab} fadeOutDuration={150}>
        {subTab === "directory" && (
          <UserDirectory
            users={users}
            totalCount={totalCount}
            page={page}
            pageSize={50}
            onPageChange={setPage}
            loading={loadingUsers}
            fetchError={fetchError}
            onRetry={fetchUsers}
            roleTab={roleTab}
            setRoleTab={handleRoleTabChange}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            departmentFilter={departmentFilter}
            setDepartmentFilter={handleDepartmentFilterChange}
            unverifiedOnly={unverifiedOnly}
            setUnverifiedOnly={handleUnverifiedOnlyChange}
            counts={roleCounts}
            institutions={institutions}
            departments={allDepartments}
            onRefresh={refreshAll}
            onOpenOnboarding={() => setSubTab("add")}
          />
        )}

        {subTab === "add" && (
          <div className="admin-surface">
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 18 }}>
              <div style={{ width: 40, height: 40, borderRadius: 10, background: "rgba(79,142,247,0.15)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <UserPlus size={20} color="var(--emerald)" />
              </div>
              <div>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>Register Individual User</h2>
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-muted)" }}>Create a student, faculty, or admin account</p>
              </div>
            </div>

            <form onSubmit={handleRegister} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div className="form-grid-2">
                <div>
                  <label>Full Name</label>
                  <input type="text" className="form-input" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="e.g. Alice Smith" />
                </div>
                <div>
                  <label>Email</label>
                  <input type="email" className="form-input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="user@mit.edu" required />
                </div>
              </div>

              <div className="form-grid-2">
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <label>Registration Number</label>
                    {role === "student" && email.includes("@") && !registrationNumber && (
                      <span style={{ fontSize: 11, color: "var(--emerald)", fontWeight: 600 }}>
                        Auto: {email.split("@")[0].trim().toUpperCase()}
                      </span>
                    )}
                  </div>
                  <input
                    type="text"
                    className="form-input"
                    value={registrationNumber}
                    onChange={(e) => setRegistrationNumber(e.target.value)}
                    placeholder={role === "student" && email.includes("@") ? `Blank = ${email.split("@")[0].trim().toUpperCase()}` : "Optional"}
                  />
                </div>
                <div>
                  <label>Password</label>
                  <input type="password" className="form-input" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required />
                </div>
              </div>

              <div className="form-grid-2">
                <div>
                  <label>Role</label>
                  <select className="form-input" value={role} onChange={(e) => setRole(e.target.value)}>
                    <option value="student">Student</option>
                    <option value="teacher">Teacher</option>
                    <option value="admin">Administrator</option>
                  </select>
                </div>
                <div>
                  <label>Institution</label>
                  <select className="form-input" value={selectedInst} onChange={(e) => setSelectedInst(e.target.value)} disabled={!user?.is_superuser}>
                    {user?.is_superuser ? (
                      <>
                        <option value="">-- Global (No Institution) --</option>
                        {institutions.map((i) => (
                          <option key={i.id} value={String(i.id)}>{i.name}</option>
                        ))}
                      </>
                    ) : (
                      institutions
                        .filter((i) => i.id === user?.institution)
                        .map((i) => (
                          <option key={i.id} value={String(i.id)}>{i.name}</option>
                        ))
                    )}
                  </select>
                </div>
              </div>

              {role === "student" && (
                <div style={{ background: "rgba(255,255,255,0.03)", padding: 12, borderRadius: 10, border: "1px solid rgba(255,255,255,0.08)" }}>
                  {selectedInst && departments.length === 0 && (
                    <div className="alert alert-warning" style={{ marginBottom: 10 }}>
                      <AlertTriangle size={14} /> No departments yet. Set up hierarchy under Institutions first.
                    </div>
                  )}
                  <div className="form-grid-3">
                    <div>
                      <label>Department</label>
                      <select className="form-input" value={selectedDept} onChange={(e) => setSelectedDept(e.target.value)} disabled={!departments.length}>
                        <option value="">Select</option>
                        {departments.map((d) => <option key={d.id} value={String(d.id)}>{d.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label>Semester</label>
                      <select className="form-input" value={selectedSem} onChange={(e) => setSelectedSem(e.target.value)} disabled={!selectedDept || !semesters.length}>
                        <option value="">Select</option>
                        {semesters.map((s) => <option key={s.id} value={String(s.id)}>Sem {s.number}</option>)}
                      </select>
                    </div>
                    <div>
                      <label>Section</label>
                      <select className="form-input" value={selectedSec} onChange={(e) => setSelectedSec(e.target.value)} disabled={!selectedSem || !sections.length}>
                        <option value="">Select</option>
                        {sections.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {role === "teacher" && (
                <div>
                  <label>Department</label>
                  <select className="form-input" value={selectedDept} onChange={(e) => setSelectedDept(e.target.value)}>
                    <option value="">-- Select Department --</option>
                    {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button type="submit" className="btn-primary" disabled={createLoading}>
                  <Plus size={15} /> {createLoading ? "Creating…" : "Register User"}
                </button>
              </div>
            </form>
          </div>
        )}

        {subTab === "bulk" && (
          <div className="admin-surface">
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 18 }}>
              <div style={{ width: 40, height: 40, borderRadius: 10, background: "rgba(129,140,248,0.15)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <Sparkles size={20} color="var(--cyan)" />
              </div>
              <div>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>Bulk Student Generator</h2>
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-muted)" }}>Auto-create student accounts for a section and optionally enroll them</p>
              </div>
            </div>

            <form onSubmit={handleBulkGenerate} style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 680 }}>
              <div className="form-grid-2">
                <div>
                  <label>Institution</label>
                  <select className="form-input" value={bulkInst} onChange={(e) => setBulkInst(e.target.value)}>
                    <option value="">--</option>
                    {institutions.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                  </select>
                </div>
                <div>
                  <label>Department</label>
                  <select className="form-input" value={bulkDept} onChange={(e) => setBulkDept(e.target.value)} disabled={!bulkInst}>
                    <option value="">--</option>
                    {bulkDepts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </div>
              </div>

              <div className="form-grid-2">
                <div>
                  <label>Semester</label>
                  <select className="form-input" value={bulkSem} onChange={(e) => setBulkSem(e.target.value)} disabled={!bulkDept}>
                    <option value="">--</option>
                    {bulkSems.map((s) => <option key={s.id} value={s.id}>{s.number}</option>)}
                  </select>
                </div>
                <div>
                  <label>Section</label>
                  <select className="form-input" value={bulkSec} onChange={(e) => setBulkSec(e.target.value)} disabled={!bulkSem}>
                    <option value="">--</option>
                    {bulkSecs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
              </div>

              <div className="form-grid-3">
                <div>
                  <label>Email Prefix</label>
                  <input type="text" className="form-input" value={bulkPrefix} onChange={(e) => setBulkPrefix(e.target.value)} placeholder="std_" required />
                </div>
                <div>
                  <label>Count (max 100)</label>
                  <input type="number" className="form-input" min="1" max="100" value={bulkCount} onChange={(e) => setBulkCount(e.target.value)} required />
                </div>
                <div>
                  <label>Auto-Enroll Course (optional)</label>
                  <select className="form-input" value={bulkCourse} onChange={(e) => setBulkCourse(e.target.value)}>
                    <option value="">None</option>
                    {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 6 }}>
                <button type="submit" className="btn-primary" disabled={bulkLoading || !bulkSec}>
                  {bulkLoading ? "Generating…" : "Generate Accounts"}
                </button>
              </div>
            </form>

            {generatedAccounts.length > 0 && (
              <div className="ui-fade-in" style={{ marginTop: 20, padding: 18, background: "rgba(79,142,247,0.06)", border: "1px solid rgba(79,142,247,0.25)", borderRadius: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                  <h4 style={{ margin: 0, color: "var(--emerald)", display: "flex", alignItems: "center", gap: 8 }}>
                    <Check size={16} /> Generated Credentials ({generatedAccounts.length})
                  </h4>
                  <button type="button" className="btn-secondary" style={{ padding: "6px 12px", fontSize: 12.5 }} onClick={downloadCredentialsAsCSV}>
                    <Download size={14} /> Download CSV
                  </button>
                </div>
                <div className="table-container" style={{ maxHeight: 240, overflowY: "auto" }}>
                  <table>
                    <thead>
                      <tr><th>Email</th><th>Password</th></tr>
                    </thead>
                    <tbody>
                      {generatedAccounts.map((acc, idx) => (
                        <tr key={idx}>
                          <td style={{ fontWeight: 600 }}>{acc.email}</td>
                          <td><code style={{ background: "rgba(79,142,247,0.1)", color: "var(--emerald)", padding: "2px 7px", borderRadius: 5, fontSize: 12 }}>{acc.password}</code></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {subTab === "import" && (
          <div className="admin-surface">
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 18 }}>
              <div style={{ width: 40, height: 40, borderRadius: 10, background: "rgba(79,142,247,0.15)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <FileSpreadsheet size={20} color="var(--emerald)" />
              </div>
              <div>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>Excel / CSV Batch Import</h2>
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-muted)" }}>Validate with dry-run preview before importing accounts</p>
              </div>
            </div>
            <ExcelImportPanel user={user} onImportComplete={refreshAll} />
          </div>
        )}
      </FadeSwitch>
    </div>
  );
}
