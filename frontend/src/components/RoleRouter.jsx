import { lazy, Suspense } from "react";
import { SkeletonPage } from "./ui/Skeleton";
import { FadeSwitch } from "./ui/AnimatedPresence";

const AdminDashboard = lazy(() => import("../pages/AdminDashboard"));
const Scanner = lazy(() => import("../pages/Scanner"));
const Dashboard = lazy(() => import("../pages/Dashboard"));
const Reports = lazy(() => import("../pages/Reports"));

export default function RoleRouter({
  user,
  currentView,
  selectedCourseId,
  adminTabRequest,
  onConsumeAdminTabRequest,
  onOpenSettings,
  onLogout,
  lightMode,
  setLightMode,
  notificationsProps,
  onViewReports,
  onBack,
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

  let content = null;
  if (user.role === "student") {
    content = <Scanner user={user} />;
  } else if (user.role === "teacher") {
    if (currentView === "dashboard") {
      content = <Dashboard user={user} onViewReports={onViewReports} />;
    } else if (currentView === "reports") {
      content = <Reports courseId={selectedCourseId} onBack={onBack} />;
    }
  }

  return (
    <Suspense fallback={<SkeletonPage />}>
      <FadeSwitch activeKey={currentView} fadeOutDuration={160}>
        {content}
      </FadeSwitch>
    </Suspense>
  );
}
