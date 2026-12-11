import { useState, useEffect, useCallback } from "react";
import Login from "./pages/Login";
import API, { clearAuthTokens } from "./services/api";
import { LogOut, Bell, Settings, Activity, BarChart2, Home, Sun, Moon } from "lucide-react";
import RoleRouter from "./components/RoleRouter";
import { AUTH_EVENTS } from "./constants/events";
import SetNameModal from "./components/SetNameModal";
import { ToastProvider } from "./components/ui/ToastProvider";
import { SkeletonPage } from "./components/ui/Skeleton";
import NotificationsPopover from "./components/NotificationsPopover";
import SettingsDrawer from "./components/SettingsDrawer";

function AppShell() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [currentView, setCurrentView] = useState("dashboard");
  const [selectedCourseId, setSelectedCourseId] = useState(null);
  const [lightMode, setLightMode] = useState(() => localStorage.getItem("theme") !== "dark");

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifItems, setNotifItems] = useState([]);
  const [notifCount, setNotifCount] = useState(0);
  const [notifLoading, setNotifLoading] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [adminTabRequest, setAdminTabRequest] = useState(null);

  useEffect(() => {
    if (lightMode) {
      document.documentElement.classList.add("light-mode");
      localStorage.setItem("theme", "light");
    } else {
      document.documentElement.classList.remove("light-mode");
      localStorage.setItem("theme", "dark");
    }
  }, [lightMode]);

  const fetchNotifications = useCallback(async () => {
    setNotifLoading(true);
    try {
      const res = await API.get("/auth/notifications/");
      setNotifItems(res.data?.items || []);
      setNotifCount(res.data?.unread_count || 0);
    } catch {
      // Quiet on background poll
    } finally {
      setNotifLoading(false);
    }
  }, []);

  useEffect(() => {
    API.get("/auth/me/")
      .then((res) => {
        setUser(res.data);
        if (res.data.role === "student") setCurrentView("dashboard");
        else if (res.data.role === "admin" || res.data.is_staff) setCurrentView("admin");
        else setCurrentView("dashboard");
      })
      .catch(() => {})
      .finally(() => setLoading(false));

    const onLogout = () => {
      clearAuthTokens();
      setUser(null);
      setLoading(false);
    };
    window.addEventListener(AUTH_EVENTS.LOGOUT, onLogout);
    return () => window.removeEventListener(AUTH_EVENTS.LOGOUT, onLogout);
  }, []);

  useEffect(() => {
    if (user) {
      fetchNotifications();
    } else {
      setNotifItems([]);
      setNotifCount(0);
    }
  }, [user, fetchNotifications]);

  const handleLogout = async () => {
    try {
      await API.post("/auth/logout/");
    } catch {
      // Ignore errors — still clear client state
    }
    clearAuthTokens();
    setUser(null);
  };

  const getInitials = (email) => {
    if (!email) return "?";
    return email.split("@")[0].slice(0, 2).toUpperCase();
  };

  const isAdmin = Boolean(user && (user.role === "admin" || user.is_staff));

  const teacherLinks = [
    { id: "dashboard", label: "Overview", icon: <Home size={14} /> },
    { id: "reports", label: "Reports", icon: <BarChart2 size={14} /> },
  ];
  const studentLinks = [{ id: "dashboard", label: "Dashboard", icon: <Home size={14} /> }];

  const navLinks = !user ? [] : user.role === "teacher" ? teacherLinks : studentLinks;

  const handleNotifNavigate = (item) => {
    if (item.target_tab && isAdmin) {
      setCurrentView("admin");
      setAdminTabRequest(item.target_tab);
    } else if (item.target_view) {
      setCurrentView(item.target_view);
    }
  };

  const notificationsProps = {
    open: notifOpen,
    setOpen: setNotifOpen,
    items: notifItems,
    count: notifCount,
    loading: notifLoading,
    onRefresh: fetchNotifications,
    onNavigate: handleNotifNavigate,
  };

  if (loading) {
    return (
      <>
        <div className="app-bg">
          <div className="blob blob-1" />
          <div className="blob blob-2" />
          <div className="blob blob-3" />
        </div>
        <div className="app-content">
          <main className="page-main" style={{ paddingTop: 28 }}>
            <SkeletonPage />
          </main>
        </div>
      </>
    );
  }

  if (!user) {
    return (
      <div className="ui-fade-in">
        <Login
          onLoginSuccess={(loggedInUser) => {
            setUser(loggedInUser);
            if (loggedInUser.role === "student") setCurrentView("dashboard");
            else if (loggedInUser.role === "admin" || loggedInUser.is_staff) setCurrentView("admin");
            else setCurrentView("dashboard");
          }}
          lightMode={lightMode}
          setLightMode={setLightMode}
        />
      </div>
    );
  }

  return (
    <>
      {!isAdmin && (
        <div className="app-bg">
          <div className="blob blob-1" />
          <div className="blob blob-2" />
          <div className="blob blob-3" />
        </div>
      )}

      <div className="app-content">
        {/* Top floating navbar only for Teacher / Student; Admin uses the dedicated Design 2 full-height shell */}
        {!isAdmin && (
          <nav className="glass-nav" role="navigation" aria-label="Main navigation">
            <div className="nav-brand">
              <div
                className="nav-logo"
                style={{
                  background: "linear-gradient(135deg, var(--emerald), var(--cyan))",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Activity size={15} color="#07111F" strokeWidth={2.5} />
              </div>
              <span className="nav-title">Quorum</span>
            </div>

            <div className="nav-links">
              {navLinks.map((link) => (
                <button
                  key={link.id}
                  className={`nav-link ${currentView === link.id ? "active" : ""}`}
                  onClick={() => setCurrentView(link.id)}
                >
                  {link.icon}
                  {link.label}
                </button>
              ))}
            </div>

            <div className="nav-actions" style={{ position: "relative" }}>
              <button
                className="nav-icon-btn"
                onClick={() => setLightMode(!lightMode)}
                title={lightMode ? "Dark Mode" : "Light Mode"}
                aria-label="Theme toggle"
              >
                {lightMode ? <Moon size={15} /> : <Sun size={15} />}
              </button>

              <button
                className="nav-icon-btn"
                data-notif-trigger="true"
                title="Notifications"
                aria-label="Notifications"
                aria-expanded={notifOpen}
                onClick={() => {
                  setNotifOpen((prev) => {
                    const next = !prev;
                    if (next) fetchNotifications();
                    return next;
                  });
                }}
                style={{ position: "relative" }}
              >
                <Bell size={15} />
                {notifCount > 0 && (
                  <span
                    style={{
                      position: "absolute",
                      top: 6,
                      right: 6,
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
                open={notifOpen}
                onClose={() => setNotifOpen(false)}
                items={notifItems}
                loading={notifLoading}
                onRefresh={fetchNotifications}
                onNavigate={handleNotifNavigate}
              />

              <button
                className="nav-icon-btn"
                title="Settings"
                aria-label="Settings"
                onClick={() => setSettingsOpen(true)}
              >
                <Settings size={15} />
              </button>

              <div className="nav-avatar" title={`${user.email} (${user.role})`}>
                {getInitials(user.email)}
              </div>

              <button
                className="btn-danger btn-logout"
                onClick={handleLogout}
                style={{ padding: "8px 12px", fontSize: 13 }}
                title="Logout"
              >
                <LogOut size={14} />
                <span className="btn-logout-text">Logout</span>
              </button>
            </div>
          </nav>
        )}

        {!isAdmin && navLinks.length > 1 && (
          <div className="mobile-nav-bar">
            {navLinks.map((link) => (
              <button
                key={link.id}
                className={`mobile-nav-link ${currentView === link.id ? "active" : ""}`}
                onClick={() => setCurrentView(link.id)}
              >
                {link.icon}
                <span>{link.label}</span>
              </button>
            ))}
          </div>
        )}

        {!user.full_name && (
          <SetNameModal user={user} onNameSet={(updatedUser) => setUser(updatedUser)} />
        )}

        <SettingsDrawer
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          user={user}
          lightMode={lightMode}
          setLightMode={setLightMode}
          onLogout={handleLogout}
        />

        {isAdmin ? (
          <main role="main" style={{ width: "100%", flex: 1 }}>
            <RoleRouter
              user={user}
              currentView={currentView}
              selectedCourseId={selectedCourseId}
              adminTabRequest={adminTabRequest}
              onConsumeAdminTabRequest={() => setAdminTabRequest(null)}
              onOpenSettings={() => setSettingsOpen(true)}
              onLogout={handleLogout}
              lightMode={lightMode}
              setLightMode={setLightMode}
              notificationsProps={notificationsProps}
              onViewReports={(courseId) => {
                setSelectedCourseId(courseId);
                setCurrentView("reports");
              }}
              onBack={() => setCurrentView("dashboard")}
            />
          </main>
        ) : (
          <main className="page-main" role="main">
            <RoleRouter
              user={user}
              currentView={currentView}
              selectedCourseId={selectedCourseId}
              adminTabRequest={adminTabRequest}
              onConsumeAdminTabRequest={() => setAdminTabRequest(null)}
              onOpenSettings={() => setSettingsOpen(true)}
              onLogout={handleLogout}
              lightMode={lightMode}
              setLightMode={setLightMode}
              notificationsProps={notificationsProps}
              onViewReports={(courseId) => {
                setSelectedCourseId(courseId);
                setCurrentView("reports");
              }}
              onBack={() => setCurrentView("dashboard")}
            />
          </main>
        )}
      </div>
    </>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}
