<h1 align="center">
  <br/>
  Quorum — Multi-Tenant SaaS Attendance Platform
  <br/>
</h1>

<p align="center">
  Anti-proxy QR attendance built for universities and higher-education institutions.
  <br/>
  Native phone camera &amp; in-app scanning · WebAuthn passkeys · Real-time WebSocket rosters · Borderline clearance · Offline PWA + Mobile App
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Django-4.2-0C4B33?style=for-the-badge&logo=django&logoColor=white"/>
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black"/>
  <img src="https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=white"/>
  <img src="https://img.shields.io/badge/Expo_React_Native-57-000020?style=for-the-badge&logo=expo&logoColor=white"/>
  <img src="https://img.shields.io/badge/MySQL-8.0-4479A1?style=for-the-badge&logo=mysql&logoColor=white"/>
  <img src="https://img.shields.io/badge/Redis-Embedded_%2F_External-DC382D?style=for-the-badge&logo=redis&logoColor=white"/>
  <img src="https://img.shields.io/badge/Railway-Backend-0B0D0E?style=for-the-badge&logo=railway&logoColor=white"/>
  <img src="https://img.shields.io/badge/Vercel-Frontend-000000?style=for-the-badge&logo=vercel&logoColor=white"/>
</p>

---

## Table of Contents

- [Overview](#overview)
- [Core Capabilities](#core-capabilities)
- [Feature Breakdown](#feature-breakdown)
- [Tech Stack](#tech-stack)
- [Architecture](#architecture)
- [Project Structure](#project-structure)
- [Institution Hierarchy](#institution-hierarchy)
- [Database Schema](#database-schema)
- [Getting Started](#getting-started)
- [API Reference](#api-reference)
- [Role-Based Access](#role-based-access)
- [Security & Hardening](#security--hardening)
- [Performance & Embedded Redis](#performance--embedded-redis)
- [Deployment](#deployment)

---

## Overview

**Quorum** is a production-grade, multi-tenant SaaS Attendance Management System designed to eliminate proxy attendance in universities and colleges. Teachers project rapidly rotating universal QR links, students mark attendance with either their **native phone camera**, the **Web PWA**, or the **React Native / Expo mobile app** (even under weak campus Wi-Fi with automatic offline sync), and administrators manage multi-institution hierarchies, audits, and bulk Excel onboarding from one unified platform.

Both the Web and Student/Teacher interfaces share Quorum's **Sapphire-Glass** Light & Dark design system — built for 120Hz mobile smoothness, accessible keyboard navigation, and zero visual clutter.

---

## Core Capabilities

### 1. Anti-Proxy Live Attendance & Universal QR Scanning
- **Rotating QR Codes (`10s` / `5s`):** Rendered client-side on an HTML5 `<canvas>` (`qrcode`) to cut rotation payloads by ~95%.
- **Universal Web & App Links:** Every QR code encodes `https://<origin>/scan?t=<token_uuid>` so students can scan directly with their phone's built-in camera (with a `10s` native-camera grace window vs. `5s` in-app) or inside the Quorum Web/Mobile scanner (backward-compatible with raw UUID tokens).
- **Instant Invalidation:** Triggering **Force Rotate** (`?force=1`), **Pause**, **Stop**, or **Delete** immediately shifts expiry past the `15s` force-expire offset and invalidates the Redis session state in 0 ms so shared photos fail instantly.
- **Session Controls:** Per-course remembered durations (clamped `1–480` min), inline lecture topics, **+5m** extensions, **Projector Mode** fullscreen modal (`Q`), **Roll-Call Grid** fallback, and an atomic `409 Conflict` guard against duplicate live sessions.

### 2. Borderline Attendance Clearance & Subject-POV Session Numbers
- **Adjustable Grace Clearance (`0.5%–5.0%` below 75%):** Teachers can clear individual or batches of borderline students (e.g. `71%–74.9%`) up to an effective `75.0% · Cleared` standing with a documented reason, revoke clearance anytime, and let students recover naturally once raw attendance reaches 75%.
- **Full Transparency Everywhere:** `75.0% · Cleared` alongside `(Actual: X%)` propagates consistently across Teacher Reports, At-Risk Alerts, Student 360 Drawer, Student Dashboard, Admin Reports, warning emails/digests, and `.xlsx` / `.csv` / Print-PDF exports.
- **Subject-POV Session Numbering:** Teachers and Students see clean per-course `Session 1..N` numbering across Live, Projector, Home, Reports, Overrides, Replication, Notifications, and Activity logs, while Admins retain global `#ID` references.

### 3. Biometric Passkeys (WebAuthn / FIDO2) & Platform-Aware Device Locking
- **Hardware-Backed WebAuthn:** Supports Touch ID, Face ID, Android Biometrics, and Windows Hello via `webauthn` (`py-webauthn`), using a bounded 3-challenge pool scoped per `(user, jti)` in shared cache to eliminate overlapping mobile tap/auto-trigger ceremony races.
- **Platform Separation:** Differentiates Web browser passkey sessions from native Mobile hardware fingerprint sessions via `X-Client-Platform: mobile`.
- **Daily Device Locks:** `DailyDeviceLock` (aligned to `timezone.localdate()`) enforces one student per device per day, with one-click Admin reset controls for Passkeys, Device Bindings, and Daily Locks.

### 4. Real-Time WebSockets, Embedded Redis & Auditorium Stampede Optimization
- **Live Scan Streams:** Django Channels (`ASGI` / Daphne) broadcasts check-ins, overrides, and session updates over `/ws/sessions/<id>/` (HTTPOnly cookie or `?token=` auth) with automatic adaptive polling fallback.
- **Zero-Cost Embedded Redis:** `start.sh` boots a memory-capped (`32mb allkeys-lru`, zero disk I/O) local `redis-server` inside the Railway container powering Django `RedisCache` (DB `/0`), `channels_redis` (DB `/1`), and optional Celery (DB `/2`), with zero-code automatic upgrade if an external `REDIS_PRIVATE_URL` / `REDIS_URL` is linked.
- **Multi-Tenant Caching & ETag `304`:** Per-institution and per-course O(1) epoch invalidation (`shared/cache_utils.py`) accelerates reports, dashboards, live rosters (`ETag` / `304 Not Modified`), and QR scan stampedes.

### 5. Attendance Replication & Smart At-Risk Alerts
- **Safe Session Replication:** Replicate a live or past session into the same course (`Theory → Theory`) or an admin-linked course (`Theory ↔ Lab` via `CourseLink`) with custom date/time scheduling and explicit conflict resolution (`ask`, `create_new`, `merge`, `replace`). Replicated sessions always persist as completed (`is_replicated=True`) and never hijack the Live QR panel.
- **Smart Tier Warnings & Digests:** Categorizes students below 75% into **Critical (<25%)**, **Severe (25–50%)**, and **Watch (50–75%)**, with email preview modals, optional custom instructor notes, **24-hour anti-spam cooldowns** (`NotificationLog`), background delivery tracking, and opt-in Monday **Weekly At-Risk Digests**.

---

## Feature Breakdown

### Teacher Console (4 Consolidated Tabs + Top-Bar Activity Drawer)
| Area | What It Does |
|------|--------------|
| **Home** | Welcome Bento Hero with 4 KPI tiles, 1-click Quick Start Live QR bar, Student-style **Your Courses Bento Grid** (bold title, tabular %, slim 4px bar), and **Needs Attention (<75%)** queue |
| **Live** | Two-column QR presenter (`10s`/`5s` rotation, Force Rotate, Pause/Resume, `+5m`, Projector Mode `Q`, Roll-Call Grid) + real-time searchable Live Roster (`/`) with hairline `All / Present / Absent` filter and live scan feed |
| **Courses** | Assigned courses with per-course remembered durations, optional lecture topic, 1-click Start / Resume Live, linked course indicators, and direct Reports jump |
| **Reports** | Unified **Course Bento Hero** (inline course switcher, floating Date Range popover, Refresh, Export/Print, 3 inline hairline metrics) + **4 Course Sub-Tabs**:<br>• **Roster:** Searchable summary table, hairline status filter, inline **Borderline Clearance** strip, Student 360 click-through<br>• **At-Risk Alerts:** Tier-grouped defaulters, email preview with custom notes, 24h cooldowns, borderline quick-clear<br>• **Sessions & Overrides:** Unified past-sessions history (inline topic edit, replicate, soft-delete + 10s Undo) and bulk/single `SessionOverridePanel`<br>• **Trends:** Interactive SVG session-rate chart vs. 75% target line and weekday breakdown |
| **Activity Drawer & `⌘K`** | Top-bar clock icon opens a right-side slide-over **Activity & Recovery Log** drawer from any tab (audit trail + one-click deleted session restore); `Ctrl/Cmd+K` Command Palette & backward-compatible URL deep links (`/alerts`, `/history`, `/activity`, `view=override`) |
| **Multi-Tenant Exports** | `.xlsx` (ExcelJS), `.csv`, and A4 Print/PDF sheets dynamically branded with Institution, Department, Semester, Section, Instructor, and Borderline Clearance notes |

### Student Portal (Web PWA + React Native / Expo Mobile)
| Feature | Description |
|---------|-------------|
| **Native Phone Camera Scanning** | Point phone camera at projector QR (`https://<origin>/scan?t=...`) → instant login handoff (`NativeScanOverlay.jsx` / `quorum://scan?t=...` App Links & Universal Links) and auto-mark |
| **Back-Row Zoom Scanner** | `1x / 2x / 3x` zoom pills + 2-finger pinch zoom with software center-crop fallback on iOS Safari |
| **Smart Auto-Retry & Instant Camera** | Keeps camera warm when QR rotates mid-scan, plus optional *"Open straight to camera"* zero-click mode |
| **Lie-Fi Offline Rescue & PWA** | Retries transient campus Wi-Fi drops, queues offline scans in IndexedDB / AsyncStorage, and syncs automatically on reconnect (`quorum-v2` Network-First Service Worker) |
| **Bento Courses & Attendance Heatmap** | Sleek Bento course grid, **Attendance Safety Calculator** (classes safe to miss / needed to recover), and interactive **Visual Attendance Heatmap** |

### Admin Console
| Feature | Description |
|---------|-------------|
| **Collapsible Left Rail & Executive Overview** | Resizable/collapsible dark sapphire sidebar rail collapsing to a left-edge knob, paired with 7-day telemetry, needs-attention queue, department health, live QR monitor, and audit feed |
| **Institution Hierarchy** | Full CRUD for `Institution → Department → Semester → Section` with strict multi-tenant scoping (`shared/admin_scoping.py`) |
| **Paginated User Directory & Bulk Actions** | Server-side search, cascading hierarchy filters, auto-derived registration numbers, and multi-select bulk verify/activate/delete |
| **Hardened Excel Import & Bulk Generation** | Dry-run validated `.xlsx` uploads (5 MB / 5,000-row / magic-byte checks + spreadsheet formula-injection sanitization) and random `secrets.token_urlsafe(12)` generated passwords |
| **Multi-Instructor Courses & Security Resets** | Slide-over `CourseDrawer`, bidirectional `CourseLink` pairing, Bell notifications, `AdminAuditLog`, and 1-click Passkey / Device / Daily Lock resets |

---

## Tech Stack

### Backend (`/backend`)
| Technology | Version | Purpose |
|-----------|---------|---------|
| **Python / Django** | 3.12+ / `4.2.30` | Core web framework, ORM, `STORAGES`, `CONN_HEALTH_CHECKS` |
| **Django REST Framework** | `3.17.1` | REST API layer & global anti-abuse throttles |
| **SimpleJWT** | `5.5.1` | HTTPOnly cookie & Bearer JWT auth (15m access / 30d refresh) |
| **webauthn (py-webauthn)** | `2.2.0` | FIDO2 / WebAuthn biometric passkey ceremonies |
| **Django Channels + Daphne** | `4.3.2` / `4.2.3` | ASGI server & real-time WebSocket live feeds |
| **Redis + channels_redis** | `8.1.0` / `4.3.0` | Embedded (`$0`) or external Redis cache, Channels layer, and broker |
| **Celery** | `5.6.3` | Optional async task workers (default lightweight `ThreadPoolExecutor` saves ~60–90 MB RAM on Railway) |
| **MySQL (`mysqlclient`)** | `2.2.8` | Primary database (MySQL 8.0 in prod/dev, SQLite fallback in dev) |
| **django-anymail (Brevo)** | `>=10.0` | Transactional OTP, attendance warnings & weekly digests |
| **openpyxl / qrcode / Pillow** | `>=3.1` / `8.2` / `12.2` | Excel import parsing & server QR fallback |
| **drf-spectacular** | `0.30.0` | OpenAPI / Swagger schema (gated to `IsGlobalAdmin`, off in prod by default) |
| **WhiteNoise / Sentry** | `6.12.0` / `>=2.0` | Static asset serving & error monitoring |

### Web Frontend (`/frontend`)
| Technology | Version | Purpose |
|-----------|---------|---------|
| **React / Vite** | `19.2.6` / `8.0.12` | SPA framework & bundler with manual vendor chunks |
| **Axios** | `1.18.0` | HTTP client with 15s timeout, GET retry & queued silent token refresh |
| **qrcode / jsQR** | `1.5.4` / `1.4.0` | Client-side canvas QR rendering & in-browser camera decoding |
| **ExcelJS** | `4.4.0` | Multi-tenant styled `.xlsx` & `.csv` report exports |
| **localforage** | `1.10.0` | IndexedDB offline scan queue |
| **Lucide React** | `1.21.0` | Crisp SVG iconography |
| **Custom Sapphire-Glass CSS** | — | Light & Dark design tokens, `FadeSwitch` / `AnimatedPresence`, mobile GPU-safe rules |

### Mobile App (`/mobile`)
| Technology | Version | Purpose |
|-----------|---------|---------|
| **Expo / React Native / TypeScript** | `~57` / `0.86` / `6.0` | Native iOS & Android student app (pre-built APK at `preview/quorum.apk`) |
| **expo-camera / expo-secure-store / zustand** | `~57` / `5.0` | Native zoom QR scanner, deep links (`quorum://scan?t=...`), offline queue, attendance heatmap |

---

## Architecture

```
┌──────────────────────────────────────────────────────────────────────┐
│            Web PWA (Vercel · React 19)  +  Mobile App (Expo)         │
│  ┌────────────────┐  ┌──────────────────┐  ┌──────────────────────┐  │
│  │ Teacher (4 Tab)│  │ Student Scanner  │  │ Admin Console        │  │
│  │ + Activity Drw │  │ + Native Camera  │  │ (Collapsible Rail)   │  │
│  └───────┬────────┘  └────────┬─────────┘  └──────────┬───────────┘  │
│          │ ws://              │ HTTPS (Cookie/Bearer) │              │
└──────────┼────────────────────┼───────────────────────┼──────────────┘
           ▼                    ▼                       ▼
┌──────────────────────────────────────────────────────────────────────┐
│              Daphne ASGI + Django 4.2 / DRF (Railway)                │
│  /api/health/ · /api/auth/* · /api/sessions/* · /api/attendance/*    │
│  /api/reports/* · /api/admin/* · /ws/sessions/<id>/                  │
│  ┌──────────────────────────────┐  ┌──────────────────────────────┐  │
│  │ Embedded/External Redis      │  │ Background Tasks             │  │
│  │ DB /0 Cache · DB /1 Channels │  │ ThreadPoolExecutor (default) │  │
│  │ DB /2 Celery (optional)      │  │ or Celery Worker             │  │
│  └──────────────┬───────────────┘  └──────────────┬───────────────┘  │
└─────────────────┼─────────────────────────────────┼──────────────────┘
                  ▼                                 ▼
┌──────────────────────────────────────────────────────────────────────┐
│                        MySQL 8.0 (Railway)                           │
│  Institutions · Departments · Semesters · Sections · Users · Courses │
│  Enrollments · Sessions · QRTokens · Records · Clearances · Audits   │
└──────────────────────────────────────────────────────────────────────┘
```

---

## Project Structure

```
SaaS-Attendance-App/
├── backend/
│   ├── apps/
│   │   ├── accounts/                  # Auth, OTP, Passkeys (WebAuthn), Device/DailyLock, Admin CRUD, Stats, Activity
│   │   ├── attendance/
│   │   │   ├── models.py              # AttendanceSession, QRToken, AttendanceRecord, AttendanceClearance
│   │   │   ├── qr_service.py          # Universal QR scan URLs, Redis token/session state, 15s force-expire
│   │   │   ├── session_numbers.py     # Centralized Subject-POV Session 1..N mapping
│   │   │   ├── views_sessions.py      # Session CRUD, PATCH pause/extend/topic, restore, ETag roster, QR
│   │   │   ├── views_marking.py       # Native/in-app scan validation, O(1) batched offline sync, WS broadcast
│   │   │   ├── views_override.py      # Atomic single/bulk overrides + audit trail
│   │   │   ├── views_clearance.py     # Borderline attendance clearance grant & revoke endpoints
│   │   │   ├── consumers.py           # Channels WebSocket live scan/override/session stream
│   │   │   └── services/              # replication_service.py, websocket_service.py
│   │   ├── courses/                   # Course, Enrollment, CourseInstructor, CourseLink + cache signals
│   │   ├── institutions/              # Institution, Department, Semester, Section
│   │   └── reports/                   # Overview, Course/Student reports, Alerts, Cooldowns, Weekly Digests
│   ├── shared/
│   │   ├── admin_scoping.py           # Strict multi-tenant institution scoping & privilege-escalation guards
│   │   ├── attendance_utils.py        # Effective attendance + borderline clearance resolution
│   │   ├── background_tasks.py        # Lightweight 2-worker ThreadPoolExecutor + Redis task tracking
│   │   ├── cache_utils.py             # Multi-tenant O(1) epoch invalidation & HTTP ETag/304 helpers
│   │   ├── ratelimit.py               # Atomic Redis/cache fixed-window rate limiter (ip+email safe)
│   │   └── redis_config.py            # Embedded vs external Redis auto-detection
│   ├── attendance_saas/               # asgi.py, celery.py, health.py, urls.py, settings/{base,dev,prod}.py
│   ├── Dockerfile                     # Slim 2-stage production image with embedded redis-server
│   ├── railway.toml                   # Railway preDeployCommand migrations + /api/health/ check
│   ├── start.sh                       # Boots embedded Redis (if unlinked) + Daphne ASGI
│   └── requirements.txt
├── frontend/
│   ├── public/
│   │   ├── .well-known/               # assetlinks.json & apple-app-site-association for Universal/App Links
│   │   ├── manifest.json              # PWA manifest
│   │   └── sw.js                      # Network-First Service Worker (quorum-v2)
│   └── src/
│       ├── components/
│       │   ├── teacher/               # ActivityDrawer, AttendanceTrendsPanel, BorderlineClearanceModal, CommandPalette, ExportModal, RollCallModal, RosterPanel, StudentDrawer, TierBadge
│       │   ├── student/               # AttendanceHeatmap, AttendanceSafetyCalculator, SafetyBadge
│       │   ├── admin/                 # AdminSidebarRail, AdminOverviewPanel, UsersPanel, CoursesPanel, CourseDrawer, InstitutionsPanel, SessionsPanel, AdminReportsPanel, ExcelImportPanel
│       │   └── ui/                    # AnimatedPresence/FadeSwitch, ConfirmModal, Skeleton, ToastProvider
│       ├── constants/                 # events.js, riskTiers.js
│       ├── hooks/                     # useQrRotation, useSessionWebSocket, useTeacherRoute, useTeacherSession
│       ├── pages/
│       │   ├── teacher/               # TeacherConsole, OverviewTab, LiveTab, CoursesTab, HistoryTab, ActivityTab
│       │   ├── Reports.jsx            # Course Bento Hero + 4 sub-tabs (Roster, Alerts, Sessions & Overrides, Trends)
│       │   ├── Scanner.jsx            # Student Portal (Bento Courses, Zoom QR Scanner, Heatmap, Offline Queue)
│       │   ├── NativeScanOverlay.jsx  # Native phone camera /scan?t=... instant handoff overlay
│       │   └── AdminDashboard.jsx     # Resizable-rail Admin Console
│       ├── services/                  # api.js, offline.js
│       ├── utils/                     # teacherRouteUtils.js (+ unit tests), qrToken.js (+ unit tests), exportExcel.js, studentSort.js, teacherCache.js, webauthn.js
│       ├── App.jsx                    # 4-tab Teacher top nav + mobile bottom bar + Activity drawer trigger
│       └── index.css                  # Quorum Sapphire-Glass Light & Dark design system
├── mobile/                            # React Native / Expo TypeScript student app
├── preview/quorum.apk                 # Pre-built Android APK
├── PRODUCTION_OPTIMIZATION_GUIDE.md   # Embedded Redis, caching & scaling guide
├── docker-compose.yml                 # Local container stack
├── erd.mmd / erd.png                  # Database Entity-Relationship Diagram
├── vercel.json                        # Production CSP, security headers, .well-known & SPA rewrites
└── .env.example                       # Environment template
```

---

## Institution Hierarchy

```
Institution  (e.g. UET, MIT)
  └── Department  (e.g. Computer Science, Software Engineering)
        └── Semester  (e.g. Semester 1, Fall 2026)
              └── Section  (e.g. Section A, Section B)
                    └── Students  (assigned at section level)
```

- **Students** belong to a **Section** and automatically inherit their Semester, Department, and Institution.
- **Teachers** and **Institution Admins** are scoped directly to their Institution (and optionally Department).

---

## Database Schema

![ERD](erd.png)

| Model | Key Fields | Description |
|-------|-----------|-------------|
| `CustomUser` | `role`, `section`, `institution`, `is_email_verified`, `device_hash` | Role-based user (`admin`, `teacher`, `student`) with platform-aware device binding |
| `WebAuthnCredential` | `user`, `credential_id`, `public_key`, `sign_count` | Hardware-backed biometric passkeys for web authentication |
| `DailyDeviceLock` | `device_hash`, `user`, `date` | Enforces one student per device per local calendar day |
| `Institution / Department / Semester / Section` | Foreign-key tree | 4-level multi-tenant academic hierarchy |
| `Course / CourseInstructor / CourseLink / Enrollment` | `name`, `is_primary`, `link_type` | Multi-instructor courses, student enrollments, and bidirectional `Theory ↔ Lab` links |
| `AttendanceSession` | `course`, `start_time`, `expiry_time`, `topic`, `is_paused`, `deleted_at`, `is_replicated` | Active/completed sessions with soft-delete (`ActiveSessionManager`), pause, topic, and replication flag |
| `QRToken` | `session`, `token_uuid`, `expiry_time` | Rapidly rotating 5s/10s tokens cached in Redis |
| `AttendanceRecord` | `enrollment`, `session`, `timestamp`, `sync_status` | Unique attendance record per enrollment + session |
| `AttendanceClearance` | `enrollment` (1:1), `cleared_by`, `raw_percentage_at_clearance`, `reason`, `revoked_at` | Transparent borderline grace clearance to 75% with revoke & natural-recovery support |
| `NotificationLog / TeacherNotificationPreference` | `tier`, `custom_note`, `sent_at`, `weekly_digest_enabled` | 24h anti-spam warning cooldowns and Monday digest preferences |
| `AdminAuditLog` | `actor`, `institution`, `action`, `target_type`, `target_id`, `metadata` | Audit trail for admin & teacher overrides, clearances, deletes, restores, and notices |

---

## Getting Started

### Prerequisites
- **Python** 3.12+
- **Node.js** 20+
- **MySQL** 8.0+ (optional in dev; SQLite works out of the box)
- **Docker & Docker Compose** (optional)

### Environment Setup

```bash
cp .env.example backend/.env
```

```env
SECRET_KEY=your-secret-key
DJANGO_SETTINGS_MODULE=attendance_saas.settings.dev
ALLOWED_HOSTS=localhost,127.0.0.1
CORS_ALLOWED_ORIGINS=http://localhost:5173,http://localhost:3000

# Optional MySQL (leave blank to use local SQLite in dev)
DB_NAME=attendance_db
DB_USER=root
DB_PASSWORD=yourpassword
DB_HOST=localhost
DB_PORT=3306

# Production Email (Brevo)
BREVO_API_KEY=your-brevo-api-key
DEFAULT_FROM_EMAIL=Quorum <noreply@yourdomain.com>
PUBLIC_WEB_URL=https://your-app.vercel.app
```

### Running Locally

#### 1. Backend
```bash
cd backend
python -m venv .venv
.venv\Scripts\activate          # Windows
# source .venv/bin/activate     # macOS / Linux

pip install -r requirements.txt
python manage.py migrate
python manage.py createsuperuser

# Start dev server (or use Daphne for full ASGI WebSocket support)
python manage.py runserver 127.0.0.1:8000
# daphne -b 127.0.0.1 -p 8000 attendance_saas.asgi:application
```

#### 2. Frontend
```bash
cd frontend
npm install
npm run dev
```
Open **http://localhost:5173** (Vite proxies `/api` and `/ws` to `http://127.0.0.1:8000`).

#### 3. Running Tests
```bash
# Backend regression & query-count test suite
cd backend
python manage.py test apps.attendance apps.reports apps.courses apps.accounts

# Frontend route & QR token unit tests + build check
cd frontend
node --test src/utils/teacherRouteUtils.test.mjs src/utils/qrToken.test.mjs
npm run build
npm run lint
```

### Running with Docker
```bash
docker-compose up --build
```

---

## API Reference

> Interactive Swagger docs (`/api/schema/swagger-ui/`) are available in development and gated behind `ENABLE_API_DOCS=True` + `IsGlobalAdmin` in production.

### Health & Authentication
| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| `GET` | `/api/health/` | Database + Redis healthcheck (used by Railway) | Public |
| `POST` | `/api/auth/login/` | Login (sets `access_token` & `refresh_token` HTTPOnly cookies + JSON tokens) | Public |
| `POST` | `/api/auth/refresh/` | Silent access token refresh | Public |
| `POST` | `/api/auth/logout/` | Clear auth cookies & revoke session | Public |
| `GET` | `/api/auth/me/` | Current authenticated user profile | ✅ |
| `POST` | `/api/auth/send-verification/` · `/verify-email/` | 6-digit OTP email verification | Public |
| `POST` | `/api/auth/request-password-reset/` · `/confirm-password-reset/` | OTP password reset | Public |
| `POST` | `/api/auth/webauthn/*` | Passkey registration & biometric authentication ceremonies | ✅ / Public |

### Attendance, Sessions & Clearance
| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| `GET` | `/api/auth/courses/` | Teacher's assigned courses with hierarchy, counts & links | Teacher |
| `GET` | `/api/auth/notifications/` · `/teacher-activity/` | Role-aware Bell notifications & teacher audit/restore feed | ✅ / Teacher |
| `GET/POST` | `/api/sessions/` | List/paginate sessions or start a live session (`409` duplicate guard) | Teacher |
| `PATCH/DELETE` | `/api/sessions/{id}/` | Update topic, pause/resume, `+extend`, or soft-delete | Teacher |
| `POST` | `/api/sessions/{id}/restore/` · `/stop/` | Restore deleted session or end live session | Teacher |
| `GET` | `/api/sessions/{id}/roster/` · `/qr/` | `ETag`-cached live roster & rotating QR token (`?interval=5\|10&force=1`) | Teacher |
| `POST` | `/api/sessions/replicate/` | Replicate attendance (`ask`, `create_new`, `merge`, `replace`) | Teacher |
| `POST` | `/api/attendance/mark/` · `/sync/` | Mark via QR token (`in_app` or `native_camera`) & O(1) batched offline sync | Student |
| `POST` | `/api/attendance/override/` | Atomic single/bulk Present or Absent override | Teacher |
| `POST` | `/api/attendance/clearance/` · `/clearance/revoke/` | Grant or revoke borderline attendance clearance (0.5%–5% margin) | Teacher/Admin |

### Reports & Admin
| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| `GET` | `/api/reports/teacher/overview/` | Cached teacher KPIs, needs-attention queue & course summaries | Teacher |
| `GET` | `/api/reports/course/{id}/` | Full course report (`?date_from=&date_to=`, clearances, rates, defaulters) | Teacher/Admin |
| `GET` | `/api/reports/course/{id}/student/{student_id}/` | Student 360 timeline, safety margin, clearance & notice history | Teacher/Admin |
| `POST` | `/api/reports/notify-tier/` · `/notify-student/` | Bulk/single warning emails (optional custom note, 24h cooldown) | Teacher/Admin |
| `GET/PATCH/POST` | `/api/reports/teacher/digest-preferences/` · `/digest-send/` | Weekly at-risk digest settings & instant send | Teacher |
| `GET` | `/api/reports/task-status/{task_id}/` | Scoped async task status polling | ✅ |
| `GET` | `/api/admin/stats/` | Multi-tenant executive overview telemetry & audit activity | Admin |
| `GET/POST` | `/api/admin/institutions/` · `/users/` · `/courses/` · `/enrollments/` | Full admin CRUD, `bulk-action`, `bulk_generate`, hardened `import_file` | Admin |

---

## Role-Based Access

- **Global Superuser (`is_superuser`):** Full cross-institution access and optional Django Admin / OpenAPI access when explicitly enabled.
- **Institution Admin (`role=admin`):** Strictly scoped to their own institution via `shared/admin_scoping.py` — cannot read, mutate, reset devices, or escalate privileges outside their tenant.
- **Teacher (`role=teacher`):** Scoped to assigned courses only; manages live QR sessions, overrides, borderline clearances, alerts, exports, and replication.
- **Student (`role=student`):** Scoped to enrolled courses; scans QR codes (native camera, web PWA, or mobile app), views attendance heatmaps and safety calculators, and queues offline scans.

---

## Security & Hardening

- **Auth & Cookies:** Short-lived JWTs (15m access / 30d rotating blacklisted refresh) stored in `HttpOnly; Secure; SameSite` cookies with explicit `Authorization: Bearer` precedence for cross-site iOS Safari ITP & mobile clients.
- **Production Surface Gating:** `/api/schema/` and `/admin/` are disabled by default in production (`ENABLE_API_DOCS`, `ENABLE_DJANGO_ADMIN`) and restricted to `IsGlobalAdmin` when enabled.
- **Browser Security Headers (`vercel.json`):** Enforces `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and dotfile `404` protections.
- **Multi-Tenant Isolation:** `shared/admin_scoping.py` prevents cross-institution IDOR and privilege escalation across device resets, serializers, bulk generation, imports, and async task polling.
- **Safe Uploads & Exports:** Excel/CSV imports enforce 5 MB size limits, 5,000-row caps, magic-byte validation, random `secrets.token_urlsafe(12)` initial passwords, and spreadsheet formula-injection sanitization.
- **Campus-Wi-Fi-Safe Rate Limiting:** Atomic Redis fixed-window rate limits (`ip+email` keying) protect login and OTP endpoints without blocking shared university NAT gateways.

---

## Performance & Embedded Redis

See [PRODUCTION_OPTIMIZATION_GUIDE.md](PRODUCTION_OPTIMIZATION_GUIDE.md) for full tuning details:
- **$0 Embedded Redis:** Runs inside the Railway backend container (`maxmemory 32mb`, `allkeys-lru`, persistence disabled) with zero-code upgrade to external Redis.
- **O(1) Query Discipline:** Eliminated N+1 queries across overview, stats, reports, notifications, and marking views, paired with composite DB indexes (`0007_add_performance_indexes.py`).
- **Low-Memory Background Workers:** Uses a 2-worker `ThreadPoolExecutor` by default (`CELERY_WORKER_ENABLED=False`) with graceful `atexit` drain, saving ~60–90 MB RAM on Railway.

---

## Deployment

- **Backend (Railway):** Configured via `backend/railway.toml` (`Dockerfile` 2-stage build, `preDeployCommand` running `python manage.py migrate --noinput`, `startCommand: bash start.sh`, healthcheck at `/api/health/`).
- **Frontend (Vercel):** Configured via `vercel.json` (Vite static build, `/api/*` rewrite proxy to Railway, `.well-known` Universal/App Links JSON headers, CSP & security headers).

### Key Railway Environment Variables
```env
DJANGO_SETTINGS_MODULE=attendance_saas.settings.prod
SECRET_KEY=<strong-random-key>
RAILWAY_PUBLIC_DOMAIN=<your-service>.up.railway.app
CORS_ALLOWED_ORIGINS=https://<your-app>.vercel.app
PUBLIC_WEB_URL=https://<your-app>.vercel.app
BREVO_API_KEY=<your-brevo-api-key>
DEFAULT_FROM_EMAIL=Quorum <noreply@yourdomain.com>
# Optional (off by default in production):
# ENABLE_API_DOCS=False
# ENABLE_DJANGO_ADMIN=False
# CELERY_WORKER_ENABLED=False
```

---

## License

Developed as a university SaaS attendance platform project.
