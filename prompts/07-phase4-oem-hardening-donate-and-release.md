# Prompt 07 — Phase 4: OEM Hardening, Transparent Donate & v1.0.0 FOSS Release

Copy and send this prompt to harden the app for real-world Android OEMs and prepare the v1.0.0 public release:

---

```text
Read `docs/PROJECT-HANDBOOK.md` (§6 Phase 4) and `.agents/skills/website-infrastructure-engineering/references/verification-contract.md`.

Execute Phase 4 (Production Hardening, Transparency & Release Readiness) for ShieldStrike (`shieldstrike.github.io` / `shieldstrike.is-a.dev`):

1. **OEM Background Survival & Battery Optimization Hardening:**
   - Add a native Java helper (`core/OemSurvivalHelper.java`) detecting device manufacturer (`xiaomi`, `redmi`, `poco`, `samsung`, `oppo`, `realme`, `vivo`, `huawei`) and providing deep intents to `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` and OEM Autostart / App Lock settings.
   - Add a bilingual "Keep Protection Alive" diagnostic checklist inside the app showing real-time status of Battery Optimization exemption, Accessibility heartbeat, and Boot receiver (`receiver/BootCompletedReceiver.java`).
   - Protect against accessibility service crashes with defensive exception handling and a persistent low-priority foreground notification option (with neutral stealth text) for aggressive OEM ROMs.

2. **Transparent Optional Donation Screen (100% Voluntary, Zero Paywalls):**
   - Build a calm, honest "Support Open-Source ShieldStrike" view showing:
     - Monthly infrastructure cost breakdown (existing Hetzner VPS; $0 domain cost via `is-a.dev` + GitHub Pages).
     - Optional donation methods (Rial gateway link + Crypto addresses with `<bdi>` + one-tap copy confirmation in place).
     - Clear statement that every single feature is and will always remain 100% free.

3. **Release Build & Open-Source Documentation:**
   - Configure Android `build.gradle` release signing via environment variables (NEVER commit keystores or passwords) with R8/ProGuard shrinking and exact keep-rules for Capacitor plugins, `BlockerAccessibilityService`, and `BlockerDeviceAdminReceiver`.
   - Write complete `PRIVACY.md` (matching `docs/PRIVACY-ARCHITECTURE.md`), `CONTRIBUTING.md`, and a GitHub Actions workflow (`.github/workflows/ci.yml`) running `npm ci`, `typecheck`, `lint`, `test`, `build`, `npm audit --omit=dev`, WIE compliance check, and `./gradlew assembleDebug`.

4. **Final Verification Package:**
   - Run full `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm audit --omit=dev --json`.
   - Run WIE `check_infrastructure_compliance.py` (`--profile capacitor-mobile`) and DXE `audit-landing-renders.mjs --private` and save artifacts under `evidence/`.
   - Generate a physical-device QA test checklist (`docs/RELEASE-QA-CHECKLIST.md`) covering MIUI/HyperOS, Samsung OneUI, reboot persistence, anti-uninstall under active lock, browser/WebView blocking, endpoint failover via `shieldstrike.github.io/endpoints.json`, offline local notifications, and stealth icon switching.
```
