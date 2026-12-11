<h1 align="center">
  <br/>
  🎓 Quorum — SaaS Attendance Management System
  <br/>
</h1>

<p align="center">
  A full-stack, QR-code-based smart attendance platform built for universities and institutions.
  <br/>
  Real-time sessions · Anti-cheat QR rotation · Role-based dashboards · Detailed analytics · Offline PWA
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Django-6.0-0C4B33?style=for-the-badge&logo=django&logoColor=white"/>
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black"/>
  <img src="https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=white"/>
  <img src="https://img.shields.io/badge/JWT-HTTPOnly_Cookie-FF6B6B?style=for-the-badge&logo=jsonwebtokens&logoColor=white"/>
  <img src="https://img.shields.io/badge/MySQL-Database-4479A1?style=for-the-badge&logo=mysql&logoColor=white"/>
  <img src="https://img.shields.io/badge/Railway-Deploy-0B0D0E?style=for-the-badge&logo=railway&logoColor=white"/>
  <img src="https://img.shields.io/badge/Vercel-Frontend-000000?style=for-the-badge&logo=vercel&logoColor=white"/>
</p>

---

## 📋 Table of Contents

- [Overview](#-overview)
- [Features](#-features)
- [Tech Stack](#-tech-stack)
- [Architecture](#-architecture)
- [Project Structure](#-project-structure)
- [Institution Hierarchy](#-institution-hierarchy)
- [Database Schema](#-database-schema)
- [Getting Started](#-getting-started)
  - [Prerequisites](#prerequisites)
  - [Environment Setup](#environment-setup)
  - [Running with Docker](#running-with-docker-recommended)
  - [Running Locally (Manual)](#running-locally-manual)
- [API Reference](#-api-reference)
- [Role-Based Access](#-role-based-access)
- [Security](#-security)
- [Deployment](#-deployment)

---

## 🌟 Overview

**Quorum** is a production-grade, multi-tenant SaaS Attendance Management System designed for universities and institutions. It allows teachers to host live, QR-code-based attendance sessions, students to scan and mark themselves present (even offline with automatic sync), and admins to manage the full institution hierarchy — all through a single, beautifully designed web application deployed on Railway (backend) and Vercel (frontend).

---

## 📖 Comprehensive System Documentation

### 1. Secure Live Attendance (Anti-Proxy System)
**What it does:** Allows teachers to take attendance instantly without calling out names, guaranteeing that only students physically present in the room can mark themselves attending.
**How it works:** When a teacher starts a class (with optional lecture topic and per-course remembered duration), the system generates a live QR code that auto-rotates every **10 seconds or 5 seconds** (toggleable live). Teachers can also trigger **Force Rotate** (`?force=1`), which immediately invalidates previous tokens beyond the 5-second grace window so photographed codes fail instantly, **Pause/Resume** scanning mid-lecture, extend time in **+5m** increments, or launch **Projector Mode** / **Quick Roll-Call Grid** fallback. An atomic `409 Conflict` guard prevents duplicate live sessions per course.

### 2. Biometric Passkeys (WebAuthn / FIDO2) & Platform-Aware Device Binding
**What it does:** Ensures one student equals one authenticated device using hardware-backed biometrics — Fingerprint, PIN, Pattern, Face Unlock (Android), Touch ID / Face ID (iOS/macOS), or Windows Hello — while supporting native hardware binding on the React Native mobile app (`X-Client-Platform: mobile`).
**How it works:** When a student logs in on the web, the platform auto-triggers a biometric prompt after a 750 ms warm-up delay. WebAuthn challenges are validated server-side using `py-webauthn` and stored in a **MySQL-backed shared cache** so multi-worker deployments share state cleanly. Daily device locks (`DailyDeviceLock`) prevent account switching on the same device within a day. Administrators have one-click **Reset Passkey**, **Reset Device**, and **Clear Daily Lock** controls, backed by **38 automated WebAuthn regression tests**.

### 3. Smart Attendance Alerts, Cooldowns & Weekly Teacher Digests
**What it does:** Automatically flags students below the global **75%** attendance threshold and lets instructors preview, customize, and dispatch targeted warnings without spamming students.
**How it works:** Students are categorized into three risk tiers using a single source of truth across backend and frontend:
- 🔴 **Critical:** Below 25% attendance.
- 🟠 **Severe:** Between 25% and 50% attendance.
- 🟡 **Warning:** Between 50% and 75% attendance.
Teachers can preview warning emails before sending, attach an **optional custom instructor note**, and include each student's real standing and exact consecutive classes needed to recover. Every dispatch is tracked in `NotificationLog` with a **24-hour anti-spam cooldown** (`429` protection with explicit override) and real-time Celery task status polling. Teachers can also opt into automated Monday **Weekly At-Risk Digest** emails (or send an instant digest) from the Settings drawer.

### 4. Admin Console, Audit Logging & Excel Data Imports
**What it does:** Gives institution administrators a fast, collapsible-rail console with real 7-day telemetry, paginated user directory with bulk actions, multi-instructor course management, and safe Excel onboarding.
**How it works:** Admins can upload `.xlsx` spreadsheets with a full **Dry Run** validation step that highlights row-level errors before committing, manage multi-instructor courses via `CourseDrawer`, monitor live sessions, review Bell notifications, and audit sensitive actions (`AdminAuditLog`).

### 5. Multi-Tier Hierarchy & Multi-Tenant Architecture
**What it does:** Organizes multiple universities and institutions cleanly in one platform without leaking branding or data across tenants.
**How it works:** Data follows a 4-level tree: `Institution` ➔ `Department` ➔ `Semester` ➔ `Section` ➔ `Students`. All Excel (`.xlsx`), CSV (`.csv`), and Print/PDF attendance exports dynamically pull institution, department, semester, section, and instructor metadata from the course with unified registration-number sorting.

### 6. Real-Time Live Feed (WebSockets & Django Channels)
**What it does:** Streams student scans, manual overrides, and session updates (pause, extend, topic edits, stop) to the teacher's browser with zero page reloads.
**How it works:** Opening a live session connects to `/ws/sessions/<id>/` authenticated via HTTPOnly JWT cookies or `?token=` query fallback. Incoming scans appear immediately in the searchable **Live Class Roster** and animated **Live Scan Feed** (with late-window badges), backed by lightweight `/api/sessions/<id>/roster/` adaptive polling and automatic `InMemoryChannelLayer` fallback if Redis is unavailable.

### 7. Asynchronous Task Queue (Celery + Redis) & Attendance Replication
**What it does:** Offloads warning emails and weekly digests to Celery workers (with automatic synchronous eager fallback) and supports safe attendance replication across sessions.
**How it works:** Teachers can replicate a completed or live session into the same course (`Theory → Theory`) or an admin-linked course (`Theory ↔ Lab` via `CourseLink`) with custom date/time scheduling and explicit conflict resolution (`Add as New Class`, `Merge Missing Students`, or confirmed `Replace Existing Class`).

### 8. Client-Side QR Rendering & Smooth Modular UI
**What it does:** Minimizes server CPU/bandwidth during rapid 5s/10s QR rotations while keeping dashboard navigation crisp and flicker-free.
**How it works:** The backend returns lightweight UUID token payloads rendered locally onto an HTML5 `<canvas>` via `qrcode` (~95% payload reduction). Both Admin and Teacher consoles use `FadeSwitch` / `AnimatedPresence` fade transitions, shimmering `Skeleton` loaders, stale-while-revalidate tab caching, and browser URL/Back-button history syncing.

---

## ✨ Features

### 👨‍🏫 Teacher Console (7 Routed Tabs)
| Feature | Description |
|---------|-------------|
| 📊 **Overview Board** | Real KPIs (courses, live status, sessions this week, at-risk count), 1-tap Quick-Start Class bar, Needs Attention queue, and real 7-session course sparklines |
| 🟢 **Live QR Presentation** | Two-column Live view with **10s / 5s** rotation toggle, true **Force Rotate** (`?force=1`), **Pause / Resume**, **+5m extend**, inline lecture topic, and late-window badge |
| ⚡ **Searchable Live Roster & Scan Feed** | Real-time WebSocket scan stream, search (`/`), status filters (`All / Present / Absent`), Reg No. vs Recent Scans sort, and 1-click optimistic attendance toggles |
| 🔍 **Projector Mode & Roll-Call Grid** | Fullscreen focus-trapped QR modal (`Q`) with live counts & last-scanned toast, plus a full-screen tap-to-toggle Roll-Call grid for Wi-Fi/camera fallback |
| 👤 **Student 360 Drawer** | Click any student from Overview, Live, Alerts, or Reports to inspect attendance ring, safety margin ("safe to miss / needed to recover"), full session timeline with inline overrides, and notice history |
| ⚠️ **Smart Alerts v2** | Tier filter chips (`Critical / Severe / Warning`), email preview modal with **optional custom instructor note**, 24h anti-spam cooldowns, delivery status polling, and weekly digest preferences |
| 📜 **Paginated History & Undo Safety** | Filter past sessions by course, date range, or topic; edit topics inline; replicate to same/linked courses; soft-delete with **10-second Undo toast** and Activity Log restore |
| 📈 **Reports, Trends & Multi-Tenant Exports** | Segmented Summary Roster, silent Session Override panel, SVG attendance trend line & weekday breakdown, and `.xlsx` / `.csv` / Print-PDF export driven dynamically by Institution metadata |
| ⌨️ **Command Palette & URL Sync** | `Ctrl/Cmd+K` quick switcher (`Q` zoom QR, `R` force rotate, `/` focus roster search) plus browser Back/Forward and F5 refresh persistence |

### 👨‍🎓 Student Portal & Mobile App
| Feature | Description |
|---------|-------------|
| 📷 **QR Scanner (Web & Mobile)** | In-browser camera QR scanner (PWA) and dedicated React Native / Expo mobile app (`/mobile`, pre-built APK in `/preview/quorum.apk`) |
| ✔️ **Instant Confirmation & Safety Calculator** | Live scan feedback plus personal attendance standing showing how many classes can be safely missed or must be attended to stay above 75% |
| 🔒 **Token Validation & Biometrics** | Server-side rotating token check (rejects paused, expired, or force-rotated codes) paired with WebAuthn passkeys (web) or hardware device binding (mobile) |
| 📴 **Offline Mode & PWA** | Scans queued in IndexedDB when offline and synced automatically upon reconnect |

### 🛡️ Admin Console
| Feature | Description |
|---------|-------------|
| 🎛️ **Collapsible Sidebar Rail & Executive Overview** | Draggable left navigation rail that collapses to a left-edge knob, paired with 7-day telemetry, needs-attention queue, department health, and live QR monitoring |
| 🏫 **Institution Hierarchy** | Full tree management: Institution → Department → Semester → Section |
| 👥 **Paginated User Directory** | Server-side search, cascading hierarchy filters, auto-derived registration numbers, and multi-select bulk actions |
| 📂 **Excel Bulk Import & Generation** | Dry-run validated `.xlsx` uploads and batch student account generation assigned directly to a section |
| 📚 **Multi-Instructor Courses & Links** | Slide-over `CourseDrawer` for multi-instructor assignments, student enrollment, and `CourseLink` (`Theory ↔ Lab`) replication pairing |
| 🔓 **Security & Audit Controls** | Clear Daily Locks, reset Device Bindings, reset Biometric Passkeys, inspect Bell notifications, and track actions via `AdminAuditLog` |

### 📈 Reports & Analytics
| Feature | Description |
|---------|-------------|
| 📊 **Per-Course Reports & Date Filtering** | Full attendance matrix with registration numbers, tier standing, safety metrics, and optional `date_from` / `date_to` filtering |
| 📉 **Attendance Trends & Weekday Breakdown** | Interactive SVG session-by-session rate chart vs the 75% reference line, best/lowest session callouts, and weekday averages |
| 📥 **Multi-Tenant Excel, CSV & Print-PDF** | Export full matrices or single-session roll-call sheets branded dynamically with each institution's name, department, semester, section, and instructor |
| 🔄 **Silent Session Override** | Retroactive single or bulk Present/Absent corrections with zero page flicker, accessible checkboxes, and full audit logging |

### 🔐 Authentication & Security
| Feature | Description |
|---------|-------------|
| 🔑 **Passkey (WebAuthn / FIDO2)** | Passwordless biometric sign-in via Touch ID, Face ID, or Windows Hello with instant 1-tap verification and admin recovery |
| 🍪 **HTTPOnly Cookie Auth** | JWT tokens stored in `HttpOnly` cookies — immune to XSS attacks |
| 🔁 **Silent Token Refresh** | Access token refreshes silently in the background; users never get logged out mid-session |
| 📧 **Email Verification (OTP)** | 6-digit OTP sent via email on signup; must be verified before first login |
| 🔑 **Password Reset via OTP** | Secure, code-based password reset flow without magic links |
| 🚦 **IP-Based Rate Limiting** | Login, OTP, and reset endpoints are protected against brute-force attacks |
| 🛡️ **Role-Based Permissions** | `IsTeacher`, `IsStudent`, `IsAdminUser` permission classes enforce access at the API layer |

---

## 🛠 Tech Stack

### Backend
| Technology | Version | Purpose |
|-----------|---------|---------|
| **Django** | 6.0 | Web framework & ORM |
| **Django Channels** | 4.3 | WebSocket handling & real-time live attendance broadcasting |
| **Daphne** | 4.2 | ASGI server for production WebSocket & HTTP traffic |
| **Celery** | 5.6 | Distributed asynchronous task queue for email alerts & heavy jobs |
| **Redis** | 8.1 / 7+ | In-memory message broker, result backend, and Channels layer |
| **Django REST Framework** | 3.15 | REST API layer |
| **SimpleJWT** | 5.3 | JWT authentication (15m access / 30d refresh, via HTTPOnly cookies) |
| **django-cors-headers** | 4.3 | Cross-origin request handling |
| **django-ratelimit** | 4.1 | IP-based rate limiting on auth endpoints |
| **django-anymail** | 10+ | Transactional email via Brevo API (production) |
| **openpyxl** | 3.1 | Excel `.xlsx` parsing for bulk user import |
| **qrcode[pil]** | 7.4 | QR code generation (fallback) |
| **drf-spectacular** | 0.28 | Auto-generated OpenAPI / Swagger docs |
| **sentry-sdk** | latest | Error tracking in production |
| **MySQL / SQLite** | — | Database (MySQL in production, SQLite in dev) |
| **WhiteNoise** | 6.7 | Static file serving |

### Frontend
| Technology | Version | Purpose |
|-----------|---------|---------|
| **React** | 19 | UI framework |
| **Vite** | 8 | Build tool & dev server |
| **Axios** | 1.18 | HTTP client with queued JWT refresh interceptor |
| **qrcode** | 1.5 | Client-side HTML5 canvas QR code generation |
| **jsQR** | 1.4 | Client-side QR code scanning |
| **Lucide React** | 1.21 | Icon library |
| **Vanilla CSS** | — | Custom design system with GPU-accelerated animations |
| **PWA / Service Worker** | — | Offline support and installability |

---

## 🏗 Architecture

```
┌─────────────────────────────────────────────────────────┐
│                     React Frontend                       │
│  ┌─────────────┐  ┌──────────────┐  ┌───────────────┐  │
│  │  Teacher     │  │  Student QR  │  │  Admin Panel  │  │
│  │  Dashboard   │  │   Scanner    │  │  (5 tabs)     │  │
│  └──────┬──────┘  └──────┬───────┘  └───────┬───────┘  │
│         │                │                  │           │
│   WebSocket (Live)  Axios (HTTPOnly JWT)    │           │
└─────────┼────────────────┼──────────────────┴───────────┘
          │ ws://          │ HTTPS / REST API
┌─────────▼────────────────▼──────────────────────────────┐
│            Daphne ASGI + Django REST API                │
│  ┌──────────┐ ┌─────────────┐ ┌──────────┐ ┌────────┐  │
│  │ /auth/*  │ │ /sessions/* │ │/attend/* │ │/report │  │
│  │ (cookie) │ │ (QR rotate) │ │ (scan)   │ │ /*     │  │
│  └────┬─────┘ └──────┬──────┘ └────┬─────┘ └────┬───┘  │
│       │              │             │            │       │
│  ┌────▼──────────────▼─────────────▼────────────▼───┐  │
│  │         Django Channels + Celery Queue           │  │
│  │   WebSocket Groups · Background Task Workers      │  │
│  └───────────────────┬──────────────────────────────┘  │
│                      │                                  │
│             ┌────────▼─────────┐                        │
│             │  Redis 7 Broker  │                        │
│             └──────────────────┘                        │
│                  Permission Layer                        │
│          IsTeacher | IsStudent | IsAdminUser             │
└───────────────────────────┬─────────────────────────────┘
                            │
┌───────────────────────────▼─────────────────────────────┐
│              MySQL (Railway) / SQLite (Dev)              │
│  Users · Institutions · Departments · Semesters ·       │
│  Sections · Courses · Enrollments · Sessions · Records  │
└─────────────────────────────────────────────────────────┘
```

---

## 📁 Project Structure

```
SaaS-Attendance-App/
├── backend/
│   ├── apps/
│   │   ├── accounts/
│   │   │   ├── authentication.py      # CookieJWTAuthentication (cookie + bearer fallback)
│   │   │   ├── models/                # CustomUser, WebAuthnCredential, DailyDeviceLock, AdminAuditLog
│   │   │   ├── serializers.py         # UserSerializer + platform-aware JWT login serializer
│   │   │   ├── serializers_admin.py   # Admin-facing serializers with computed fields
│   │   │   ├── views_auth.py          # Login (cookie), refresh, logout, profile
│   │   │   ├── views_otp.py           # OTP verification
│   │   │   ├── views_password.py      # Password reset
│   │   │   ├── views_device.py        # Device binding & daily lock management
│   │   │   ├── views_webauthn.py      # WebAuthn passkey registration & verification
│   │   │   ├── views_teacher.py       # Teacher activity & deleted-session restore feed
│   │   │   ├── views_admin.py         # AdminUserViewSet: CRUD, bulk actions, Excel import
│   │   │   ├── views_admin_stats.py   # Admin 7-day telemetry & role-aware notifications
│   │   │   ├── urls.py                # /auth/* routes
│   │   │   └── permissions.py         # IsTeacher, IsStudent, IsAdminUser
│   │   ├── attendance/
│   │   │   ├── models.py              # AttendanceSession (soft-delete, topic, pause), QRToken, AttendanceRecord
│   │   │   ├── consumers.py           # WebSocket consumer for live scans, overrides & session updates
│   │   │   ├── routing.py             # Channels WebSocket URL routing
│   │   │   ├── middleware.py          # WebSocket JWT cookie & ?token= query auth
│   │   │   ├── qr_service.py          # QR token rotation & true force-invalidation
│   │   │   ├── services/
│   │   │   │   ├── replication_service.py # Same-course & CourseLink session replication
│   │   │   │   └── websocket_service.py   # Safe broadcast dispatcher for real-time events
│   │   │   ├── views_sessions.py      # Session CRUD, PATCH pause/extend/topic, restore, roster, QR
│   │   │   ├── views_marking.py       # QR scan validation, offline sync & live WebSocket broadcast
│   │   │   └── views_override.py      # Atomic bulk attendance override + audit log
│   │   ├── courses/
│   │   │   ├── models.py              # Course, Enrollment, CourseInstructor, CourseLink
│   │   │   ├── services.py            # Course management service layer
│   │   │   └── views_admin.py         # Course, link & enrollment management
│   │   ├── institutions/
│   │   │   └── models.py              # Institution, Department, Semester, Section
│   │   └── reports/
│   │       ├── models.py              # NotificationLog (cooldowns), TeacherNotificationPreference
│   │       ├── email_templates.py     # Global 75% tier templates, instructor notes & weekly digest
│   │       ├── services.py            # Report metrics, cooldown checks & email dispatch
│   │       ├── tasks.py               # Celery async warning & weekly digest tasks
│   │       └── views.py               # Overview, course reports, Student 360, alerts, digest prefs
│   ├── shared/                        # Shared utilities (attendance safety calc, rate limiting, cookies)
│   ├── attendance_saas/
│   │   ├── asgi.py                    # ASGI entrypoint for Daphne & Channels
│   │   ├── celery.py                  # Celery application initialization
│   │   ├── settings/
│   │   │   ├── base.py                # Shared settings (Channels, Celery + Beat, JWT, CORS)
│   │   │   ├── dev.py                 # SQLite dev config (in-memory Channels, eager Celery)
│   │   │   └── prod.py                # MySQL + Redis/InMemory fallback + Celery workers
│   │   └── urls.py                    # Root URL routing
│   ├── manage.py
│   └── requirements.txt
├── frontend/
│   ├── public/
│   │   ├── manifest.json              # PWA manifest
│   │   ├── sw.js                      # Service worker for offline caching
│   │   ├── favicon.svg
│   │   └── icons.svg
│   ├── src/
│   │   ├── components/
│   │   │   ├── QRCodeDisplay.jsx      # High-performance client-side QR canvas renderer
│   │   │   ├── QrZoomModal.jsx        # Focus-trapped Projector Mode fullscreen QR modal
│   │   │   ├── AttendanceAlertsPanel.jsx # Smart Alerts v2 with preview, notes & cooldowns
│   │   │   ├── ReplicateAttendanceButton.jsx # Session replication & conflict modal
│   │   │   ├── SessionOverridePanel.jsx # Accessible bulk/single override table
│   │   │   ├── DashboardActionCard.jsx # Accessible launcher cards
│   │   │   ├── NotificationsPopover.jsx # Role-aware live Bell popover
│   │   │   ├── SettingsDrawer.jsx     # Theme, profile & teacher weekly digest controls
│   │   │   ├── RoleRouter.jsx         # Role-based workspace router
│   │   │   ├── ui/                    # AnimatedPresence/FadeSwitch, ConfirmModal, Skeleton, ToastProvider
│   │   │   ├── teacher/               # RosterPanel, RollCallModal, StudentDrawer, AttendanceTrendsPanel, ExportModal, CommandPalette, TierBadge
│   │   │   └── admin/                 # AdminSidebarRail, AdminOverviewPanel, UsersPanel, CoursesPanel, CourseDrawer, InstitutionsPanel, SessionsPanel, ExcelImportPanel
│   │   ├── constants/
│   │   │   ├── events.js              # Auth event names
│   │   │   └── riskTiers.js           # Single source of truth for 75% threshold & tier tokens
│   │   ├── hooks/
│   │   │   ├── useQrRotation.js       # Auto-rotation, 10s/5s switch & force-rotate hook
│   │   │   ├── useSessionWebSocket.js # Real-time session WebSocket hook with ?token= fallback
│   │   │   ├── useTeacherRoute.js     # Zero-dependency browser URL/Back-button tab sync
│   │   │   └── useTeacherSession.js   # Centralized teacher session, roster & scan-feed state
│   │   ├── pages/
│   │   │   ├── Login.jsx              # Auth page (password + WebAuthn biometric flow)
│   │   │   ├── EmailVerification.jsx  # OTP verification page
│   │   │   ├── ForgotPassword.jsx     # OTP password reset flow
│   │   │   ├── AdminDashboard.jsx     # Admin console with collapsible sidebar rail
│   │   │   ├── Dashboard.jsx          # Delegates to TeacherConsole
│   │   │   ├── teacher/               # TeacherConsole, OverviewTab, LiveTab, CoursesTab, HistoryTab, ActivityTab
│   │   │   ├── Reports.jsx            # Segmented Summary / Override / Trends & Exports page
│   │   │   └── Scanner.jsx            # Student QR scanner with offline queue & safety calculator
│   │   ├── services/
│   │   │   ├── api.js                 # Axios instance + queued silent refresh interceptor
│   │   │   └── offline.js             # IndexedDB queue for offline attendance scans
│   │   ├── utils/
│   │   │   ├── date.js                # UTC-safe date formatting helpers
│   │   │   ├── exportExcel.js         # Multi-tenant Excel (.xlsx) & CSV generators
│   │   │   ├── studentSort.js         # Shared registration-number natural sort
│   │   │   └── teacherCache.js        # Stale-while-revalidate tab cache (clears on logout)
│   │   ├── App.jsx                    # Root shell, navbar, LiveNavBadge & route state
│   │   ├── index.css                  # Design system (crisp glass tokens, transitions, print CSS)
│   │   └── main.jsx                   # React entry point
│   ├── nginx.conf                     # Nginx config for Docker deployment
│   ├── Dockerfile                     # Frontend Docker image
│   ├── vercel.json                    # Vercel SPA rewrite rules
│   └── package.json
├── mobile/                            # React Native / Expo TypeScript student mobile app
├── preview/quorum.apk                 # Pre-built Android APK artifact
├── docker-compose.yml                 # Multi-service local stack (Django + MySQL + React)
├── erd.mmd                            # Entity-relationship diagram (Mermaid source)
├── erd.png                            # Entity-relationship diagram (rendered)
├── vercel.json                        # Root-level Vercel config
└── .env.example                       # Environment variable template
```

---

## 🏛 Institution Hierarchy

The system uses a **4-level hierarchy** for organizing students:

```
Institution  (e.g. MIT, UET)
  └── Department  (e.g. Computer Science, Software Engineering)
        └── Semester  (e.g. Semester 1, Fall 2026)
              └── Section  (e.g. Section A, Section B)
                    └── Students  (assigned at section level)
```

- **Students** are assigned to a **Section**. Their Department, Semester, and Institution are all **derived automatically** from their section — no redundant data entry.
- **Teachers and Admins** are assigned directly to an Institution and optionally a Department.
- The Admin Panel's **Users tab** provides **cascading dropdown filters** (Institution → Department → Semester → Section) to drill down and view exactly the students you need.
- The **Excel Import** and **Bulk Generate** features allow batch-assigning users directly to a selected Section in one step.

---

## 🗄 Database Schema

The Entity-Relationship Diagram is available in the repository:

![ERD](erd.png)

**Core Models:**

| Model | Key Fields | Description |
|-------|-----------|-------------|
| `CustomUser` | `role`, `section` (FK), `institution` (FK), `is_email_verified` | Custom user with role-based hierarchy. Students derive institution/department from their section. |
| `EmailVerificationCode` | `code`, `purpose`, `expires_at`, `failed_attempts` | OTP codes for email verification and password reset. Max 5 failed attempts. |
| `Institution` | `name`, `slug`, `domain` | University or organisation. Domain used for email validation during import. |
| `Department` | `name`, `institution` (FK) | Department within an institution. |
| `Semester` | `number`, `department` (FK) | Semester or term within a department. |
| `Section` | `name`, `semester` (FK) | Class section. Students are assigned here. |
| `Course` | `name`, `institution`, `department`, `section` (FK) | Academic course, optionally scoped to a section. |
| `CourseInstructor` | `course`, `instructor`, `is_primary` | Many-to-many between courses and teachers. |
| `CourseLink` | `source_course`, `target_course`, `link_type` | Bidirectional pairing (`Theory ↔ Lab`) for cross-course attendance replication. |
| `Enrollment` | `student`, `course` | Many-to-many student-course enrollment. Unique per student+course. |
| `AttendanceSession` | `course`, `start_time`, `expiry_time`, `topic`, `is_paused`, `deleted_at`, `is_replicated` | Live or replicated session with soft-delete (`ActiveSessionManager`), lecture topic, and pause support. |
| `QRToken` | `session`, `token_uuid`, `expiry_time` | Rolling 5s/10s token; immediately invalidated on Force Rotate or Pause. |
| `AttendanceRecord` | `enrollment`, `session`, `timestamp`, `sync_status` | One record per enrollment per session. Unique constraint prevents duplicates. |
| `NotificationLog` | `course`, `student`, `tier`, `custom_note`, `status`, `sent_at` | Tracks dispatched warning emails for 24h anti-spam cooldowns and Student 360 history. |
| `TeacherNotificationPreference` | `teacher`, `weekly_digest_enabled`, `last_digest_sent_at` | Stores teacher opt-in and last delivery time for weekly at-risk digests. |
| `AdminAuditLog` | `actor`, `institution`, `action`, `target_type`, `target_id`, `metadata` | Immutable audit trail for admin & teacher overrides, session deletes/restores, and notices. |

---

## 🚀 Getting Started

### Prerequisites

- **Python** 3.10+
- **Node.js** 18+
- **MySQL** 8.0+ (or use SQLite for development — no setup required)
- **Docker & Docker Compose** (optional, for containerised setup)

---

### Environment Setup

Copy the example environment file and fill in your values:

```bash
cp .env.example backend/.env
```

```env
# backend/.env

# Django
SECRET_KEY=your-very-secret-django-key
DJANGO_SETTINGS_MODULE=attendance_saas.settings.dev

# Allowed hosts & CORS
ALLOWED_HOSTS=localhost,127.0.0.1
CORS_ALLOWED_ORIGINS=http://localhost:5173,http://localhost:3000

# MySQL (leave blank to use SQLite in dev)
DB_NAME=attendance_db
DB_USER=root
DB_PASSWORD=yourpassword
DB_HOST=localhost
DB_PORT=3306

# Email (dev uses console backend by default — no config needed)
# For production, set Brevo API key:
BREVO_API_KEY=your-brevo-api-key
DEFAULT_FROM_EMAIL=Quorum <noreply@yourdomain.com>
```

---

### Running with Docker (Recommended)

```bash
# Clone the repository
git clone https://github.com/ahmadmushtaq1333/SaaS-Attendance-App-.git
cd SaaS-Attendance-App-

# Start all services (Django + MySQL + React via Nginx)
docker-compose up --build
```

| Service | URL |
|---------|-----|
| Frontend | http://localhost:5173 |
| Backend API | http://localhost:8000/api |
| Swagger Docs | http://localhost:8000/api/schema/swagger-ui/ |

---

### Running Locally (Manual)

#### 1. Backend

```bash
cd backend

# Create and activate a virtual environment
python -m venv venv
venv\Scripts\activate        # Windows
# source venv/bin/activate   # macOS/Linux

# Install dependencies
pip install -r requirements.txt

# Set dev settings
set DJANGO_SETTINGS_MODULE=attendance_saas.settings.dev  # Windows
# export DJANGO_SETTINGS_MODULE=attendance_saas.settings.dev  # macOS/Linux

# Run migrations (creates a local db.sqlite3)
python manage.py migrate

# Create a superuser (admin account)
python manage.py createsuperuser

# Start the ASGI development server (supports HTTP + WebSockets)
daphne -b 127.0.0.1 -p 8000 attendance_saas.asgi:application

# Run the full backend test suite (172 tests)
python manage.py test apps.attendance apps.reports apps.courses apps.accounts
```

> **Note:** In development, emails (OTP codes) are printed to the terminal console instead of being sent. Check your terminal output when testing email verification.

#### 2. Frontend

```bash
cd frontend

# Install dependencies
npm install

# Start the dev server
npm run dev
```

The app will be available at **http://localhost:5173**

---

## 📡 API Reference

Full interactive API docs via Swagger UI:
```
http://localhost:8000/api/schema/swagger-ui/
```

### Authentication Endpoints

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| `POST` | `/api/auth/login/` | Login — sets `access_token` & `refresh_token` HTTPOnly cookies | Public |
| `POST` | `/api/auth/refresh/` | Silently refresh access token using refresh cookie | Public |
| `POST` | `/api/auth/logout/` | Clear auth cookies | Public |
| `GET` | `/api/auth/me/` | Get current user profile | ✅ |
| `POST` | `/api/auth/send-verification/` | Send OTP verification email | Public |
| `POST` | `/api/auth/verify-email/` | Verify email with 6-digit OTP | Public |
| `POST` | `/api/auth/request-password-reset/` | Send password reset OTP | Public |
| `POST` | `/api/auth/confirm-password-reset/` | Reset password with OTP | Public |

### Teacher / Course Endpoints

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| `GET` | `/api/auth/courses/` | List teacher's assigned courses with hierarchy, counts & linked courses | Teacher |
| `GET` | `/api/auth/notifications/` | Role-aware in-app Bell notifications | ✅ |
| `GET` | `/api/auth/teacher-activity/` | Teacher audit log & restorable deleted sessions | Teacher |
| `POST` | `/api/sessions/` | Create a live session (atomic `409` duplicate guard, 1–480m clamp, optional `topic`) | Teacher |
| `GET` | `/api/sessions/` | List/paginate sessions (`?course=`, `?active=1`, `?date_from=`, `?date_to=`, `?search=`, `?page=`) | Teacher |
| `PATCH` | `/api/sessions/{id}/` | Update session `topic`, toggle `is_paused`, or extend via `extend_minutes` | Teacher |
| `DELETE` | `/api/sessions/{id}/` | Soft-delete session (logged to audit trail; supports Undo) | Teacher |
| `POST` | `/api/sessions/{id}/restore/` | Restore a soft-deleted attendance session | Teacher |
| `GET` | `/api/sessions/{id}/roster/` | Lightweight live roster (enrolled students, present flags & scan times) | Teacher |
| `GET` | `/api/sessions/{id}/qr/` | Fetch rotating QR token (`?interval=5\|10`, `?lightweight=1`, `?force=1`) | Teacher |
| `POST` | `/api/sessions/{id}/stop/` | Immediately end session and broadcast WebSocket termination | Teacher |
| `POST` | `/api/sessions/replicate/` | Replicate attendance to same or linked course (`ask`, `create_new`, `merge`, `replace`) | Teacher |
| `POST` | `/api/attendance/mark/` | Mark attendance via rotating QR token | Student |
| `POST` | `/api/attendance/sync/` | Sync offline-queued student scans | Student |
| `POST` | `/api/attendance/override/` | Atomic single/bulk Present or Absent override | Teacher |
| `GET` | `/api/reports/teacher/overview/` | Aggregated teacher KPIs, needs-attention queue & 7-session sparklines | Teacher |
| `GET` | `/api/reports/course/{id}/` | Full course report (`?date_from=`, `?date_to=`, registration numbers, rates, meta) | Teacher/Admin |
| `GET` | `/api/reports/course/{id}/student/{student_id}/` | Student 360 profile (timeline, safety margin, notice history) | Teacher/Admin |
| `POST` | `/api/reports/notify-tier/` | Dispatch bulk tier warnings (optional `custom_note`, 24h cooldown) | Teacher/Admin |
| `POST` | `/api/reports/notify-student/` | Dispatch single-student warning (optional `custom_note`, 24h cooldown) | Teacher/Admin |
| `GET` | `/api/reports/task-status/{task_id}/` | Poll async Celery email delivery status | ✅ |
| `GET/PATCH` | `/api/reports/teacher/digest-preferences/` | Get or toggle weekly teacher at-risk digest email | Teacher |
| `POST` | `/api/reports/teacher/digest-send/` | Send an on-demand weekly digest email immediately | Teacher |

### Admin Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/admin/stats/` | Executive overview telemetry, department health & audit activity |
| `GET/POST` | `/api/admin/institutions/` | List / create institutions |
| `GET/PUT/DELETE` | `/api/admin/institutions/{id}/` | Get / update / delete institution |
| `GET/POST` | `/api/admin/users/` | Paginated user directory & user creation |
| `POST` | `/api/admin/users/bulk-action/` | Multi-select bulk verify/activate/delete actions |
| `POST` | `/api/admin/users/bulk_generate/` | Generate N accounts with auto emails |
| `POST` | `/api/admin/users/import_file/` | Bulk import from `.xlsx` spreadsheet (with dry-run validation) |
| `GET/POST` | `/api/admin/courses/` | List / create multi-instructor courses |
| `GET/POST` | `/api/admin/enrollments/` | List / create enrollments |

---

## 👥 Role-Based Access

```
Superuser (Django is_superuser)
  └── Full access to all institutions, users, and system settings
  └── Can create admin-role accounts via bulk import

Admin (role=admin, institution-scoped)
  └── Can manage their institution's departments, users, courses, sessions
  └── Cannot create superusers or admin accounts via bulk import

Teacher (role=teacher)
  └── Can create/manage sessions for their assigned courses only
  └── Can view & export reports for their own courses
  └── Can manually override individual student attendance

Student (role=student, section-scoped)
  └── Can scan QR codes to mark attendance for enrolled courses
  └── Can view own attendance history
  └── Offline scans are queued and synced automatically on reconnect
```

---

## 🔐 Security

| Mechanism | Detail |
|-----------|--------|
| **HTTPOnly Cookie JWT** | Access/refresh tokens are stored in `HttpOnly; SameSite=Lax; Secure` cookies — invisible to JavaScript, immune to XSS |
| **Silent Token Refresh** | Axios interceptor catches 401s, queues in-flight requests, refreshes the token, and replays them transparently |
| **Short-lived Access Tokens** | 15-minute access token lifetime minimises the window of compromise |
| **30-day Refresh Tokens** | Persistent login without re-authentication; rotated and blacklisted on every use |
| **OTP-based Verification** | 6-digit code with 15-minute expiry and max 5 failed attempts before lockout |
| **IP Rate Limiting** | Login: 10/min, OTP send: 5/min, OTP verify: 10/min — blocks brute-force attacks |
| **Anti-Cheat QR Rotation** | QR tokens rotate every 10 seconds — screenshots shared between students are immediately invalid |
| **Role-based Permissions** | `IsTeacher`, `IsStudent`, `IsAdminUser` Django permission classes enforce access at every view |
| **Scope Isolation** | Institution-scoped admins can only access data within their own institution |
| **Email Enumeration Prevention** | Auth endpoints return generic messages regardless of whether an email exists |
| **Device Binding & Salt** | Associates a student's account with their primary device using a persisted random salt to prevent fingerprint collisions. Admins can clear Daily Locks or reset Device Bindings via the UI. |

---

## 🚢 Deployment

The system is deployed on:
- **Backend:** [Railway](https://railway.app) — Django + Gunicorn + MySQL plugin
- **Frontend:** [Vercel](https://vercel.com) — Static React build with SPA rewrite rules

### Key Production Environment Variables (Railway)

```env
DJANGO_SETTINGS_MODULE=attendance_saas.settings.prod
SECRET_KEY=<strong-random-key>
ALLOWED_HOSTS=<your-railway-domain>.railway.app
RAILWAY_PUBLIC_DOMAIN=<your-railway-domain>.railway.app

# Set by Railway MySQL plugin automatically:
MYSQLDATABASE=...
MYSQLUSER=...
MYSQLPASSWORD=...
MYSQLHOST=...
MYSQLPORT=...

# CORS — set your Vercel URL:
CORS_ALLOWED_ORIGINS=https://your-app.vercel.app
VERCEL_DOMAIN=your-app.vercel.app

# Email
BREVO_API_KEY=<your-brevo-api-key>
DEFAULT_FROM_EMAIL=Quorum <noreply@yourdomain.com>
```

### Frontend `.env` on Vercel

```env
VITE_API_URL=https://your-backend.railway.app/api
```

---

## 📄 License

This project was developed as an academic mini project for the **Introduction to Database Systems** course at **MIT / UET**.

---

<p align="center">
  Built with ❤️ using Django & React
</p>
