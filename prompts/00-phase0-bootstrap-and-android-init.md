# Prompt 00 — Phase 0: Pre-Preparation, Baseline Setup & Android Init

Copy and send this prompt to your coding agent from the `shieldstrike/` root directory:

---

```text
Read `docs/PROJECT-HANDBOOK.md`, `docs/PRIVACY-ARCHITECTURE.md`, and `.agents/skills/website-infrastructure-engineering/SKILL.md` (specifically the `capacitor-mobile` profile and `.agents/skills/website-infrastructure-engineering/references/electron-and-capacitor.md`).

Note on skill locations (`.agents/skills/`):
- Mobile/Web Infrastructure: `.agents/skills/website-infrastructure-engineering/` (WIE v1.1.1)
- UI/UX & Motion Craft: `.agents/skills/digital-experience-engineering/` (DXE v1.0.1)
- Backend Development (Phase 2A): `.agents/skills/backend-infrastructure-engineering/` (BIE v3.1.4 — Ultimate Express + Next Connect + Objection.js + Knex migrations-only + MySQL 8+)

Execute Phase 0 ONLY (Pre-Preparation & Repository Bootstrap) for ShieldStrike (`io.github.shieldstrike.app`, API: `shieldstrike.is-a.dev`, static hub: `shieldstrike.github.io`). Do NOT start Phase 1 UI prototyping, native Java core, or Phase 2 backend yet.

Tasks:
1. Initialize Git (`git init`) if not already initialized, and inspect `.gitignore`, `.env.example`, `package.json`, `tsconfig.json`, and `capacitor.config.ts`.
2. Add a clean ESLint 9 flat config (`eslint.config.mjs`) for TypeScript + React Hooks, a Vitest config (`vitest.config.ts`), and a starter i18n parity test (`src/i18n/i18n.test.ts`) verifying 100% leaf-key parity between `src/i18n/messages/fa.json` and `src/i18n/messages/en.json`.
3. Add a deterministic Android hardware Back button handler utility (`src/lib/android-back.ts`) using `@capacitor/app` that closes open modals/sheets first, navigates route history second, and minimizes the app at root.
4. Run `npm install` to generate a clean `package-lock.json` (ensure zero floating ranges and verify `npm audit --omit=dev`).
5. Run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` and fix any issues.
6. Initialize the native Android project with `npx cap add android` and `npx cap sync android`. Verify the Android `applicationId` is `io.github.shieldstrike.app`, set `minSdkVersion = 28` in `android/variables.gradle` if lower, and confirm `./gradlew assembleDebug` compiles cleanly inside `android/`.
7. Run `python .agents/skills/website-infrastructure-engineering/scripts/check_infrastructure_compliance.py . --profile capacitor-mobile --manifest infrastructure-compliance.json`, fix any static configuration issues, and report the exact Phase 0 verification results before stopping.
```
