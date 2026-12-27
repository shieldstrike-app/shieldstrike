# Project Handbook: ShieldStrike

> **Project Name:** ShieldStrike  
> **Static Site & Endpoint Discovery (GitHub Pages):** `https://shieldstrike.github.io`  
> **Hetzner API Origin (`is-a.dev`):** `https://shieldstrike.is-a.dev`  
> **Android Application ID:** `io.github.shieldstrike.app`  
> **Platform:** Android (API 28 / Android 9+) — *iOS intentionally excluded*  
> **Languages:** Bilingual — Persian (`fa`, RTL, primary) & English (`en`, LTR)  
> **License:** Open Source (FOSS) — 100% free & public-benefit with strictly optional, transparent donations  
> **Engineering Standards (`.agents/skills/`):**
> - Frontend/Mobile Infra: `website-infrastructure-engineering` (WIE v1.1.1 — `capacitor-mobile`)
> - UI/UX & Motion Craft: `digital-experience-engineering` (DXE v1.0.1 — Surface Profile 4 + `pack-ui-craft.md`)
> - Backend Engineering: `backend-infrastructure-engineering` (BIE v3.1.4 — Ultimate Express + Next Connect + Objection.js + Knex migrations-only + MySQL 8+)

---

## 1. Mission & Core Behavioral Principles

1. **Technical Friction Over Willpower:** During moments of high urge, prefrontal executive control temporarily drops. ShieldStrike breaks the impulse loop through non-bypassable technical friction (`AccessibilityService` + `DeviceAdminReceiver`) paired with deliberate unlock barriers.
2. **Strict Zero-PII Privacy:** The self-hosted Hetzner backend **never** stores user names, emails, phone numbers, IP addresses, hardware IDs (IMEI/Android ID), or browsing history.
3. **Anonymous Cohort Telemetry Only:** Users may contribute anonymous, non-identifying aggregate recovery metrics (streak bucket, blocked URL attempt count, lock-bypass attempt count, locale) keyed solely by a rotatable random UUID v4.
4. **Confidentiality by Default (Stealth):** Lock-screen notifications always display neutral copy. The app supports disguising its launcher icon/name (`activity-alias`) and biometric app unlock.
5. **Zero-Cost Domain Resilience:** The app uses `https://shieldstrike.is-a.dev` as its primary Hetzner API origin and `https://shieldstrike.github.io/endpoints.json` as an immutable GitHub-hosted fallback discovery pointer so installed apps seamlessly recover if the API domain or VPS IP ever changes.
6. **Public-Benefit Transparency:** Every core protection feature is permanently free. Voluntary donations are presented transparently alongside real hosting cost breakdowns, with zero paywalls or feature gates.

---

## 2. System Architecture & Technology Stack

ShieldStrike uses a clean split between a **static Capacitor WebView UI** and a **Java Native Protection Core**, supported by your existing **Hetzner VPS stack (Nginx + MySQL 8+ + Node.js)** and **GitHub Pages** static mirrors.

| Layer | Technology | Responsibilities & Guardrails |
| :--- | :--- | :--- |
| **Web UI (Frontend)** | Vite + React 19 + TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`) + Tailwind CSS v4 | Static bundled output (`webDir: "dist"`). **NO Next.js SSR.** Built with DXE `pack-ui-craft.md` tactile craft (`120–220ms`, no `ease-in`, no `scale(0)`), `env(safe-area-inset-*)`, `100dvh`, and deterministic Android hardware Back navigation. |
| **Internationalization** | Centralized `LOCALE_REGISTRY` (`src/i18n/locales.ts`) | Persian (`fa`, RTL, default) & English (`en`, LTR) with 100% leaf-key parity. First-class Persian typography (`letter-spacing: 0`, `line-height >= 1.3`, `<bdi>` token isolation). |
| **Native Bridge** | CapacitorJS 7 (`BlockerCorePlugin.java` <-> `src/plugins/blocker-core.ts`) | Bridges settings, blocklist updates, lock state, streak counters, and native permission wizards. Production forbids `cleartext: true`, `allowMixedContent: true`, and dev `server.url`. |
| **Native Android Core** | **Java** (Android SDK API 28+, no Kotlin) | Runs 24/7 independent of WebView lifecycle: `BlockerAccessibilityService`, `BlockerDeviceAdminReceiver`, `BlockOverlayActivity`, `BlockerStorage`, `BlocklistSyncWorker`, and optional `OptionalLocalVpnService` (Phase 3). |
| **Reverse Proxy (Hetzner)** | Existing **Nginx** + Certbot (Let's Encrypt) on `shieldstrike.is-a.dev` | Terminates TLS, enforces `access_log off;` (Zero-PII), strips `X-Forwarded-For` / `X-Real-IP`, sets security headers, and proxies to `http://127.0.0.1:4000`. |
| **Backend API (Hetzner)** | **`ultimate-express` + `next-connect` + `Objection.js` + Knex (migrations-only)** following **BIE v3.1.4** (Node.js 24 LTS + ESM + TypeScript `strict: true` + Zod + PM2) | Bound strictly to `127.0.0.1:4000`: <br> 1) Automated blocklist compilation & gzipped snapshot delivery (`ETag`/`304`) <br> 2) Accountability Partner OTP dispatch (Telegram Bot primary; optional SMTP Email) <br> 3) Authoritative UTC server time (anti-tamper for Strict Time Lock) <br> 4) Daily educational content bundle API <br> 5) Zero-PII anonymous cohort telemetry <br> 6) Optional FCM HTTP v1 Topic broadcasts. <br> *Note:* Single dispatch owner (`mainRouter.handler({ onError, onNoMatch })`), `await next()` once in async middleware, `404` vs `405 + Allow`, and zero runtime raw Knex queries. |
| **Database (Hetzner)** | Existing **MySQL 8+** (`supportBigNumbers: true, bigNumberStrings: true, dateStrings: true`, least-privilege DML runtime user) | Knex strictly for `backend/db/migrations/` and one-time `DefaultModel.knex(db())` binding. All runtime queries/writes/transactions run through **Objection.js** models (`DefaultModel.transaction()`). Zero PII columns. |
| **Static Hub (GitHub Pages)** | `shieldstrike.github.io` | Hosts project landing page, signed APK release links, transparent cost/donation info, and `endpoints.json` fallback discovery + static blocklist/content mirrors. |

---

## 3. Native Android Protection Core (Java)

Because many users run third-party VPNs simultaneously, the primary blocking and anti-uninstall engine does **not** rely on Android's `VpnService`.

### 3.1 `BlockerAccessibilityService.java` (Primary Engine)
* **Battery-Conscious Event Filtering:** Subscribes strictly to `TYPE_WINDOW_STATE_CHANGED` and throttled `TYPE_WINDOW_CONTENT_CHANGED`.
* **Anti-Uninstall & Anti-Tamper Guard:** When protection and an active lock are enabled, detects navigation into `com.android.settings` or OEM package installers when visible nodes reference ShieldStrike (or its disguised stealth alias), Accessibility, Device Admin, Force Stop, or Uninstall (English and Persian strings). Immediately invokes `performGlobalAction(GLOBAL_ACTION_HOME)` and launches `BlockOverlayActivity`.
* **Browser & WebView Guard:** Extracts URL bar text across major browsers (Chrome, Firefox, Edge, Brave, Samsung Internet, Opera) and scans in-app WebViews (Telegram, Instagram, X). Performs `< 10ms` domain (`HashSet`) and keyword checks, plus optional Incognito/Private tab blocking. Increments local anonymous counters (`urges_blocked_count`) on trigger.
* **Phase 3 — Social Media Guard:** Inspects View Nodes inside Instagram and Telegram to block Reels/Explore tabs, sensitive hashtags/keywords, or optional randomized feed interruption.

### 3.2 `BlockerDeviceAdminReceiver.java`
* Prevents direct uninstallation from the launcher or system package manager. Can only be deactivated inside ShieldStrike after clearing the active Lock Engine challenge.

### 3.3 `OptionalLocalVpnService.java` (Phase 3 — Opt-In)
* Disabled by default and labeled clearly as incompatible with simultaneous VPN apps. Provides local DNS sinkholing and SafeSearch enforcement for users not running another VPN.

---

## 4. Lock & Friction Engine

Modifying protection settings, removing blocked entries, disabling Device Admin, or uninstalling requires clearing one or a combination of:
1. **Random Friction Lock:** Typing a randomly generated 100–500 character alphanumeric string with copy/paste, text selection, and keyboard autocomplete strictly disabled.
2. **Accountability Partner (OTP):** Sends a 6-digit single-use verification code through the Hetzner backend to a trusted partner via **Telegram Bot** (zero-cost primary channel; works without custom domain email DNS) and optionally via **Email** when SMTP is configured.
3. **Strict Time Lock:** Locks settings until a target UTC timestamp validated against the Hetzner backend's authoritative time endpoint (prevents manual device clock rollback).
4. **Cool-down Delay:** Queues an unlock request that only activates after a 24-hour waiting period.

---

## 5. Notifications, Content & Zero-PII Cohort System

### 5.1 Hybrid Notification Architecture
1. **Local Scheduled Notifications (Primary — 100% Offline & Resilient):** Android `WorkManager` periodically fetches `content_vX.json` (bilingual daily science-backed micro-lessons indexed by streak day/cohort) from `shieldstrike.is-a.dev` (falling back to `shieldstrike.github.io` mirror if unreachable). The app schedules daily local notifications on-device according to the user's exact streak day (e.g., Day 12). Works offline and is immune to FCM/network disruptions.
2. **FCM Topic Broadcasts (Secondary — Optional):** For cohort-level announcements (e.g., users in Day 8–14), the client subscribes to anonymous FCM Topics (`cohort_d08_14_fa`) without registering user identity on the backend. The Hetzner backend dispatches topic-level notifications via FCM HTTP v1 API.

### 5.2 Confidentiality (Stealth Mode)
* All lock-screen notifications use neutral text (e.g., *"Your daily focus note is ready"* / *"یادداشت روزانه شما آماده است"*).
* Launcher icon/name disguise via Android `activity-alias` (e.g., *Notes*, *Calculator*, or *FocusPad*).
* Optional biometric lock before opening the app.

### 5.3 Behavioral Recovery Toolkit
* **Streak & Milestone Tracker:** Live day/hour counter (`tabular-nums`), personal best record, and neuroplasticity milestone markers (Days 7, 14, 30, 60, 90).
* **Panic Button:** Instant 3-minute intervention protocol: animated Box Breathing guide, Urge Surfing countdown timer, and the user's personal *"Why I Started"* manifesto.
* **HALT & Trigger Log:** 2-tap logging of urges or relapses (**H**ungry, **A**ngry, **L**onely, **T**ired, Bored, Stressed + time of day) to surface personal high-risk windows.

---

## 6. Phased Development Roadmap

| Phase | Scope | Exit Gate |
| :--- | :--- | :--- |
| **Phase 0: Pre-Preparation** | Workspace structure, lockfile, Vite+React+TS+Tailwind v4, hardened Capacitor config (`io.github.shieldstrike.app`), Android project init (`npx cap add android`), baseline build & Gradle verify; submit `is-a.dev` PR for `shieldstrike.is-a.dev`. | `npm run typecheck`, `npm run build`, `./gradlew assembleDebug` pass with 0 errors. |
| **Phase 1: MVP Core** | DXE Stage 2 live 2-direction `/_preview` + Human Taste Calibration (`docs/DESIGN-DIRECTION.md`); Java Native Core (Accessibility Anti-Uninstall + Browser/WebView Guard + DeviceAdmin + Overlay + Plugin); Phase 1 Production UI (Onboarding Wizard, Streak Dashboard, Random Friction & Time Locks, Bilingual Settings). | WIE compliance check + DXE `audit-landing-renders.mjs --private` + physical Android device anti-uninstall test. |
| **Phase 2: Backend, Accountability & Behavioral Suite** | Hetzner Zero-PII Backend following **BIE v3.1.4** (`ultimate-express` + `next-connect` + `Objection.js` + Knex migrations-only + MySQL 8+ + existing Nginx with `access_log off;` on `shieldstrike.is-a.dev`); automated blocklist compiler + Android `WorkManager` sync with `shieldstrike.github.io/endpoints.json` fallback; Accountability OTP (Telegram primary + optional Email); authoritative server time; Stealth Mode + Biometrics; Local Scheduled Daily Content + optional FCM Topics; Panic Button + HALT Tracker + Anonymous Cohort Telemetry. | BIE verification (`audit_repo.py`, `http-contract.mjs`, acceptance subset `A01–A07, A11–A12, A17–A18`) + live MySQL tests + real-device OTP/sync/failover/stealth checks. |
| **Phase 3: Social Guard & Optional VPN** | Instagram/Telegram View Node scanning (Reels, Explore, hashtags, keywords, optional random interrupt); opt-in `OptionalLocalVpnService.java` (DNS sinkhole + SafeSearch). | Verified low-battery/no-jank social filtering + opt-in VPN toggle tested with and without third-party VPNs. |
| **Phase 4: OEM Hardening & FOSS Release** | Battery/Autostart survival guides & testing across MIUI/HyperOS, OneUI, ColorOS; transparent optional Donation screen; signed release APK/AAB; `PRIVACY.md` & `CONTRIBUTING.md`; v1.0.0 release on GitHub Releases / Cafe Bazaar / Myket. | Signed APK tested on >=2 OEM Android devices; zero critical/high advisories; public GitHub release. |
