# ShieldStrike AI Agent Prompt Book (Phase 0 -> Phase 4)

Run these prompts **strictly in order** with your coding agent. All engineering skills live under `.agents/skills/`:
- `.agents/skills/website-infrastructure-engineering/` (WIE v1.1.1)
- `.agents/skills/digital-experience-engineering/` (DXE v1.0.1)
- `.agents/skills/backend-infrastructure-engineering/` (BIE v3.1.4)

## Execution Sequence

| File | Phase | Deliverable |
| :--- | :--- | :--- |
| `00-phase0-bootstrap-and-android-init.md` | Phase 0 | Install pinned deps, lockfile, ESLint flat config, Capacitor Android init (`io.github.shieldstrike.app`), verify Gradle build |
| `01-phase1-dxe-stage2-taste-calibration.md` | Phase 1A | DXE cross-domain research (`21st.dev`, Aceternity UI) + live `/_preview` 2-direction switcher -> lock `docs/DESIGN-DIRECTION.md` |
| `02-phase1-native-java-core.md` | Phase 1B | Complete **Java** Android core (`AccessibilityService`, `DeviceAdminReceiver`, `BlockOverlayActivity`, `BlockerStorage`, `BlockerCorePlugin`) |
| `03-phase1-production-ui-and-audit.md` | Phase 1C | Phase 1 production UI (Onboarding, Streak Dashboard, Random Friction & Time Locks, Settings) + WIE & DXE `--private` audit |
| `04-phase2-hetzner-zero-pii-backend.md` | Phase 2A | Self-hosted Hetzner Zero-PII Backend following **BIE v3.1.4** (`ultimate-express` + `next-connect` + `Objection.js` + Knex migrations + MySQL 8+ + Nginx) |
| `05-phase2-mobile-sync-stealth-and-behavioral.md` | Phase 2B | Android `WorkManager` sync with `shieldstrike.github.io/endpoints.json` fallback, Accountability & Cooldown Lock UI, Stealth Mode (`activity-alias` + Biometrics), Local Scheduled Daily Notifications, Panic Button & HALT Tracker |
| `06-phase3-social-guard-and-optional-vpn.md` | Phase 3 | Instagram/Telegram View Node filtering (Reels/Explore/hashtags/keywords/random interrupt) + Opt-in `OptionalLocalVpnService.java` |
| `07-phase4-oem-hardening-donate-and-release.md` | Phase 4 | MIUI/OneUI/ColorOS survival guide & tests, Transparent Optional Donation UI, Signed APK/AAB pipeline, Final QA & v1.0.0 FOSS Release |
