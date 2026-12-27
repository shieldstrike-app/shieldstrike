# Prompt 05 — Phase 2B: Sync, Endpoint Failover, Accountability, Stealth & Behavioral Suite

Copy and send this prompt after Phase 2A backend tests pass:

---

```text
Read `docs/PROJECT-HANDBOOK.md` (§4 & §5) and `docs/PRIVACY-ARCHITECTURE.md`.

Upgrade both the **Java Native Core** (`android/`) and **Capacitor Web UI** (`src/`) with Phase 2 capabilities:

### A. Native Android (Java) Upgrades
1. **Resilient Endpoint Discovery + Periodic Sync (`worker/BlocklistSyncWorker.java`):**
   - Uses Android `WorkManager` (every 24h when connected) to fetch `GET /v1/blocklist/latest` (honoring `ETag`) and `content_bundle_{lang}.json` from the active API base URL (`https://shieldstrike.is-a.dev`).
   - **Automatic GitHub Fallback:** If the primary API fails consecutively, fetch `https://shieldstrike.github.io/endpoints.json` (HTTPS only, schema-validated) to update the cached API base URL or fall back to static GitHub Pages blocklist/content mirrors. Verify SHA-256 before updating `BlockerStorage` atomically.
2. **Stealth Mode (`activity-alias` in `AndroidManifest.xml` + `BlockerCorePlugin.setStealthAlias`):**
   - Add two neutral launcher aliases: `Notes` ("یادداشت‌یار" / "QuickNotes") and `Calc` ("ماشین‌حساب ساده" / "SimpleCalc") with neutral monochrome vector icons.
   - Update `BlockerAccessibilityService` anti-tamper detection to dynamically protect whichever app label is currently active!
3. **Biometric App Lock:**
   - Add native `androidx.biometric:biometric` prompt exposed via `BlockerCorePlugin.authenticateBiometric()` to optionally gate opening ShieldStrike.
4. **Strict Time Lock Anti-Tamper:**
   - Validate `lockUntilEpochMs` against `GET /v1/time` (with monotonic `SystemClock.elapsedRealtime()` fallback when offline) so changing Android system date cannot unlock Strict Time Lock.

### B. Web UI & Behavioral Recovery Features
1. **Accountability Partner & Cool-down Lock Modes:**
   - UI to configure a partner's Telegram Chat ID (primary zero-cost channel, with clear step-by-step instructions to start the ShieldStrike Bot) and optional Email (stored locally only on-device, never persisted on backend).
   - Unlock screen calling `/v1/otp/send` and `/v1/otp/verify`, plus a 24-hour Cool-down Lock mode showing remaining countdown.
2. **Confidential Daily Notifications (Hybrid Local + Optional FCM Topics):**
   - Schedule daily notifications locally via `@capacitor/local-notifications` based on the user's exact streak day using the cached content bundle.
   - Lock-screen notification text MUST always remain neutral (*"یادداشت روزانه شما آماده است"* / *"Your daily note is ready"*); tapping opens the full science-backed lesson inside the app.
   - Optional setting to subscribe to anonymous cohort FCM topics (`cohort_d01_03_fa`, `cohort_d08_14_fa`, etc.) updated automatically when crossing a streak bucket.
3. **Full Panic Button & HALT Trigger Tracker:**
   - **Panic Protocol:** Interactive 4-4-4-4 Box Breathing visual ring (smooth compositor-only CSS/WAAPI), 3-minute Urge Surfing timer, and editable personal *"Why I Started"* note.
   - **HALT & Trigger Log:** 2-tap logger (Hungry, Angry, Lonely, Tired, Bored, Stressed + Time-of-Day heatmap chart showing personal high-risk hours, 100% local).
4. **Opt-In Anonymous Telemetry & Community Site Reporting:**
   - Explicit opt-in toggle showing the exact JSON payload sent to `/v1/telemetry/cohort` with a "Rotate Anonymous ID" button.
   - One-tap "Report Missed Website" modal submitting to `/v1/blocklist/report`.

Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run cap:sync`, and `./gradlew assembleDebug`.
```
