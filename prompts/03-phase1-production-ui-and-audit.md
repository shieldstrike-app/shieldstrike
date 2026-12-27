# Prompt 03 — Phase 1C: Phase 1 Production UI & Technical Verification

Copy and send this prompt after Prompt 01 (`docs/DESIGN-DIRECTION.md` locked) and Prompt 02 (Java core compiling):

---

```text
Read `docs/DESIGN-DIRECTION.md`, `docs/PROJECT-HANDBOOK.md`, `.agents/skills/digital-experience-engineering/packs/pack-ui-craft.md`, and `.agents/skills/digital-experience-engineering/references/wie-handoff.md`.

Remove the temporary `/_preview` harness and implement the complete Phase 1 production UI connected to `BlockerCore` (`src/plugins/blocker-core.ts`):
1. **Onboarding & Permission Wizard:**
   - Guided step-by-step setup for enabling Accessibility Service and Device Admin, clearly explaining why each permission is needed and emphasizing 100% on-device privacy.
   - Polls `BlockerCore.getServiceStatus()` automatically on `App.addListener('appStateChange', ...)` resume.
2. **Main Dashboard:**
   - Live clean-streak timer (days, hours, minutes with `tabular-nums`), personal best record, milestone progress bar (7d, 14d, 30d, 60d, 90d), and reset flow with confirmation.
   - Protection Status Shield card (Active vs Needs Permission) + Blocked Attempts summary.
   - One-tap Panic Button (basic Phase 1 Box Breathing countdown + personal "Why I Started" reminder).
3. **Lock & Friction Engine UI:**
   - **Random Friction Lock:** Configurable length (100–500 chars), generates cryptographically random alphanumeric string (`crypto.getRandomValues`), strictly blocks paste/drop/context-menu/autocomplete/spellcheck, shows live character-match progress, and unlocks settings only on exact match.
   - **Strict Time Lock:** Locks settings for 1, 3, 7, 14, or 30 days (Phase 1 uses local timestamp; Phase 2 upgrades to Hetzner authoritative UTC time).
4. **Settings & Local Blocklist Manager:**
   - Guarded behind the active Lock Engine before any weakening change (disabling protection, removing domains, disabling Incognito block, or deactivating Device Admin).
   - Add custom domains/keywords, toggle Incognito blocking, switch language (`FA` / `EN`), and clean 6-state UI handling (loading, populated, empty, stale, error, locked).
5. **Verification Floor:**
   - Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and `npm run cap:sync`.
   - Run `cd android && ./gradlew assembleDebug`.
   - Run WIE compliance check: `python .agents/skills/website-infrastructure-engineering/scripts/check_infrastructure_compliance.py . --profile capacitor-mobile --manifest infrastructure-compliance.json`.
   - Serve the built `dist/` on loopback (`npm run preview`) and run DXE auditor:
     `node .agents/skills/digital-experience-engineering/scripts/audit-landing-renders.mjs http://127.0.0.1:4173 ./audit-out --routes / --private`.
   - Report synthetic lab metrics, automated a11y status (`conformance.wcag: NOT_ESTABLISHED`), and physical-device verification gaps separately, then hand the app over for my human aesthetic review.
```
