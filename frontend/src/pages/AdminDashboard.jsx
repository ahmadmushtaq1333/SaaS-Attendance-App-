import { useState, useEffect, useCallback } from "react";
import { Bell, Plus, Search, Sun, Moon, RefreshCw } from "lucide-react";
import API from "../services/api";
import AdminSidebarRail from "../components/admin/AdminSidebarRail";
import AdminOverviewPanel from "../components/admin/AdminOverviewPanel";
import InstitutionsPanel from "../components/admin/InstitutionsPanel";
import UsersPanel from "../components/admin/UsersPanel";
import CoursesPanel from "../components/admin/CoursesPanel";
import BatchPromotionPanel from "../components/admin/BatchPromotionPanel";
import SessionsPanel from "../components/admin/SessionsPanel";
import AdminReportsPanel from "../components/admin/AdminReportsPanel";
import NotificationsPopover from "../components/NotificationsPopover";
import { FadeSwitch } from "../components/ui/AnimatedPresence";

const TAB_META = {
  overview: {
    breadcrumb: "Overview",
    title: "Overview",
    searchPlaceholder: "Search users or courses…",
    ctaLabel: "New Course",
  },
  institutions: {
    breadcrumb: "Overview / Institutions",
    title: "Institutions & Hierarchy",
    searchPlaceholder: "Filter institutions…",
    ctaLabel: "Add Institution",
  },
  users: {
    breadcrumb: "Overview / Users",
    title: "User Accounts",
    searchPlaceholder: "Search users by name, email, or reg no…",
    ctaLabel: "Add User",
  },
  courses: {
    breadcrumb: "Overview / Courses & Assignments",
    title: "Courses & Assignments",
    searchPlaceholder: "Search courses…",
    ctaLabel: "Create Course",
  },
  promotions: {
    breadcrumb: "Overview / Batch Promotions",
    title: "Batch Semester Promotions",
    searchPlaceholder: "Search promotions…",
    ctaLabel: null,
  },
  sessions: {
    breadcrumb: "Overview / Live Sessions",
    title: "Attendance Sessions",
    searchPlaceholder: "Search sessions…",
    ctaLabel: "Refresh",
  },
  reports: {
    breadcrumb: "Overview / Reports",
    title: "Attendance Reports",
    searchPlaceholder: "Search student or email…",
    ctaLabel: null,
  },
};

export default function AdminDashboard({
  user,
  requestedTab,
  onConsumeRequestedTab,
  onOpenSettings,
  onLogout,
  lightMode,
  setLightMode,
  notificationsProps,
}) {
  const [activeTab, setActiveTab] = useState("overview");
  const [stats, setStats] = useState(null);
  const [loadingStats, setLoadingStats] = useState(true);
  const [headerSearch, setHeaderSearch] = useState("");

  const [usersIntent, setUsersIntent] = useState(null);
  const [coursesIntent, setCoursesIntent] = useState(null);
  const [instIntent, setInstIntent] = useState(null);
  const [promotionsIntent, setPromotionsIntent] = useState(null);
  const [sessionRefreshTick, setSessionRefreshTick] = useState(0);

  const fetchStats = useCallback(async () => {
    setLoadingStats(true);
    try {
      const res = await API.get("/admin/stats/");
      setStats(res.data);
    } catch {
      setStats(null);
    } finally {
      setLoadingStats(false);
    }
  }, []);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  useEffect(() => {
    if (requestedTab) {
      setActiveTab(requestedTab);
      setHeaderSearch("");
      onConsumeRequestedTab?.();
    }
  }, [requestedTab, onConsumeRequestedTab]);

  const handleSelectTab = (tab) => {
    setActiveTab(tab);
    setHeaderSearch("");
  };

  const handleNavigate = (tab, options = {}) => {
    if (tab === "users" && (options.subTab || options.filterUnverified)) {
      setUsersIntent({ ...options, ts: Date.now() });
    }
    if (tab === "courses" && options.openCreateDrawer) {
      setCoursesIntent({ openCreateDrawer: true, ts: Date.now() });
    }
    if (tab === "institutions" && options.openCreate) {
      setInstIntent({ openCreate: true, ts: Date.now() });
    }
    if (tab === "promotions" && options.semesterId) {
      setPromotionsIntent({ ...options, ts: Date.now() });
    }
    setActiveTab(tab);
    setHeaderSearch("");
  };

  const handleHeaderCTA = () => {
    if (activeTab === "courses") {
      setCoursesIntent({ openCreateDrawer: true, ts: Date.now() });
    } else if (activeTab === "users") {
      setUsersIntent({ subTab: "add", ts: Date.now() });
    } else if (activeTab === "institutions") {
      setInstIntent({ openCreate: true, ts: Date.now() });
    } else if (activeTab === "sessions") {
      setSessionRefreshTick((t) => t + 1);
      fetchStats();
    } else if (activeTab === "overview") {
      handleNavigate("courses", { openCreateDrawer: true });
    }
  };

  const meta = TAB_META[activeTab] || TAB_META.overview;
  const showCta = meta.ctaLabel && (activeTab !== "institutions" || user?.is_superuser);

  return (
    <div className="admin-shell">
      <AdminSidebarRail
        user={user}
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        onOpenSettings={onOpenSettings}
        onLogout={onLogout}
        counts={stats?.counts || {}}
        lightMode={lightMode}
        setLightMode={setLightMode}
        notificationsProps={notificationsProps}
      />

      <div className="admin-main">
        {/* Top Header — lightweight theme-aware glass controls so primary Blue CTA leads */}
        <header className="admin-topbar">
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 4 }}>
              {meta.breadcrumb}
            </div>
            <h1 className="admin-page-title" style={{ margin: 0, fontWeight: 800, letterSpacing: -0.5, color: "var(--text-primary)" }}>
              {meta.title}
            </h1>
          </div>

          <div className="admin-topbar-actions">
            <div className="admin-search-box">
              <Search
                size={14}
                style={{
                  position: "absolute",
                  left: 12,
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "var(--text-muted)",
                  pointerEvents: "none",
                }}
              />
              <input
                type="text"
                className="form-input"
                value={headerSearch}
                onChange={(e) => {
                  const val = e.target.value;
                  setHeaderSearch(val);
                  if (activeTab === "overview" && val.trim().length > 1) {
                    setActiveTab("users");
                  }
                }}
                placeholder={meta.searchPlaceholder}
                style={{
                  padding: "8px 12px 8px 34px",
                  fontSize: 13,
                  borderRadius: 10,
                  background: "var(--glass-a)",
                  border: "1px solid var(--glass-border)",
                  color: "var(--text-primary)",
                }}
              />
            </div>

            {setLightMode && (
              <button
                type="button"
                className="hide-mobile-admin"
                onClick={() => setLightMode(!lightMode)}
                title={lightMode ? "Switch to Dark Mode" : "Switch to Light Mode"}
                aria-label="Theme toggle"
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 10,
                  background: "var(--glass-a)",
                  border: "1px solid var(--glass-border)",
                  color: "var(--text-secondary)",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                  backdropFilter: "blur(12px)",
                  transition: "all 150ms ease",
                }}
              >
                {lightMode ? <Moon size={15} /> : <Sun size={15} />}
              </button>
            )}

            {notificationsProps && (
              <>
                <button
                  type="button"
                  className="hide-mobile-admin"
                  data-notif-trigger="true"
                  title="Notifications"
                  aria-label="Notifications"
                  aria-expanded={notificationsProps.open}
                  onClick={() => {
                    notificationsProps.setOpen((prev) => {
                      const next = !prev;
                      if (next) notificationsProps.onRefresh?.();
                      return next;
                    });
                  }}
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 10,
                    background: "var(--glass-a)",
                    border: "1px solid var(--glass-border)",
                    color: "var(--text-secondary)",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    position: "relative",
                    backdropFilter: "blur(12px)",
                    transition: "all 150ms ease",
                  }}
                >
                  <Bell size={15} />
                  {notificationsProps.count > 0 && (
                    <span
                      style={{
                        position: "absolute",
                        top: 7,
                        right: 7,
                        width: 7,
                        height: 7,
                        borderRadius: "50%",
                        background: "var(--emerald)",
                        boxShadow: "0 0 8px var(--emerald-glow)",
                      }}
                    />
                  )}
                </button>

                <NotificationsPopover
                  open={notificationsProps.open}
                  onClose={() => notificationsProps.setOpen(false)}
                  items={notificationsProps.items}
                  loading={notificationsProps.loading}
                  onRefresh={notificationsProps.onRefresh}
                  onNavigate={notificationsProps.onNavigate}
                />
              </>
            )}

            {showCta && (
              <button
                type="button"
                className="btn-primary admin-header-cta"
                onClick={handleHeaderCTA}
                style={{ padding: "9px 16px", fontSize: 13, borderRadius: 10, fontWeight: 600 }}
              >
                {activeTab === "sessions" ? <RefreshCw size={14} /> : <Plus size={15} />}
                {meta.ctaLabel}
              </button>
            )}
          </div>
        </header>

        {/* Active Workspace */}
        <FadeSwitch activeKey={activeTab} fadeOutDuration={160}>
          {activeTab === "overview" && (
            <AdminOverviewPanel
              stats={stats}
              loading={loadingStats}
              onRefresh={fetchStats}
              onNavigate={handleNavigate}
            />
          )}
          {activeTab === "institutions" && (
            <InstitutionsPanel
              user={user}
              intent={instIntent}
              searchFilter={headerSearch}
              onDataChanged={fetchStats}
              onPromoteSemester={(payload) => handleNavigate("promotions", payload)}
            />
          )}
          {activeTab === "users" && (
            <UsersPanel
              user={user}
              intent={usersIntent}
              externalSearch={headerSearch}
              onDataChanged={fetchStats}
            />
          )}
          {activeTab === "courses" && (
            <CoursesPanel
              user={user}
              intent={coursesIntent}
              externalSearch={headerSearch}
              onDataChanged={fetchStats}
            />
          )}
          {activeTab === "promotions" && (
            <BatchPromotionPanel
              user={user}
              intent={promotionsIntent}
              onDataChanged={fetchStats}
            />
          )}
          {activeTab === "sessions" && (
            <SessionsPanel
              externalSearch={headerSearch}
              refreshSignal={sessionRefreshTick}
              onDataChanged={fetchStats}
            />
          )}
          {activeTab === "reports" && <AdminReportsPanel externalSearch={headerSearch} />}
        </FadeSwitch>
      </div>
    </div>
  );
}
