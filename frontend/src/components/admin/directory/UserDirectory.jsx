import { useState, useMemo, useEffect } from "react";
import API from "../../../services/api";
import UserListPane from "./UserListPane";
import UserInspectorPane from "./UserInspectorPane";
import AnimatedPresence from "../../ui/AnimatedPresence";
import ConfirmModal from "../../ui/ConfirmModal";
import { useToast } from "../../ui/ToastProvider";
import { CheckCircle, Ban, Fingerprint, RefreshCw, X, AlertTriangle } from "lucide-react";

export default function UserDirectory({
  users = [],
  totalCount = 0,
  page = 1,
  pageSize = 50,
  onPageChange,
  loading = false,
  fetchError = "",
  onRetry,
  roleTab,
  setRoleTab,
  searchQuery,
  setSearchQuery,
  departmentFilter,
  setDepartmentFilter,
  unverifiedOnly,
  setUnverifiedOnly,
  counts = { all: 0, teacher: 0, student: 0, admin: 0 },
  institutions = [],
  departments = [],
  onRefresh,
}) {
  const toast = useToast();
  const [sortOption, setSortOption] = useState("newest");
  const [selectedUserId, setSelectedUserId] = useState(null);
  const [checkedIds, setCheckedIds] = useState([]);
  const [bulkConfirm, setBulkConfirm] = useState(null);
  const [bulkLoading, setBulkLoading] = useState(false);

  const [mobileShowInspector, setMobileShowInspector] = useState(false);
  const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" && window.innerWidth <= 1080);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 1080);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const sortedUsers = useMemo(() => {
    const list = [...users];
    if (sortOption === "oldest") {
      list.sort((a, b) => new Date(a.date_joined || 0) - new Date(b.date_joined || 0));
    } else if (sortOption === "name_asc") {
      list.sort((a, b) => (a.full_name || a.email || "").localeCompare(b.full_name || b.email || ""));
    } else if (sortOption === "email_asc") {
      list.sort((a, b) => (a.email || "").localeCompare(b.email || ""));
    }
    return list;
  }, [users, sortOption]);

  useEffect(() => {
    if (sortedUsers.length > 0) {
      const exists = sortedUsers.some((u) => u.id === selectedUserId);
      if (!exists) setSelectedUserId(sortedUsers[0].id);
    } else {
      setSelectedUserId(null);
    }
  }, [sortedUsers, selectedUserId]);

  useEffect(() => {
    const pageIdSet = new Set(users.map((u) => u.id));
    setCheckedIds((prev) => prev.filter((id) => pageIdSet.has(id)));
  }, [users]);

  const selectedUser = useMemo(
    () => users.find((u) => u.id === selectedUserId) || null,
    [users, selectedUserId]
  );

  const handleToggleCheck = (id) => {
    setCheckedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleToggleSelectAllPage = () => {
    const pageIds = sortedUsers.map((u) => u.id);
    const allChecked = pageIds.length > 0 && pageIds.every((id) => checkedIds.includes(id));
    setCheckedIds(allChecked ? [] : pageIds);
  };

  const executeBulkAction = async () => {
    if (!bulkConfirm || checkedIds.length === 0) return;
    setBulkLoading(true);
    try {
      const res = await API.post("/admin/users/bulk-action/", {
        user_ids: checkedIds,
        action: bulkConfirm.action,
      });
      toast.success(res.data?.message || "Bulk action completed.");
      setCheckedIds([]);
      setBulkConfirm(null);
      onRefresh?.();
    } catch (err) {
      toast.error(err.response?.data?.error || "Bulk action failed.");
    } finally {
      setBulkLoading(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, position: "relative" }}>
      <ConfirmModal
        open={Boolean(bulkConfirm)}
        title={bulkConfirm?.title}
        description={bulkConfirm?.description}
        confirmLabel={bulkConfirm?.confirmLabel}
        variant={bulkConfirm?.variant || "primary"}
        loading={bulkLoading}
        onConfirm={executeBulkAction}
        onCancel={() => !bulkLoading && setBulkConfirm(null)}
      />

      {/* Inline Fetch Error Banner with 1-Click Retry */}
      {fetchError && !loading && (
        <div
          className="alert alert-warning"
          role="alert"
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13 }}>
            <AlertTriangle size={15} /> {fetchError}
          </span>
          {onRetry && (
            <button type="button" onClick={onRetry} className="btn-secondary" style={{ padding: "5px 12px", fontSize: 12 }}>
              <RefreshCw size={12} /> Retry
            </button>
          )}
        </div>
      )}

      {/* Separate Two-Card Master-Detail Split (Design 2) */}
      <div className="directory-split-layout">
        {(!isMobile || !mobileShowInspector) && (
          <div className="directory-list-pane">
            <UserListPane
              users={sortedUsers}
              totalCount={totalCount}
              page={page}
              pageSize={pageSize}
              onPageChange={onPageChange}
              loading={loading}
              selectedUserId={selectedUserId}
              onSelectUser={(u) => {
                setSelectedUserId(u.id);
                if (isMobile) setMobileShowInspector(true);
              }}
              checkedIds={checkedIds}
              onToggleCheck={handleToggleCheck}
              onToggleSelectAllPage={handleToggleSelectAllPage}
              roleTab={roleTab}
              setRoleTab={setRoleTab}
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              sortOption={sortOption}
              setSortOption={setSortOption}
              departmentFilter={departmentFilter}
              setDepartmentFilter={setDepartmentFilter}
              unverifiedOnly={unverifiedOnly}
              setUnverifiedOnly={setUnverifiedOnly}
              departments={departments}
              counts={counts}
            />
          </div>
        )}

        {(!isMobile || mobileShowInspector) && (
          <div className="directory-inspector-pane">
            <UserInspectorPane
              user={selectedUser}
              institutions={institutions}
              departments={departments}
              onRefresh={onRefresh}
              isMobile={isMobile}
              onCloseMobile={() => setMobileShowInspector(false)}
            />
          </div>
        )}
      </div>

      {/* Floating Bulk Action Bar */}
      <AnimatedPresence
        show={checkedIds.length > 0}
        duration={170}
        enterClass="ui-modal-in"
        exitClass="ui-modal-out"
        style={{
          position: "sticky",
          bottom: 14,
          zIndex: 40,
          alignSelf: "center",
          maxWidth: "100%",
        }}
      >
        <div
          className="admin-surface"
          style={{
            borderColor: "var(--emerald)",
            borderRadius: 14,
            padding: "10px 14px",
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
            boxShadow: "0 14px 40px rgba(0, 0, 0, 0.25)",
          }}
        >
          <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--emerald)", marginRight: 4 }}>
            {checkedIds.length} selected
          </span>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: "6px 10px", fontSize: 12 }}
            onClick={() =>
              setBulkConfirm({
                action: "verify_email",
                title: "Verify Selected Emails",
                description: `Mark ${checkedIds.length} selected account(s) as email-verified?`,
                confirmLabel: "Verify Emails",
                variant: "primary",
              })
            }
          >
            <CheckCircle size={13} /> Verify Email
          </button>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: "6px 10px", fontSize: 12 }}
            onClick={() =>
              setBulkConfirm({
                action: "reset_passkey",
                title: "Reset Selected Passkeys",
                description: `Reset biometric passkeys for ${checkedIds.length} selected user(s)?`,
                confirmLabel: "Reset Passkeys",
                variant: "danger",
              })
            }
          >
            <Fingerprint size={13} /> Reset Passkey
          </button>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: "6px 10px", fontSize: 12 }}
            onClick={() =>
              setBulkConfirm({
                action: "reset_daily_lock",
                title: "Clear Daily Device Locks",
                description: `Clear today's daily device lock for ${checkedIds.length} selected user(s)?`,
                confirmLabel: "Clear Locks",
                variant: "primary",
              })
            }
          >
            <RefreshCw size={13} /> Clear Daily Lock
          </button>
          <button
            type="button"
            className="btn-danger"
            style={{ padding: "6px 10px", fontSize: 12 }}
            onClick={() =>
              setBulkConfirm({
                action: "deactivate",
                title: "Deactivate Selected Users",
                description: `Deactivate ${checkedIds.length} selected user(s)? They will be unable to sign in until reactivated.`,
                confirmLabel: "Deactivate",
                variant: "danger",
              })
            }
          >
            <Ban size={13} /> Deactivate
          </button>
          <button
            type="button"
            onClick={() => setCheckedIds([])}
            aria-label="Clear selection"
            style={{
              background: "none",
              border: "none",
              color: "var(--text-muted)",
              cursor: "pointer",
              padding: 4,
              display: "flex",
            }}
          >
            <X size={14} />
          </button>
        </div>
      </AnimatedPresence>
    </div>
  );
}
