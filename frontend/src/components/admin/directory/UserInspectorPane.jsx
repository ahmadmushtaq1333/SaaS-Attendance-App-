import { useEffect, useState } from "react";
import API from "../../../services/api";
import {
  User, BookOpen, Smartphone,
  Trash2, Edit3, Save, X,
  Building, Copy, Check, ArrowLeft, RefreshCw, AlertTriangle, Fingerprint
} from "lucide-react";
import ConfirmModal from "../../ui/ConfirmModal";
import { useToast } from "../../ui/ToastProvider";
import { FadeSwitch } from "../../ui/AnimatedPresence";

export default function UserInspectorPane({
  user,
  institutions = [],
  onRefresh,
  onCloseMobile,
  isMobile = false,
}) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);

  const [editFullName, setEditFullName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editRole, setEditRole] = useState("student");
  const [editInst, setEditInst] = useState("");
  const [editDept, setEditDept] = useState("");
  const [editSem, setEditSem] = useState("");
  const [editSec, setEditSec] = useState("");
  const [editRegNum, setEditRegNum] = useState("");
  const [editIsActive, setEditIsActive] = useState(true);
  const [editIsEmailVerified, setEditIsEmailVerified] = useState(false);
  const [newPassword, setNewPassword] = useState("");

  const [depts, setDepts] = useState([]);
  const [sems, setSems] = useState([]);
  const [secs, setSecs] = useState([]);

  const [actionLoading, setActionLoading] = useState(false);
  const [confirmState, setConfirmState] = useState(null);

  // Close edit mode cleanly when switching selected user
  useEffect(() => {
    setIsEditing(false);
  }, [user?.id]);

  // Cascade fetches while in edit mode without clobbering hydrated selections
  useEffect(() => {
    if (!isEditing || !editInst) {
      setDepts([]);
      return;
    }
    let cancelled = false;
    API.get(`/admin/departments/?institution=${editInst}`).then((r) => {
      if (cancelled) return;
      setDepts(r.data.results || r.data || []);
    });
    return () => {
      cancelled = true;
    };
  }, [isEditing, editInst]);

  useEffect(() => {
    if (!isEditing || !editDept) {
      setSems([]);
      return;
    }
    let cancelled = false;
    API.get(`/admin/semesters/?department=${editDept}`).then((r) => {
      if (cancelled) return;
      setSems(r.data.results || r.data || []);
    });
    return () => {
      cancelled = true;
    };
  }, [isEditing, editDept]);

  useEffect(() => {
    if (!isEditing || !editSem) {
      setSecs([]);
      return;
    }
    let cancelled = false;
    API.get(`/admin/sections/?semester=${editSem}`).then((r) => {
      if (cancelled) return;
      setSecs(r.data.results || r.data || []);
    });
    return () => {
      cancelled = true;
    };
  }, [isEditing, editSem]);

  const runConfirmedAction = async () => {
    if (!confirmState) return;
    setActionLoading(true);
    try {
      await confirmState.action();
      setConfirmState(null);
    } finally {
      setActionLoading(false);
    }
  };

  if (!user) {
    return (
      <FadeSwitch activeKey="empty" fadeOutDuration={140}>
        <div
          style={{
            minHeight: 380,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: 24,
            color: "var(--text-muted)",
            textAlign: "center",
          }}
        >
          <div
            style={{
              width: 56,
              height: 56,
              borderRadius: 16,
              background: "rgba(37, 99, 235, 0.08)",
              border: "1px solid var(--glass-border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              marginBottom: 14,
            }}
          >
            <User size={26} color="var(--emerald)" />
          </div>
          <h3 style={{ margin: "0 0 6px 0", fontSize: 16, color: "var(--text-primary)" }}>No User Selected</h3>
          <p style={{ margin: 0, fontSize: 13, maxWidth: 260 }}>
            Select an account on the left to inspect or edit credentials, section, and passkey security.
          </p>
        </div>
      </FadeSwitch>
    );
  }

  const roleColors = {
    admin: { bg: "rgba(124, 58, 237, 0.14)", text: "var(--purple)", border: "rgba(124, 58, 237, 0.28)" },
    teacher: { bg: "rgba(37, 99, 235, 0.14)", text: "var(--emerald)", border: "rgba(37, 99, 235, 0.28)" },
    student: { bg: "rgba(16, 185, 129, 0.14)", text: "#10B981", border: "rgba(16, 185, 129, 0.28)" },
  };
  const roleStyle = roleColors[user.role] || roleColors.student;

  const copyEmail = () => {
    navigator.clipboard.writeText(user.email);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const startEditing = () => {
    setEditFullName(user.full_name || "");
    setEditEmail(user.email || "");
    setEditRole(user.role || "student");
    setEditInst(
      user.computed_institution
        ? String(user.computed_institution)
        : user.institution
          ? String(user.institution)
          : ""
    );
    setEditDept(
      user.computed_department
        ? String(user.computed_department)
        : user.department
          ? String(user.department)
          : ""
    );
    setEditSem(user.computed_semester ? String(user.computed_semester) : "");
    setEditSec(user.section ? String(user.section) : "");
    setEditRegNum(user.registration_number || "");
    setEditIsActive(user.is_active ?? true);
    setEditIsEmailVerified(user.is_email_verified ?? false);
    setNewPassword("");
    setIsEditing(true);
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    setActionLoading(true);
    try {
      const payload = {
        full_name: editFullName.trim() || null,
        role: editRole,
        registration_number: editRegNum.trim() || null,
        institution: editInst ? parseInt(editInst, 10) : null,
        department: (editRole === "student" || editRole === "teacher") && editDept ? parseInt(editDept, 10) : null,
        section: editRole === "student" && editSec ? parseInt(editSec, 10) : null,
        is_active: editIsActive,
        is_email_verified: editIsEmailVerified,
      };
      if (editEmail.trim().toLowerCase() !== (user.email || "").trim().toLowerCase()) {
        payload.email = editEmail.trim();
      }
      if (newPassword.trim()) payload.password = newPassword.trim();

      await API.patch(`/admin/users/${user.id}/`, payload);
      toast.success("Account updated.");
      setIsEditing(false);
      onRefresh?.();
    } catch (err) {
      const data = err.response?.data;
      toast.error(data?.email?.[0] || data?.registration_number?.[0] || data?.error || "Failed to update account.");
    } finally {
      setActionLoading(false);
    }
  };

  const openResetDevice = () =>
    setConfirmState({
      title: "Reset Device Binding",
      description: `Reset device binding for ${user.email}? The student will bind a new device on their next attendance scan.`,
      confirmLabel: "Reset Device",
      variant: "danger",
      action: async () => {
        try {
          const res = await API.post(`/admin/users/${user.id}/reset-device/`);
          toast.success(res.data?.message || "Device binding reset.");
          onRefresh?.();
        } catch {
          toast.error("Failed to reset device binding.");
        }
      },
    });

  const openResetPasskey = () =>
    setConfirmState({
      title: "Reset Biometric Passkey",
      description: `Reset passkey for ${user.email}?\n\nUse this if the student lost or replaced their phone. They will register a new passkey on next sign-in.`,
      confirmLabel: "Reset Passkey",
      variant: "danger",
      action: async () => {
        try {
          const res = await API.post(`/admin/users/${user.id}/reset-passkey/`);
          toast.success(res.data?.message || "Passkey reset.");
          onRefresh?.();
        } catch {
          toast.error("Failed to reset passkey.");
        }
      },
    });

  const openResetDailyLock = () =>
    setConfirmState({
      title: "Clear Daily Device Lock",
      description: `Clear today's daily device lock for ${user.email}? They will be allowed to sign in from a different device today.`,
      confirmLabel: "Clear Daily Lock",
      variant: "primary",
      action: async () => {
        try {
          const res = await API.post(`/admin/users/${user.id}/reset-daily-lock/`);
          toast.success(res.data?.message || "Daily lock cleared.");
          onRefresh?.();
        } catch {
          toast.error("Failed to clear daily lock.");
        }
      },
    });

  const openDeleteUser = () =>
    setConfirmState({
      title: "Delete User Account",
      description: `Permanently delete ${user.email}? This removes enrollments and attendance history and cannot be undone.`,
      confirmLabel: "Delete Account",
      variant: "danger",
      action: async () => {
        try {
          await API.delete(`/admin/users/${user.id}/`);
          toast.success(`Deleted ${user.email}.`);
          onRefresh?.();
          onCloseMobile?.();
        } catch {
          toast.error("Failed to delete user account.");
        }
      },
    });

  const formattedDate = user.date_joined
    ? new Date(user.date_joined).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })
    : "Unknown";

  const assignedCourses = user.assigned_courses || [];

  const editPane = (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: "var(--text-primary)" }}>
              Edit {user.role === "student" ? "Student" : user.role === "teacher" ? "Faculty" : "User"} Info
            </h2>
            <p style={{ margin: "2px 0 0", fontSize: 12.5, color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {user.full_name || user.email}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setIsEditing(false)}
            className="btn-secondary"
            style={{ padding: 7, borderRadius: 9 }}
            aria-label="Close edit mode"
          >
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSaveEdit} style={{ display: "flex", flexDirection: "column", gap: 13 }}>
          <div>
            <label>Full Name</label>
            <input
              type="text"
              className="form-input"
              value={editFullName}
              onChange={(e) => setEditFullName(e.target.value)}
              placeholder="e.g. Zara Ahmed"
            />
          </div>

          <div>
            <label>Email Address</label>
            <input
              type="email"
              className="form-input"
              value={editEmail}
              onChange={(e) => setEditEmail(e.target.value)}
              required
            />
          </div>

          <div className="form-grid-2">
            <div>
              <label>Role</label>
              <select
                className="form-input"
                value={editRole}
                onChange={(e) => setEditRole(e.target.value)}
              >
                <option value="student">Student</option>
                <option value="teacher">Faculty / Teacher</option>
                <option value="admin">Administrator</option>
              </select>
            </div>
            <div>
              <label>Registration No</label>
              <input
                type="text"
                className="form-input"
                value={editRegNum}
                onChange={(e) => setEditRegNum(e.target.value)}
                placeholder="Auto / Optional"
              />
            </div>
          </div>

          {/* Hierarchy Block */}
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
              Academic Assignment
            </div>
            <div className="form-grid-2">
              <div>
                <label>Institution</label>
                <select
                  className="form-input"
                  value={editInst}
                  onChange={(e) => {
                    setEditInst(e.target.value);
                    setEditDept("");
                    setEditSem("");
                    setEditSec("");
                  }}
                >
                  <option value="">Unassigned</option>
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
                  value={editDept}
                  onChange={(e) => {
                    setEditDept(e.target.value);
                    setEditSem("");
                    setEditSec("");
                  }}
                  disabled={!editInst}
                >
                  <option value="">Unassigned</option>
                  {depts.map((d) => (
                    <option key={d.id} value={String(d.id)}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {editRole === "student" && (
              <div className="form-grid-2">
                <div>
                  <label>Semester</label>
                  <select
                    className="form-input"
                    value={editSem}
                    onChange={(e) => {
                      setEditSem(e.target.value);
                      setEditSec("");
                    }}
                    disabled={!editDept}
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
                    value={editSec}
                    onChange={(e) => setEditSec(e.target.value)}
                    disabled={!editSem}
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
            )}
          </div>

          <div>
            <label>Reset Password</label>
            <input
              type="password"
              className="form-input"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Leave blank to keep current password"
            />
          </div>

          <div
            style={{
              background: "var(--glass-c)",
              border: "1px solid var(--glass-border)",
              borderRadius: 12,
              padding: "10px 13px",
              display: "flex",
              alignItems: "center",
              gap: 18,
              flexWrap: "wrap",
            }}
          >
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, cursor: "pointer", margin: 0 }}>
              <input type="checkbox" checked={editIsActive} onChange={(e) => setEditIsActive(e.target.checked)} />
              Account Active
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, cursor: "pointer", margin: 0 }}>
              <input type="checkbox" checked={editIsEmailVerified} onChange={(e) => setEditIsEmailVerified(e.target.checked)} />
              Email Verified
            </label>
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
            <button type="button" className="btn-secondary" onClick={() => setIsEditing(false)} disabled={actionLoading}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={actionLoading}>
              <Save size={14} /> {actionLoading ? "Saving…" : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
  );

  // ── Default Inspector View ────────────────────────────────────────────────────
  const viewPane = (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>

      {isMobile && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, paddingBottom: 10, borderBottom: "1px solid var(--glass-border)" }}>
          <button
            type="button"
            onClick={onCloseMobile}
            className="btn-secondary"
            style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px", fontSize: 13, borderRadius: 8 }}
          >
            <ArrowLeft size={14} /> Back to Directory
          </button>
        </div>
      )}

      {/* Header */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              background: roleStyle.bg,
              border: `1px solid ${roleStyle.border}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 17,
              fontWeight: 700,
              color: roleStyle.text,
              flexShrink: 0,
            }}
          >
            {(user.full_name || user.email)?.charAt(0).toUpperCase()}
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {user.full_name || user.email}
              </h3>
              <button
                type="button"
                onClick={copyEmail}
                title="Copy email"
                aria-label="Copy email address"
                style={{ background: "none", border: "none", cursor: "pointer", color: copied ? "var(--emerald)" : "var(--text-muted)", padding: 2, display: "inline-flex" }}
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {user.email}
            </div>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            onClick={startEditing}
            className="btn-secondary"
            style={{ padding: "6px 11px", fontSize: 12, borderRadius: 8 }}
          >
            <Edit3 size={12} /> Edit
          </button>
          <button
            type="button"
            onClick={openDeleteUser}
            disabled={actionLoading}
            className="btn-danger"
            style={{ padding: "6px 9px", borderRadius: 8, fontSize: 12 }}
            title="Delete User"
            aria-label="Delete user"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {/* Status Badges */}
      <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
        <span style={{ background: roleStyle.bg, color: roleStyle.text, border: `1px solid ${roleStyle.border}`, fontSize: 11, fontWeight: 700, textTransform: "uppercase", padding: "2px 8px", borderRadius: 6 }}>
          {user.role === "teacher" ? "Faculty" : user.role}
        </span>
        <span style={{ background: user.is_active ? "rgba(16,185,129,0.12)" : "rgba(239,68,68,0.12)", color: user.is_active ? "#10B981" : "#EF4444", fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 6 }}>
          {user.is_active ? "Active" : "Inactive"}
        </span>
        <span style={{ background: user.is_email_verified ? "rgba(37,99,235,0.12)" : "rgba(217,119,6,0.12)", color: user.is_email_verified ? "var(--emerald)" : "var(--warning)", fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 6 }}>
          {user.is_email_verified ? "Verified" : "Pending OTP"}
        </span>
        {user.role === "student" && user.registration_number && (
          <span style={{ background: "rgba(16,185,129,0.12)", color: "#10B981", border: "1px solid rgba(16,185,129,0.25)", fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 6 }}>
            {user.registration_number}
          </span>
        )}
      </div>

      {/* Organization Credentials */}
      <div style={{ background: "var(--glass-c)", border: "1px solid var(--glass-border)", borderRadius: 12, padding: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 10 }}>
          <Building size={14} color="var(--purple)" />
          <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--text-primary)" }}>Organization</span>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, fontSize: 12 }}>
          <div>
            <div style={{ fontSize: 10, color: "var(--text-muted)", textTransform: "uppercase" }}>Institution</div>
            <div style={{ fontWeight: 600, marginTop: 2 }}>{user.institution_name || "Unassigned"}</div>
          </div>
          <div>
            <div style={{ fontSize: 10, color: "var(--text-muted)", textTransform: "uppercase" }}>Department</div>
            <div style={{ fontWeight: 600, marginTop: 2 }}>{user.department_name || "Unassigned"}</div>
          </div>
          {user.role === "student" && (
            <div>
              <div style={{ fontSize: 10, color: "var(--text-muted)", textTransform: "uppercase" }}>Semester &amp; Section</div>
              <div style={{ fontWeight: 600, marginTop: 2 }}>
                {user.semester_number ? `Sem ${user.semester_number}` : "—"} {user.section_name ? `(${user.section_name})` : ""}
              </div>
            </div>
          )}
          <div>
            <div style={{ fontSize: 10, color: "var(--text-muted)", textTransform: "uppercase" }}>Joined</div>
            <div style={{ fontWeight: 600, marginTop: 2 }}>{formattedDate}</div>
          </div>
        </div>
      </div>

      {/* Teacher Courses */}
      {user.role === "teacher" && (
        <div style={{ background: "var(--glass-c)", border: "1px solid var(--glass-border)", borderRadius: 12, padding: 14 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <BookOpen size={14} color="var(--emerald)" />
              <span style={{ fontSize: 12.5, fontWeight: 700 }}>Assigned Courses</span>
            </div>
            <span className="badge badge-good">{assignedCourses.length}</span>
          </div>
          {assignedCourses.length === 0 ? (
            <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, color: "var(--text-muted)" }}>
              <AlertTriangle size={14} color="var(--warning)" /> No courses assigned yet.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {assignedCourses.map((c) => (
                <div key={c.id} style={{ padding: "8px 10px", borderRadius: 8, background: "rgba(255,255,255,0.04)", border: "1px solid var(--glass-border)", fontSize: 12.5, fontWeight: 600 }}>
                  {c.name}
                  <div style={{ fontSize: 11, fontWeight: 400, color: "var(--text-muted)" }}>
                    {c.department_name || "General"} {c.section_name ? `• ${c.section_name}` : ""}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Student Device & Passkey Security */}
      {user.role === "student" && (
        <div style={{ background: "var(--glass-c)", border: "1px solid var(--glass-border)", borderRadius: 12, padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <Smartphone size={14} color="var(--emerald)" />
            <span style={{ fontSize: 12.5, fontWeight: 700 }}>Device &amp; Passkey Security</span>
          </div>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            <div style={{ fontSize: 12 }}>
              <div style={{ fontWeight: 600 }}>{user.has_bound_device ? "Mobile Device Bound" : "No Mobile Device Bound"}</div>
              <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                {user.has_passkey ? "Biometric passkey active" : "No passkey registered"}
              </div>
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {user.has_bound_device && (
                <button type="button" onClick={openResetDevice} disabled={actionLoading} className="btn-secondary" style={{ padding: "5px 9px", fontSize: 11.5 }}>
                  <RefreshCw size={11} /> Reset Device
                </button>
              )}
              <button type="button" onClick={openResetDailyLock} disabled={actionLoading} className="btn-secondary" style={{ padding: "5px 9px", fontSize: 11.5 }}>
                <RefreshCw size={11} /> Clear Daily Lock
              </button>
              {user.has_passkey && (
                <button type="button" onClick={openResetPasskey} disabled={actionLoading} className="btn-secondary" style={{ padding: "5px 9px", fontSize: 11.5, color: "var(--purple)" }}>
                  <Fingerprint size={11} /> Reset Passkey
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.title}
        description={confirmState?.description}
        confirmLabel={confirmState?.confirmLabel}
        variant={confirmState?.variant || "danger"}
        loading={actionLoading}
        onConfirm={runConfirmedAction}
        onCancel={() => !actionLoading && setConfirmState(null)}
      />
      <FadeSwitch activeKey={`${user.id}-${isEditing ? "edit" : "view"}`} fadeOutDuration={140}>
        {isEditing ? editPane : viewPane}
      </FadeSwitch>
    </>
  );
}
