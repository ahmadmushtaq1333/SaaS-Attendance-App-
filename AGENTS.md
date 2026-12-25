# Quorum — Project Context & Persistent Agent Memory

> **Note for the AI Agent:** This file is automatically loaded at the start of every chat session. Consult this context immediately so the user never has to re-explain the project architecture, recent progress, or environment conventions. Keep this document updated when milestones or architectural decisions change.

---

## 1. Project Overview

**Quorum** is a production-grade, multi-tenant SaaS Attendance Management System designed for universities and higher-education institutions.

- **Primary Goal:** Eliminate proxy attendance using rotating anti-cheat QR codes, WebAuthn/FIDO2 hardware biometric binding, real-time live feeds, and offline-capable mobile/web scanning.
- **Repository Root:** `d:\IDB Mini Project`

---

## 2. Tech Stack & Architecture

### Backend (`/backend`)
- **Core:** Python 3.12+, Django 6.0, Django REST Framework (DRF).
- **Database:** MySQL (configured with connection pooling, `CONN_MAX_AGE=60`, optimized indexes).
- **Real-Time Communication:** Django Channels (ASGI) providing WebSockets at `/ws/sessions/<id>/` for live teacher roster feeds.
- **Async Processing:** Celery + Redis for asynchronous background task dispatching (bulk tier warning emails, report generation).
- **Authentication & Security:**
  - JWT tokens stored in secure `HTTPOnly` cookies (web) and authorization headers (mobile).
  - Biometric passkeys (WebAuthn / FIDO2 via `py-webauthn`) stored in a MySQL-backed shared cache to prevent multi-worker Gunicorn expiration bugs.
  - Daily device locks (`daily_device_lock.py`) ensuring one device per student per day.
  - Platform-aware auth: differentiates web browser sessions from mobile hardware sessions using the `X-Client-Platform: mobile` header.
- **Deployment:** Railway.

### Web Frontend (`/frontend`)
- **Core:** React 19, Vite 8, Tailwind CSS, React Router.
- **QR Engine:** Client-side HTML5 canvas QR rendering (`qrcode`), reducing network payload by ~95% during rapid rotations.
- **Features:**
  - **Teacher Dashboard:** Live QR sessions, 10s/5s rotation toggle, fullscreen QR projection modal, live scan counter, manual attendance override, risk tier alerts (<25% Critical, 25-50% Severe, 50-75% Warning), one-click async bulk warning emails.
  - **Student Portal:** In-browser camera QR scanner, instant scan confirmation, offline queue with background sync (PWA).
  - **Admin Panel:** Multi-tier institution hierarchy (`Institution -> Department -> Semester -> Section -> Student`), user directory with auto-derived registration numbers, Excel bulk imports with safe dry-run validation.
- **Deployment:** Vercel.

### Mobile App (`/mobile`)
- **Core:** React Native, Expo, TypeScript.
- **Features:** Dark theme polish, 3D intro animation, native camera QR scanning, hardware device fingerprint binding, smooth auth routing.
- **Artifacts:** Pre-built APKs located in `/preview/quorum.apk`.

---

## 3. Recent Milestones & Completed Work

1. **Mobile Platform Decoupling & Auth Routing:**
   - Introduced `X-Client-Platform: mobile` request header.
   - Decoupled mobile hardware device binding from web browser sessions (`0013_clear_stale_device_bindings.py`).
   - Enabled smooth student daily device lock transitions from web to mobile without lockout.
   - Finalized mobile dark theme and visual polish.
2. **Anti-Cheat Dynamic QR Rotation:**
   - Fixed 20s clock skew bug and clamped rotation countdown timers.
   - Added 10s / 5s QR rotation speed toggle in the teacher interface and zoom modal.
   - Client-side canvas QR rendering to replace heavy server-rendered image payloads.
3. **Session Lifecycle & Stability:**
   - Eliminated session termination flicker loop and prevented expired session resurrection.
   - Added adaptive fallback polling if WebSocket stream disconnects.
4. **Celery Task Queue & Live Feed:**
   - Fully integrated Celery workers with Redis for non-blocking email dispatches.
   - WebSocket push stream for instantaneous roster updates.
5. **Passkey & Regression Testing:**
   - 38 automated regression tests covering WebAuthn registration/authentication and session state.
6. **Redis / Channels Production Fallback & Celery Resilience:**
   - Graceful detection of Redis in production environments (Railway); dynamically falls back to `InMemoryChannelLayer` when external Redis is unlinked, eliminating Sentry ConnectionError (Error 111 on 127.0.0.1:6379).
   - Eager in-process task execution for Celery fallback to guarantee bulk email warning dispatches without background worker dependency.
   - Protected ASGI consumer group operations to prevent live WebSocket feed crashes during network hiccups.
7. **Attendance Replication Overhaul:**
   - Enabled direct same-course replication (`Theory -> Theory`) alongside bidirectional `CourseLink` replication (`Theory <-> Lab`).
   - Replicated sessions are always persisted as completed (`is_replicated=True`, `expiry_time < now`) and guarded in serializers/QR views so they never launch in the Live QR panel.
   - Added teacher-controlled conflict resolution (`ask`, `create_new`, `merge`, `replace`) with `Asia/Karachi`-aware same-day lookup (excluding `source_session`) and custom target date/time scheduling (`0005_alter_attendancesession_start_time.py`).
   - Updated `ReplicateAttendanceButton.jsx`, `SessionOverridePanel.jsx`, `Reports.jsx`, `Dashboard.jsx`, and `SessionsPanel.jsx` with accessible modal controls, date/time presets, conflict resolution cards, and automatic UI refresh.
8. **Admin Console Redesign, Smooth Transitions & Production Hardening:**
   - Redesigned `AdminDashboard.jsx` around a draggable, collapsible left navigation rail (`AdminSidebarRail.jsx`) that collapses to full-width mode into a left-edge knob handle, paired with an executive `AdminOverviewPanel.jsx` (real 7-day telemetry, needs-attention queue, department health, live QR sessions, and audit activity).
   - Flattened Admin workspaces (`UsersPanel.jsx`, `CoursesPanel.jsx`, `InstitutionsPanel.jsx`, `SessionsPanel.jsx`, `AdminReportsPanel.jsx`), added server-side User Directory pagination + multi-select bulk actions (`POST /api/admin/users/bulk-action/`), multi-instructor course drawer (`CourseDrawer.jsx`), and real Bell notifications (`NotificationsPopover.jsx`) & `SettingsDrawer.jsx`.
   - Replaced `spinner-ring` loaders with shimmering `Skeleton` loaders, added `AnimatedPresence` enter/exit fade transitions, and replaced all `window.confirm()` / `alert()` dialogs with `ConfirmModal` and `ToastProvider`.
   - Added backend `AdminAuditLog` (`0014_adminauditlog.py`), `GET /api/admin/stats/`, `GET /api/auth/notifications/`, fixed `/api/admin/sessions/reset/` URL precedence, and aligned `DailyDeviceLock` to `timezone.localdate()`.
9. **Teacher Console Overhaul, Bug Fixes & Feature Suite:**
   - Resolved all 15 audited teacher bugs: true `?force=1` QR invalidation beyond the 5s grace window, `useQrRotation` 10s/5s toggle token freshness fix, atomic `409` duplicate live-session guard + duration clamping (1–480m), lightweight `AttendanceSessionListSerializer` + batch `session_number` calculation, silent post-override refresh in `Reports.jsx`, `registration_number` + natural sort unification, `DashboardActionCard.jsx` `color-mix()` & semantic button accessibility, `useSessionWebSocket.js` `?token=` fallback & latest-ref closure fix, and real telemetry endpoints (`GET /api/reports/teacher/overview/`).
   - Added `AttendanceSession` fields (`topic`, `is_paused`, `deleted_at` via `0006_attendancesession_teacher_features.py`) with `ActiveSessionManager` default soft-delete filtering, `PATCH /api/sessions/<id>/` (pause, +extend, topic), `POST /api/sessions/<id>/restore/`, and lightweight `GET /api/sessions/<id>/roster/`.
   - Added `NotificationLog` & `TeacherNotificationPreference` (`reports/0001_initial.py`) for 24h anti-spam cooldowns, optional custom instructor notes in warning emails, Celery task status polling, and weekly teacher digest emails (`SettingsDrawer.jsx`).
   - Built modular Teacher Console (`TeacherConsole.jsx`, `OverviewTab.jsx`, `LiveTab.jsx`, `CoursesTab.jsx`, `HistoryTab.jsx`, `ActivityTab.jsx`) with `FadeSwitch` transitions, `useTeacherRoute.js` URL/Back-button sync, searchable `RosterPanel.jsx` + live scan feed, `RollCallModal.jsx`, `StudentDrawer.jsx` (Student 360), `AttendanceTrendsPanel.jsx`, `CommandPalette.jsx` (`Cmd/Ctrl+K`, `Q`, `R`, `/`), and multi-tenant `.xlsx` / `.csv` / Print-PDF `ExportModal.jsx`.
10. **Production Teacher Access Fix, Session History Accuracy & Backend API Performance Optimization:**
   - Fixed root causes of production `"Course not found or you do not have access to it"` across Reports & Alerts and empty/stale History tabs: prevented `courseId` leakage across tabs in `useTeacherRoute.js` / `teacherRouteUtils.js`, reset teacher route & cache on logout/login in `App.jsx`, added course-list reconciliation + request cancellation + stuck-error clearing in `Reports.jsx`, `TeacherConsole.jsx`, and `HistoryTab.jsx`, and bumped `sw.js` to Network-First `quorum-v2` to eliminate stale Vercel HTML caching.
   - Prioritized explicit `Authorization: Bearer` headers over stale cross-site cookies in `CookieJWTAuthentication`, cleaned up `LogoutView` HTTPS cookie expiry headers, exposed `is_staff` on `UserSerializer`, enforced `scope_for_admin` in `_get_authorized_course`, and made `CourseAdminWriteSerializer` instructor sync atomic & deduplicated.
   - Fixed session numbering/count accuracy with deterministic `(start_time, id)` tie-breaking across all serializers, chronological `date_from` offsets in `CourseReportView`, `session__deleted_at__isnull=True` filtering in `AdminStatsView` & `NotificationsView`, and `HistoryTab.jsx` cache invalidation + page clamping.
   - Eliminated N+1 query storms across `TeacherOverviewView`, `AdminStatsView`, `StudentAttendanceReportView`, `NotificationsView`, `AdminSessionViewSet`, `AttendanceSessionCreateView`, `UserCoursesView`, and `MarkAttendanceView` (`AttendanceRecord.save()` / `clean()`), added composite DB indexes (`0007_add_performance_indexes.py`), and verified with 208 backend tests (including O(1) query-count assertions) + Node frontend unit tests.
11. **WebAuthn Overlapping Challenge Race Fix (Sentry #11ff33ee):**
   - Eliminated `InvalidAuthenticationResponse: Client data challenge was not expected challenge` caused by an uncancelled 750ms auto-trigger timer racing with manual taps on Android (`Login.jsx`, `webauthn.js`): added timer cancellation, an in-flight ceremony ref lock, and `AbortController` signal support.
   - Upgraded `WebAuthnService` (`webauthn_service.py`, `views_webauthn.py`) to track a bounded pool of up to 3 unexpired server-issued challenges scoped per `(user, jti)` with constant-time matching and full single-use wipe on success, downgraded expected client 400 rejections to `WARNING` logs, and added regression tests in `tests_webauthn_regression.py` (84/84 WebAuthn tests passing).
12. **Zero-Cost Embedded Redis, Multi-Tenant Caching, Auditorium Scan Optimization & Slow-3G Hardening:**
   - Added `shared/redis_config.py` and wired Django 4.2 built-in `RedisCache` (DB `/0`, `max_connections=64`), `channels_redis` (DB `/1`, `capacity=200`), and optional Celery (DB `/2`) in `prod.py`, powered by a \$0 embedded `redis-server` (capped at `32mb` `allkeys-lru`, zero disk I/O) started inside the single Railway container via `start.sh` with automatic zero-code-change upgrade to external `REDIS_PRIVATE_URL` / `REDIS_URL`.
   - Upgraded `shared/ratelimit.py` to fixed-window atomic `cache.add`/`cache.incr` with `Retry-After`, fail-open resilience, and campus-Wi-Fi-safe `key='ip+email'`, plus global DRF anti-abuse throttles (`anon: 1000/min`, `user: 300/min`).
   - Built `shared/cache_utils.py` (multi-tenant per-institution & per-course O(1) epoch invalidation + HTTP `ETag`/`304 Not Modified` helpers) and automatic `Course`/`Enrollment`/`CourseInstructor`/`CustomUser` invalidation signals; cached `AdminStatsView` (45s), `TeacherOverviewView` (30s MGET), `CourseReportView` (30s), `NotificationsView` (20s), and `AttendanceSessionRosterView` ETag.
   - Accelerated QR scan stampedes (`qr_service.py`, `views_marking.py`) with Redis token + 0-ms session-state invalidation, cached `total_enrolled`, race-free atomic `present_count`, throttled 48h expired `QRToken` pruning, and O(1) batched `SyncAttendanceView`.
   - Added `shared/background_tasks.py` (2-worker `ThreadPoolExecutor` + `atexit` drain + Redis task status tracking) saving ~60–90 MB continuous RAM on Railway by keeping `CELERY_WORKER_ENABLED=False` by default.
   - Added `/api/health/` (`health.py` + `railway.toml` healthcheck), `CONN_HEALTH_CHECKS=True`, Django 4.2 `STORAGES`, slim 2-stage `Dockerfile`, slow-network frontend upgrades (`api.js` 15s timeout + GET retry, `useTeacherSession.js` `?lightweight=1` + visibility-aware polling), `PRODUCTION_OPTIMIZATION_GUIDE.md`, `tests_redis_optimization.py`, and `benchmark_performance.py`.
13. **Native Phone Camera QR Scanning & Student UX Suite (Web + Mobile):**
   - Upgraded QR codes to universal web links (`https://<origin>/scan?t=<token_uuid>`) via `get_public_web_origin()` / `build_qr_scan_url()` / `extract_token_uuid()` in `qr_service.py` (with `PUBLIC_WEB_URL` setting fallback) across `LiveTab.jsx`, `QrZoomModal.jsx`, and server PNG generation; kept full backward compatibility for raw UUIDs in `MarkAttendanceView`, `SyncAttendanceView`, and both in-app scanners.
   - Added `source: "native_camera"` (`NATIVE_CAMERA_GRACE_SECONDS = 10` vs. `QR_GRACE_SECONDS = 5`), bumped `FORCE_EXPIRE_OFFSET_SECONDS` to `15` across force-rotate, pause, stop, and delete for 0-ms invalidation, added structured `code: "TOKEN_EXPIRED"`, cached `course_name`/`topic` in Redis `session_state`, and added `topic`/`start_time` to `StudentCourseDetailView`.
   - Added Web `NativeScanOverlay.jsx`, `/scan?t=...` login handoff (`App.jsx`, `Login.jsx` with mobile `"Open in App"` `quorum://scan?t=...` link), `frontend/public/.well-known/` App Links / Universal Links manifests (`assetlinks.json`, `apple-app-site-association`), `vercel.json` headers/rewrite exclusions, and `sw.js` bypass.
   - Built Mobile deep-link support (`qrToken.ts`, `pendingScanStore.ts`, `Linking` in `RootNavigator.tsx`, `LoginScreen.tsx` banner, `StudentDashboard.tsx` auto-mark / scanner handoff, Android `intentFilters` in `app.json`).
   - Added Student UX upgrades on both Web & Mobile: **Back-Row Zoom Scanner** (`1x / 2x / 3x` + 2-finger pinch zoom with software center-crop fallback for iOS Safari, clean viewfinder with no hint clutter), **Smart Auto-Retry** on mid-scan QR rotation, **Zero-Click Instant Scanner** + *"Open straight to camera"* toggle + floating Quick Scan pill (Web), **Smooth Fade Transitions** (`FadeSwitch` / `Animated.View`), **Weak-Signal ("Lie-Fi") Offline Rescue**, and interactive **Visual Attendance Heatmap** (`AttendanceHeatmap.jsx` / `StudentAttendanceHeatmap.tsx`).
14. **Borderline Attendance Clearance, Subject-POV Session Numbers & Security Hardening (Backend + Web):**
   - Added `AttendanceClearance` model (`0008_attendanceclearance.py`, 1:1 with `Enrollment`), audit actions (`0016_alter_adminauditlog_action.py`), `resolve_effective_attendance()` / `is_borderline_eligible()` (`shared/attendance_utils.py`), and `POST /api/attendance/clearance/` + `/revoke/` (`views_clearance.py`) with adjustable `0.5%–5.0%` margin below 75%, natural recovery, and zero extra DB queries via `select_related`.
   - Propagated transparent `75.0% · Cleared` + `Actual: X%` across `Reports.jsx` (margin chips + bulk/single clear + revoke), `AttendanceAlertsPanel.jsx`, `StudentDrawer.jsx`, `AdminReportsPanel.jsx`, `Scanner.jsx`, `AdminStatsView`, warning emails/digests, and `.xlsx`/`.csv`/Print exports (`exportExcel.js`).
   - Added centralized `apps/attendance/session_numbers.py` and unified subject-POV `Session 1..N` across Teacher Live, Projector modal, Overview, History, Override, Replication conflicts, Notifications, and `TeacherActivityView` (including legacy `Session #<id>` mapping) while keeping global `#ID` for Admins.
   - Hardened security: gated `/api/schema/` & `/admin/` behind `ENABLE_API_DOCS`/`ENABLE_DJANGO_ADMIN` (off by default in prod, `IsGlobalAdmin` when enabled), added CSP + security headers + dotfile `404` rules in both `vercel.json` files and `frontend/.gitignore`, closed multi-tenant IDOR & privilege-escalation gaps via `shared/admin_scoping.py` across device resets / admin serializers / `bulk_generate` / `import_file` / `AsyncTaskStatusView`, replaced hardcoded fallback password `"password123"` with `secrets.token_urlsafe(12)`, and added 5 MB / 5,000-row / magic-byte upload checks plus spreadsheet formula-injection sanitization.
15. **Teacher Dashboard Navigation Consolidation & Quorum Sapphire-Glass Color Unification:**
   - Consolidated 7 overlapping teacher top tabs into 4 clear tabs (`Home · Live · Courses · Reports`) with matching 4-item mobile bottom nav, moving `Activity & Recovery Log` into a top-bar clock icon + slide-over `ActivityDrawer.jsx`, and keeping legacy deep links (`/alerts`, `/history`, `/activity`, `view=override`) 100% backward-compatible in `teacherRouteUtils.js` (8/8 unit tests passing).
   - Unified the Light & Dark color palette (`index.css`, `riskTiers.js`) with the Student UI's luminous Quorum Sapphire-Glass DNA: removed purple/violet blobs and dual-hue gradients, aligned `Good / Cleared` badges and 4px progress bars to Electric Sapphire (`#2563EB` light / `#4F8EF7` dark), matched `Watch` (Amber) and `Severe / Critical` (Coral Red) consistently across numbers, bars, and badges, and replaced rainbow filter chips with hairline `.quorum-segmented` controls.
   - Streamlined `Reports.jsx` from 6 stacked control bars to a single Student-style Course Bento Hero (inline Course switcher, Date Range popover, 3 inline hairline metrics) + 4 course sub-tabs (`Roster`, `At-Risk Alerts`, `Sessions & Overrides`, `Trends`), replaced redundant launcher cards in `OverviewTab.jsx` with a Student-style Your Courses Bento Grid, and matched `Scanner.jsx`'s mobile GPU blur disablement and 44px touch targets with zero backend/security changes.
16. **Landscape PDF Export, Excel Footer Bug Fix & Admin Batch Multi-Subject Attendance Export:**
   - Fixed the Excel footer font-size collision bug (`&8<digit>` in `en-GB` timestamps like `&824 Dec 2026` causing a giant dark date overlay when exporting `.xlsx` to PDF) via `buildSafeExcelFooter()` in `exportHelpers.js`, escaped literal `&` as `&&`, set minimal `Page X / Y`-only footers, and added `printTitlesRow` repeating only the table header row on continuation pages.
   - Styled Excel (`exportExcel.js`), lazy-loaded A4 Landscape PDF (`exportPdf.js` using `jspdf` + `jspdf-autotable`), and browser Print Sheet (`Reports.jsx` / `index.css`) as formal Times New Roman academic registers with bold hierarchy, zebra striping, deep green/crimson `P`/`A` tints, and ~50 students/page density (`1` page for `<=54` students × 44 sessions, `2` pages for `60` students).
   - Used a 6-cell (3×2) Page 1 header without `Threshold` / `Report Date`: **Teacher** & **Individual Subject** headers separate `Course Code` and `Course Name` (`splitCourseCodeAndName()`) alongside `Department`, `Semester`, `Section`, and `Instructor`, with **date-only** session columns (`formatStackedDayMonth()`, e.g. `14\nSep`) for Teachers and full `Total`, `Attend %`, and `Status` columns. **Admin Batch Summary** omits `Overall %` and `Status` to show `Short Subj.` only.
   - Added O(1)-query, multi-tenant-scoped `GET /api/reports/admin/batch/` (`AdminBatchReportView` in `apps/reports/views.py`, supporting `section_id` or `semester_id` + optional `date_from`/`date_to` with Redis epoch caching & weak ETag), extended `compute_multi_course_metrics()` with optional date bounds, built multi-sheet `exportBatchAttendanceExcel()` and full-register `exportBatchAttendancePdf()` (Summary + every subject's `P`/`A` sheet), and added `Single Course | Batch / Class Sheet` mode with cascading `Institution → Department → Semester → Section / All Sections` filters in `AdminReportsPanel.jsx`.
   - Verified with 34/34 backend `apps.reports` tests (including 5 new `AdminBatchReportTests` with constant query-count & tenant-isolation assertions), 16/16 frontend Node tests (`exportHelpers.test.mjs`), clean ESLint, and successful `vite build`.
17. **Admin Batch Semester Promotion (Part A), Teacher Reports/At-Risk & Users Directory Fixes, and Student QR Confirmation Popup:**
   - Added `BatchPromotion` & `StudentPromotionNotice` models (`institutions/0005`), soft-archival fields & indexes on `Enrollment` (`courses/0007`), and `CustomUser.is_graduated` + `batch_promoted`/`batch_promotion_rolled_back` audit actions (`accounts/0017`).
   - Built atomic `promotion_service.py` & `/api/admin/promotions/` (`GET`, `preview/`, `execute/`, `<id>/rollback/`) with 1:1 section mapping + auto-creation, target collision guard (`409 TARGET_COLLISION`), held-back student exclusion, auto-unassigning instructors on 0-student old courses (saved in snapshot), Graduate Batch flow preserving tenant scoping, 1-click Undo (`409 ATTENDANCE_EXISTS` guard unless `force=True`), and `BatchPromotionPanel.jsx` (+ `"Promote"` shortcut in `InstitutionsPanel.jsx`).
   - Scoped active `Enrollment` queries (`is_active=True`) across courses, marking, sync, sessions, overrides, clearances, replication, stats, notifications, and reports; added read-only **"Previous Semester Attendance"** toggle (`?scope=archived` on `CourseReportView`, `?include_archived=1` on `AdminBatchReportView`) in `AdminReportsPanel.jsx` and `Reports.jsx`, plus one-time dismissible student promotion welcome card (`POST /api/auth/promotion-notice/dismiss/`).
   - Fixed Teacher Reports stuck-skeleton / slow-loading bug (`Reports.jsx`, `TeacherConsole.jsx`, `useTeacherSession.js`, `api.js`), fixed Teacher At-Risk → Student 360 404 arg mismatch (`resolveStudentProfileArgs`), fixed Admin Users Directory pagination 404 race + `AbortController` + DB `Count`/`Exists` annotations (`AdminUserViewSet`, `UsersPanel.jsx`), fixed false-positive email-domain 400s on unchanged-email user PATCH (`UserAdminSerializer`, `UserInspectorPane.jsx`), hardened `CookieTokenRefreshView` (deleted-user `DoesNotExist` → 401 + cleared cookies) and `LogoutView` (`authentication_classes = []`), and added balanced mobile Student QR Scan Confirmation & one-time congratulatory promotion popout modals (`Scanner.jsx`, `NativeScanOverlay.jsx`).
   - Verified with 255/255 backend tests (including 7 new `BatchPromotionLifecycleTests`), 22/22 frontend Node tests, clean ESLint, and successful `vite build`.

---

## 4. Key Conventions & Guidelines for the Agent

- **Never Ask the User for Basic Context:** All tech stack details, ports, deployment targets, and architecture decisions are documented here and in `README.md`.
- **Platform Separation:** When modifying authentication or device binding logic in `backend/apps/accounts/`, always verify whether logic applies to Web (cookie-based + passkey) or Mobile (`X-Client-Platform: mobile` + hardware fingerprint).
- **Performance & Caching:** Maintain database indexing (`db_index=True` on session times/tokens) and avoid heavy server loops in QR rotation paths.
- **Living Context Update:** Whenever a new feature, bugfix, or migration is completed, update Section 3 of this file (`AGENTS.md` and `GEMINI.md`) so future chats seamlessly inherit the latest state.
