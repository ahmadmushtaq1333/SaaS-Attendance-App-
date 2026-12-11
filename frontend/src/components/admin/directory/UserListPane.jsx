import { Search, X, Smartphone, ChevronLeft, ChevronRight, CheckSquare, Square } from "lucide-react";
import { SkeletonTable } from "../../ui/Skeleton";

export default function UserListPane({
  users = [],
  totalCount = 0,
  page = 1,
  pageSize = 50,
  onPageChange,
  loading = false,
  selectedUserId,
  onSelectUser,
  checkedIds = [],
  onToggleCheck,
  onToggleSelectAllPage,
  roleTab,
  setRoleTab,
  searchQuery,
  setSearchQuery,
  sortOption,
  setSortOption,
  departmentFilter,
  setDepartmentFilter,
  unverifiedOnly,
  setUnverifiedOnly,
  departments = [],
  counts = { all: 0, teacher: 0, student: 0, admin: 0 },
}) {
  const roleColors = {
    admin: { bg: "rgba(167,139,250,0.15)", text: "var(--purple)", border: "rgba(167,139,250,0.3)" },
    teacher: { bg: "rgba(59,130,246,0.15)", text: "#60a5fa", border: "rgba(59,130,246,0.3)" },
    student: { bg: "rgba(16,185,129,0.15)", text: "#34d399", border: "rgba(16,185,129,0.3)" },
  };

  const checkedSet = new Set(checkedIds);
  const allOnPageChecked = users.length > 0 && users.every((u) => checkedSet.has(u.id));
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", gap: 12 }}>
      {/* Segmented Role Tabs */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(4, 1fr)",
          background: "rgba(255,255,255,0.03)",
          border: "1px solid var(--glass-border)",
          borderRadius: 10,
          padding: 4,
          gap: 4,
        }}
      >
        {[
          { id: "teacher", label: "Faculty", count: counts.teacher, color: "#60a5fa", activeBg: "rgba(59,130,246,0.2)", pillBg: "#3b82f6" },
          { id: "student", label: "Students", count: counts.student, color: "#34d399", activeBg: "rgba(16,185,129,0.2)", pillBg: "#10b981" },
          { id: "admin", label: "Admins", count: counts.admin, color: "var(--purple)", activeBg: "rgba(167,139,250,0.2)", pillBg: "var(--purple)" },
          { id: "all", label: "All Users", count: counts.all, color: "var(--text-primary)", activeBg: "var(--glass-a)", pillBg: "rgba(255,255,255,0.2)" },
        ].map((tab) => {
          const isActive = roleTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setRoleTab(tab.id)}
              style={{
                background: isActive ? tab.activeBg : "transparent",
                color: isActive ? tab.color : "var(--text-secondary)",
                border: isActive ? `1px solid ${tab.color}55` : "1px solid transparent",
                borderRadius: 7,
                padding: "6px 2px",
                fontSize: 11,
                fontWeight: isActive ? 700 : 500,
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 2,
                fontFamily: "inherit",
                minWidth: 0,
                transition: "all 140ms ease",
              }}
            >
              <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" }}>
                {tab.label}
              </span>
              <span
                style={{
                  fontSize: 10,
                  padding: "1px 6px",
                  borderRadius: 10,
                  background: isActive ? tab.pillBg : "rgba(255,255,255,0.06)",
                  color: isActive ? "#fff" : "var(--text-muted)",
                }}
              >
                {tab.count ?? "—"}
              </span>
            </button>
          );
        })}
      </div>

      {/* Search and Filters */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ position: "relative" }}>
          <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
          <input
            type="text"
            className="form-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by name, email, or reg no…"
            style={{ width: "100%", padding: "8px 28px 8px 30px", fontSize: 13 }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear search"
              style={{
                position: "absolute",
                right: 8,
                top: "50%",
                transform: "translateY(-50%)",
                background: "none",
                border: "none",
                color: "var(--text-muted)",
                cursor: "pointer",
                padding: 2,
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <select
            className="form-input"
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
            style={{ flex: "1 1 130px", minWidth: 0, padding: "6px 8px", fontSize: 12 }}
          >
            <option value="all">All Departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>

          <select
            className="form-input"
            value={sortOption}
            onChange={(e) => setSortOption(e.target.value)}
            style={{ flex: "1 1 130px", minWidth: 0, padding: "6px 8px", fontSize: 12 }}
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
            <option value="name_asc">Name (A → Z)</option>
            <option value="email_asc">Email (A → Z)</option>
          </select>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <button
            type="button"
            onClick={() => onToggleSelectAllPage?.()}
            disabled={users.length === 0}
            style={{
              background: "none",
              border: "none",
              color: allOnPageChecked ? "var(--emerald)" : "var(--text-secondary)",
              fontSize: 12,
              fontWeight: 600,
              cursor: users.length === 0 ? "default" : "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "2px 0",
              fontFamily: "inherit",
            }}
          >
            {allOnPageChecked ? <CheckSquare size={14} /> : <Square size={14} />}
            {allOnPageChecked ? "Deselect Page" : `Select Page (${users.length})`}
          </button>

          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--text-secondary)", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={unverifiedOnly}
              onChange={(e) => setUnverifiedOnly(e.target.checked)}
            />
            Unverified only
          </label>
        </div>
      </div>

      {/* Scrollable List */}
      <div
        style={{
          flex: 1,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: 6,
          paddingRight: 4,
          minHeight: 280,
          maxHeight: 540,
        }}
      >
        {loading ? (
          <SkeletonTable rows={6} columns={2} />
        ) : users.length === 0 ? (
          <div
            style={{
              padding: "32px 16px",
              textAlign: "center",
              color: "var(--text-muted)",
              fontSize: 13,
              background: "rgba(255,255,255,0.01)",
              borderRadius: 10,
              border: "1px dashed var(--glass-border)",
            }}
          >
            No users match the current search and filters.
          </div>
        ) : (
          users.map((u) => {
            const isSelected = selectedUserId === u.id;
            const isChecked = checkedSet.has(u.id);
            const rStyle = roleColors[u.role] || roleColors.student;
            const isTeacher = u.role === "teacher";
            const coursesCount = u.assigned_courses?.length || 0;

            return (
              <div
                key={u.id}
                onClick={() => onSelectUser(u)}
                style={{
                  padding: "11px 12px",
                  borderRadius: 10,
                  cursor: "pointer",
                  background: isSelected ? "var(--glass-b)" : isChecked ? "rgba(79,142,247,0.07)" : "rgba(255,255,255,0.02)",
                  border: isSelected ? `1.5px solid ${rStyle.text}` : "1px solid var(--glass-border)",
                  borderLeft: isSelected ? `4px solid ${rStyle.text}` : "1px solid var(--glass-border)",
                  transition: "all 140ms ease",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
                    <input
                      type="checkbox"
                      checked={isChecked}
                      aria-label={`Select ${u.email}`}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => onToggleCheck?.(u.id)}
                      style={{ cursor: "pointer", flexShrink: 0 }}
                    />
                    <div
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: 8,
                        background: rStyle.bg,
                        color: rStyle.text,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 12,
                        fontWeight: 700,
                        flexShrink: 0,
                      }}
                    >
                      {(u.full_name || u.email || "U").charAt(0).toUpperCase()}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: isSelected ? 700 : 600,
                          color: "var(--text-primary)",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {u.full_name || u.email}
                      </div>
                      <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {u.full_name ? u.email : u.registration_number ? `Reg: ${u.registration_number}` : ""}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 3, flexShrink: 0 }}>
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        textTransform: "uppercase",
                        padding: "2px 6px",
                        borderRadius: 4,
                        background: rStyle.bg,
                        color: rStyle.text,
                      }}
                    >
                      {u.role === "teacher" ? "Faculty" : u.role}
                    </span>
                    {!u.is_active && (
                      <span style={{ fontSize: 9.5, color: "var(--danger)", fontWeight: 700 }}>Inactive</span>
                    )}
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, fontSize: 11, paddingLeft: 22 }}>
                  <span style={{ color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {u.department_name || "General"} {u.section_name ? `• ${u.section_name}` : ""}
                  </span>
                  {isTeacher && (
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 600,
                        padding: "2px 6px",
                        borderRadius: 4,
                        background: coursesCount > 0 ? "rgba(59,130,246,0.12)" : "rgba(245,158,11,0.15)",
                        color: coursesCount > 0 ? "#60a5fa" : "#fbbf24",
                      }}
                    >
                      {coursesCount > 0 ? `${coursesCount} Courses` : "Needs Course"}
                    </span>
                  )}
                  {u.role === "student" && u.has_bound_device && (
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 600,
                        padding: "2px 6px",
                        borderRadius: 4,
                        background: "rgba(16,185,129,0.12)",
                        color: "#34d399",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 3,
                      }}
                    >
                      <Smartphone size={10} /> Locked
                    </span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Pagination Footer */}
      {totalCount > pageSize && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            paddingTop: 8,
            borderTop: "1px solid rgba(255,255,255,0.07)",
            fontSize: 12,
            color: "var(--text-muted)",
          }}
        >
          <span>
            Page {page} of {totalPages} ({totalCount} total)
          </span>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              className="btn-secondary"
              disabled={page <= 1 || loading}
              onClick={() => onPageChange?.(page - 1)}
              style={{ padding: "5px 9px" }}
              aria-label="Previous page"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={page >= totalPages || loading}
              onClick={() => onPageChange?.(page + 1)}
              style={{ padding: "5px 9px" }}
              aria-label="Next page"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
