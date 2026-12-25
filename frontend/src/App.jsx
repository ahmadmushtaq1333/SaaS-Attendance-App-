import { useState, useEffect, useCallback } from "react";
import Login from "./pages/Login";
import API, { clearAuthTokens } from "./services/api";
import {
  LogOut, Bell, Settings, Activity, BarChart2, Home, Sun, Moon,
  Zap, BookOpen, Clock, Command
} from "lucide-react";
import RoleRouter from "./components/RoleRouter";
import { AUTH_EVENTS } from "./constants/events";
import SetNameModal from "./components/SetNameModal";
import { ToastProvider } from "./components/ui/ToastProvider";
import { SkeletonPage } from "./components/ui/Skeleton";
import NotificationsPopover from "./components/NotificationsPopover";
import SettingsDrawer from "./components/SettingsDrawer";
import { useTeacherRoute } from "./hooks/useTeacherRoute";
import { isLegacyActivityPath } from "./utils/teacherRouteUtils";
import { parseUTCDate } from "./utils/date";
import { clearTeacherCache } from "./utils/teacherCache";
import { readScanTokenFromLocation } from "./utils/qrToken";

function LiveNavBadge({ expiryTime }) {
  const [secsLeft, setSecsLeft] = useState(() =>
    expiryTime ? Math.max(0, Math.floor((parseUTCDate(expiryTime) - new Date()) / 1000)) : 0
  );

  useEffect(() => {
    if (!expiryTime) {
      setSecsLeft(0);
      return;
    }
    const tick = () => {
      setSecsLeft(Math.max(0, Math.floor((parseUTCDate(expiryTime) - new Date()) / 1000)));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [expiryTime]);

  if (!expiryTime || secsLeft <= 0) return null;
  const m = Math.floor(secsLeft / 60);
  const s = String(secsLeft % 60).padStart(2, "0");

  return (
    <span
      className="badge badge-good"
      style={{ fontSize: 10, padding: "1px 6px", display: "inline-flex", alignItems: "center", gap: 4 }}
    >
      <span className="pulse-dot" style={{ width: 5, height: 5 }} />
      {m}:{s}
    </span>
  );
}

function AppShell() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [currentView, setCurrentView] = useState("dashboard");
  const [lightMode, setLightMode] = useState(() => localStorage.getItem("theme") !== "dark");

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifItems, setNotifItems] = useState([]);
  const [notifCount, setNotifCount] = useState(0);
  const [notifLoading, setNotifLoading] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [adminTabRequest, setAdminTabRequest] = useState(null);
  const [pendingNativeScan, setPendingNativeScan] = useState(() => {
    if (typeof window === "undefined") return null;
    const token = readScanTokenFromLocation(window.location);
    return token ? { tokenUuid: token, fromLogin: false } : null;
  });
  const [studentLaunchState, setStudentLaunchState] = useState(null);

  // Strip ?t=<uuid> from browser history once captured so accidental refreshes never replay stale tokens
  useEffect(() => {
    if (typeof window !== "undefined" && readScanTokenFromLocation(window.location)) {
      window.history.replaceState({}, "", "/");
    }
  }, []);

  const clearNativeScan = useCallback(() => setPendingNativeScan(null), []);
  const consumeStudentLaunch = useCallback(() => setStudentLaunchState(null), []);
  const openScannerAfterNative = useCallback((promptText) => {
    setPendingNativeScan(null);
    setCurrentView("dashboard");
    setStudentLaunchState({
      view: "scanner",
      statusMsg: { text: promptText, type: "info" },
    });
  }, []);
  const openCourseAfterNative = useCallback((courseId, courseName = "") => {
    setPendingNativeScan(null);
    setCurrentView("dashboard");
    setStudentLaunchState({
      view: courseId ? "detail" : "grid",
      courseId: courseId || null,
      courseName: courseName || "",
    });
  }, []);
  const handleDismissPromotionNotice = useCallback(() => {
    setUser((prev) => (prev ? { ...prev, pending_promotion_notice: null } : prev));
  }, []);

  // Teacher Console URL routing + live navbar badges (expiryTime avoids 1s App re-renders)
  const teacherRoute = useTeacherRoute();
  const { reset: resetTeacherRoute } = teacherRoute;
  const [teacherPaletteOpen, setTeacherPaletteOpen] = useState(false);
  const [teacherActivityOpen, setTeacherActivityOpen] = useState(() =>
    typeof window !== "undefined" ? isLegacyActivityPath(window.location.pathname) : false
  );
  const [teacherLiveMeta, setTeacherLiveMeta] = useState({
    hasLive: false,
    expiryTime: null,
    atRiskCount: 0,
  });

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
      clearTeacherCache();
      resetTeacherRoute();
      setTeacherActivityOpen(false);
      setTeacherPaletteOpen(false);
      setTeacherLiveMeta({ hasLive: false, expiryTime: null, atRiskCount: 0 });
      setUser(null);
      setLoading(false);
    };
    window.addEventListener(AUTH_EVENTS.LOGOUT, onLogout);
    return () => window.removeEventListener(AUTH_EVENTS.LOGOUT, onLogout);
  }, [resetTeacherRoute]);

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
    clearTeacherCache();
    teacherRoute.reset();
    setTeacherActivityOpen(false);
    setTeacherPaletteOpen(false);
    setTeacherLiveMeta({ hasLive: false, expiryTime: null, atRiskCount: 0 });
    setUser(null);
  };

  const getInitials = (email) => {
    if (!email) return "?";
    return email.split("@")[0].slice(0, 2).toUpperCase();
  };

  const isAdmin = Boolean(user && (user.role === "admin" || user.is_staff));
  const isTeacher = Boolean(user && user.role === "teacher");

  const teacherLinks = [
    { id: "overview", label: "Home", icon: <Home size={14} /> },
    {
      id: "live",
      label: "Live",
      icon: <Zap size={14} />,
      badge: teacherLiveMeta.hasLive ? <LiveNavBadge expiryTime={teacherLiveMeta.expiryTime} /> : null,
    },
    { id: "courses", label: "Courses", icon: <BookOpen size={14} /> },
    {
      id: "reports",
      label: "Reports",
      icon: <BarChart2 size={14} />,
      badge: teacherLiveMeta.atRiskCount > 0 ? (
        <span
          className="badge badge-defaulter"
          style={{ fontSize: 10, padding: "1px 6px" }}
          title={`${teacherLiveMeta.atRiskCount} student(s) below 75%`}
        >
          {teacherLiveMeta.atRiskCount}
        </span>
      ) : null,
    },
  ];

  // Clean 4-item mobile bottom nav matches desktop tabs 1:1
  const mobileTeacherLinks = teacherLinks;
  const studentLinks = [{ id: "dashboard", label: "Dashboard", icon: <Home size={14} /> }];

  const navLinks = !user ? [] : isTeacher ? teacherLinks : studentLinks;
  const mobileNavLinks = !user ? [] : isTeacher ? mobileTeacherLinks : studentLinks;

  const handleNotifNavigate = (item) => {
    if (item.target_tab && isAdmin) {
      setCurrentView("admin");
      setAdminTabRequest(item.target_tab);
    } else if (isTeacher) {
      if (String(item.id || "").startsWith("teacher-live")) {
        teacherRoute.navigate({ tab: "live" });
      } else if (item.target_tab === "activity") {
        setTeacherActivityOpen(true);
      } else if (item.target_tab === "alerts") {
        teacherRoute.navigate({ tab: "reports", reportView: "alerts" });
      } else if (item.target_tab === "history") {
        teacherRoute.navigate({ tab: "reports", reportView: "sessions" });
      } else if (item.target_tab) {
        teacherRoute.navigate({ tab: item.target_tab });
      } else {
        teacherRoute.navigate({ tab: "overview" });
      }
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
            clearTeacherCache();
            teacherRoute.reset();
            setTeacherActivityOpen(false);
            setTeacherPaletteOpen(false);
            setTeacherLiveMeta({ hasLive: false, expiryTime: null, atRiskCount: 0 });
            setPendingNativeScan((prev) =>
              prev?.tokenUuid ? { ...prev, fromLogin: true } : null
            );
            setUser(loggedInUser);
            if (loggedInUser.role === "student") setCurrentView("dashboard");
            else if (loggedInUser.role === "admin" || loggedInUser.is_staff) setCurrentView("admin");
            else setCurrentView("dashboard");
          }}
          pendingScanToken={pendingNativeScan?.tokenUuid || null}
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
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Activity size={15} color={lightMode ? "#FFFFFF" : "#060B18"} strokeWidth={2.5} />
              </div>
              <span className="nav-title">Quorum</span>
            </div>

            <div className="nav-links">
              {navLinks.map((link) => {
                const isActive = isTeacher
                  ? teacherRoute.tab === link.id
                  : currentView === link.id;
                return (
                  <button
                    key={link.id}
                    type="button"
                    className={`nav-link ${isActive ? "active" : ""}`}
                    onClick={() => {
                      if (isTeacher) teacherRoute.navigate({ tab: link.id });
                      else setCurrentView(link.id);
                    }}
                  >
                    {link.icon}
                    <span>{link.label}</span>
                    {link.badge}
                  </button>
                );
              })}
            </div>

            <div className="nav-actions" style={{ position: "relative" }}>
              {isTeacher && (
                <>
                  <button
                    type="button"
                    className="nav-icon-btn desktop-only"
                    onClick={() => setTeacherPaletteOpen(true)}
                    title="Quick Command Palette (Ctrl+K / Cmd+K)"
                    aria-label="Open command palette"
                    style={{ width: "auto", padding: "0 10px", gap: 5, fontSize: 11.5 }}
                  >
                    <Command size={13} />
                    <span>⌘K</span>
                  </button>
                  <button
                    type="button"
                    className="nav-icon-btn"
                    onClick={() => setTeacherActivityOpen(true)}
                    title="Activity & Recovery Log"
                    aria-label="Open activity and recovery log"
                  >
                    <Clock size={15} />
                  </button>
                </>
              )}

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
                className="btn-logout-ghost btn-logout"
                onClick={handleLogout}
                title="Logout"
              >
                <LogOut size={14} />
                <span className="btn-logout-text">Logout</span>
              </button>
            </div>
          </nav>
        )}

        {!isAdmin && mobileNavLinks.length > 1 && (
          <div className="mobile-nav-bar">
            {mobileNavLinks.map((link) => {
              const isActive = isTeacher
                ? teacherRoute.tab === link.id
                : currentView === link.id;
              return (
                <button
                  key={link.id}
                  type="button"
                  className={`mobile-nav-link ${isActive ? "active" : ""}`}
                  onClick={() => {
                    if (isTeacher) teacherRoute.navigate({ tab: link.id });
                    else setCurrentView(link.id);
                  }}
                >
                  {link.icon}
                  <span>{link.label}</span>
                </button>
              );
            })}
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
              teacherRoute={teacherRoute}
              teacherPaletteOpen={teacherPaletteOpen}
              setTeacherPaletteOpen={setTeacherPaletteOpen}
              teacherActivityOpen={teacherActivityOpen}
              setTeacherActivityOpen={setTeacherActivityOpen}
              onSyncTeacherLiveMeta={setTeacherLiveMeta}
              adminTabRequest={adminTabRequest}
              onConsumeAdminTabRequest={() => setAdminTabRequest(null)}
              onOpenSettings={() => setSettingsOpen(true)}
              onLogout={handleLogout}
              lightMode={lightMode}
              setLightMode={setLightMode}
              notificationsProps={notificationsProps}
              pendingNativeScan={pendingNativeScan}
              onClearNativeScan={clearNativeScan}
              onOpenScannerAfterNative={openScannerAfterNative}
              onOpenCourseAfterNative={openCourseAfterNative}
              onDismissPromotionNotice={handleDismissPromotionNotice}
              studentLaunchState={studentLaunchState}
              onConsumeStudentLaunch={consumeStudentLaunch}
            />
          </main>
        ) : (
          <main className="page-main" role="main">
            <RoleRouter
              user={user}
              currentView={currentView}
              teacherRoute={teacherRoute}
              teacherPaletteOpen={teacherPaletteOpen}
              setTeacherPaletteOpen={setTeacherPaletteOpen}
              teacherActivityOpen={teacherActivityOpen}
              setTeacherActivityOpen={setTeacherActivityOpen}
              onSyncTeacherLiveMeta={setTeacherLiveMeta}
              adminTabRequest={adminTabRequest}
              onConsumeAdminTabRequest={() => setAdminTabRequest(null)}
              onOpenSettings={() => setSettingsOpen(true)}
              onLogout={handleLogout}
              lightMode={lightMode}
              setLightMode={setLightMode}
              notificationsProps={notificationsProps}
              pendingNativeScan={pendingNativeScan}
              onClearNativeScan={clearNativeScan}
              onOpenScannerAfterNative={openScannerAfterNative}
              onOpenCourseAfterNative={openCourseAfterNative}
              onDismissPromotionNotice={handleDismissPromotionNotice}
              studentLaunchState={studentLaunchState}
              onConsumeStudentLaunch={consumeStudentLaunch}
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
