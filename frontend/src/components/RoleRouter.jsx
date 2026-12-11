import { lazy, Suspense } from "react";
import { SkeletonPage } from "./ui/Skeleton";
import { FadeSwitch } from "./ui/AnimatedPresence";

const AdminDashboard = lazy(() => import("../pages/AdminDashboard"));
const Scanner = lazy(() => import("../pages/Scanner"));
const TeacherConsole = lazy(() => import("../pages/teacher/TeacherConsole"));

export default function RoleRouter({
  user,
  currentView,
  teacherRoute,
  teacherPaletteOpen,
  setTeacherPaletteOpen,
  onSyncTeacherLiveMeta,
  adminTabRequest,
  onConsumeAdminTabRequest,
  onOpenSettings,
  onLogout,
  lightMode,
  setLightMode,
  notificationsProps,
}) {
  if (user.role === "admin" || user.is_staff) {
    return (
      <Suspense fallback={<div style={{ padding: 32 }}><SkeletonPage /></div>}>
        <AdminDashboard
          user={user}
          requestedTab={adminTabRequest}
          onConsumeRequestedTab={onConsumeAdminTabRequest}
          onOpenSettings={onOpenSettings}
          onLogout={onLogout}
          lightMode={lightMode}
          setLightMode={setLightMode}
          notificationsProps={notificationsProps}
        />
      </Suspense>
    );
  }

  if (user.role === "teacher") {
    return (
      <Suspense fallback={<SkeletonPage />}>
        <TeacherConsole
          user={user}
          route={teacherRoute}
          paletteOpen={teacherPaletteOpen}
          setPaletteOpen={setTeacherPaletteOpen}
          onSyncLiveBadge={onSyncTeacherLiveMeta}
        />
      </Suspense>
    );
  }

  let content = null;
  if (user.role === "student") {
    content = <Scanner user={user} />;
  }

  return (
    <Suspense fallback={<SkeletonPage />}>
      <FadeSwitch activeKey={currentView} fadeOutDuration={135}>
        {content}
      </FadeSwitch>
    </Suspense>
  );
}
