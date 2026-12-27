# Contributing to ShieldStrike

Thank you for helping improve ShieldStrike, a free, open-source, privacy-first recovery and focus tool.

## Engineering Guardrails

Before submitting a Pull Request, please adhere to these project invariants:

1. **Pure Java Only in `android/`:** All native Android code targets API 28+ (`minSdk 28`, `targetSdk 35`) in **pure Java** — strictly no Kotlin files under `android/app/src`. Always recycle `AccessibilityNodeInfo` instances in `finally` blocks and cap tree traversals.
2. **Zero-PII Privacy First:** Never log client IPs, URLs, search queries, partner Telegram Chat IDs, or email addresses. Never introduce third-party analytics SDKs, ad networks, or user accounts.
3. **Bilingual Parity (`fa` & `en`):** Every UI string must be added to all four message catalogs with 100% leaf-key parity (`src/i18n/messages/{fa,en}.json` and `messages/{fa,en}.json`), using calm, discreet, non-guilt copy (see `docs/DESIGN-DIRECTION.md` for typography and Persian copy rules).
4. **TypeScript & Backend Architecture:**
   - Frontend/mobile web UI uses strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), SIL OFL bundled fonts only, and lock-guarded weakening toggles.
   - Backend (`backend/`) runs Node 24 LTS ESM with `ultimate-express`, `next-connect`, **Objection.js** for all runtime queries/writes/transactions, and Knex strictly for `db/migrations/` and one-time pool binding.
5. **Zero Secrets in Git:** Never commit `.env`, Firebase service-account JSONs, `google-services.json`, keystores (`*.jks`, `*.keystore`, `android/keystore.properties`), or temporary server deployment scripts.

## Local Development & Verification Checklist

Run the full suite locally before opening a PR:

```bash
# 1. Web / Mobile UI checks
npm ci
npm run typecheck
npm run lint
npm test
npm run build

# 2. Backend checks
cd backend
npm ci
npm run typecheck
npm run build
npm test
npm audit --omit=dev
cd ..

# 3. Android pure-Java tests & release manifest check
npm run cap:sync
cd android
./gradlew testDebugUnitTest assembleDebug :app:processReleaseMainManifest
```

## Pull Request Process

1. Fork the repository and create a focused branch from `main`.
2. Add or update unit tests (Vitest and/or JUnit) covering your changes.
3. Ensure all CI checks (`web`, `backend`, `android`) pass cleanly.
4. Keep PR descriptions clear and focused on user impact and verification evidence.
