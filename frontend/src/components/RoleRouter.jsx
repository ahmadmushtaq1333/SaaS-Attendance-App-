import { lazy, Suspense } from "react";
import { SkeletonPage } from "./ui/Skeleton";

const AdminDashboard = lazy(() => import("../pages/AdminDashboard"));
const Scanner = lazy(() => import("../pages/Scanner"));
const TeacherConsole = lazy(() => import("../pages/teacher/TeacherConsole"));
const NativeScanOverlay = lazy(() => import("../pages/NativeScanOverlay"));

export default function RoleRouter({
  user,
  currentView,
  teacherRoute,
  teacherPaletteOpen,
  setTeacherPaletteOpen,
  teacherActivityOpen,
  setTeacherActivityOpen,
  onSyncTeacherLiveMeta,
  adminTabRequest,
  onConsumeAdminTabRequest,
  onOpenSettings,
  onLogout,
  lightMode,
  setLightMode,
  notificationsProps,
  pendingNativeScan = null,
  onClearNativeScan,
  onOpenScannerAfterNative,
  studentLaunchState = null,
  onConsumeStudentLaunch,
}) {
  if (pendingNativeScan?.tokenUuid) {
    return (
      <Suspense fallback={<SkeletonPage />}>
        <NativeScanOverlay
          tokenUuid={pendingNativeScan.tokenUuid}
          user={user}
          fromLogin={Boolean(pendingNativeScan.fromLogin)}
          onDone={onClearNativeScan}
          onOpenScanner={onOpenScannerAfterNative}
        />
      </Suspense>
    );
  }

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
          activityOpen={teacherActivityOpen}
          setActivityOpen={setTeacherActivityOpen}
          onSyncLiveBadge={onSyncTeacherLiveMeta}
        />
      </Suspense>
    );
  }

  let content = null;
  if (user.role === "student") {
    content = (
      <Scanner
        user={user}
        initialView={studentLaunchState?.view || undefined}
        initialStatusMsg={studentLaunchState?.statusMsg || null}
        onConsumeLaunchState={onConsumeStudentLaunch}
      />
    );
  }

  return (
    <Suspense fallback={<SkeletonPage />}>
      {content}
    </Suspense>
  );
}
