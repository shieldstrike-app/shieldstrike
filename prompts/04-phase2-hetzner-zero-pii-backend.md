# Prompt 04 — Phase 2A: Self-Hosted Hetzner Zero-PII Backend (`backend-infrastructure-engineering` v3.1.4)

Copy and send this prompt to build the Hetzner backend under `backend/`:

---

```text
Read `docs/PROJECT-HANDBOOK.md` (§2 & §5), `docs/PRIVACY-ARCHITECTURE.md`, `backend/nginx/shieldstrike.is-a.dev.conf`, `backend/sql/001_init.sql`, and `.agents/skills/backend-infrastructure-engineering/SKILL.md` (BIE v3.1.4).

Follow `.agents/skills/backend-infrastructure-engineering/` strictly for all backend architecture, routing, database access, and verification. Load ONLY the task-relevant BIE reference guides:
- `references/01-http-routing.md`
- `references/02-api-contracts.md`
- `references/03-models.md`
- `references/04-query-engineering.md` & `references/04b-objection-mysql-idioms.md`
- `references/06-transactions.md`
- `references/08-verification.md`
- `references/09-recipes.md`
*(Skip `05-authority.md` CASL/Better Auth user-tenant RBAC and `15-nats-messaging.md` because ShieldStrike is strictly Zero-PII with zero user accounts and no NATS broker.)*

Build the self-hosted, open-source, **Zero-PII** backend inside `backend/` targeting our existing Hetzner VPS (`https://shieldstrike.is-a.dev`, behind Nginx + MySQL 8+):

### Architectural & BIE v3.1.4 Invariants
- **Pinned Stack (Native ESM):** Node.js 24 LTS + TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`) + **`ultimate-express`** (bound strictly to `127.0.0.1:4000`) + **`next-connect`** (`createRouter`) + **`objection`** + **`knex`** + **`mysql2`** + **`zod`**.
- **Knex is Migrations-Only:** Reserve Knex strictly for `backend/db/migrations/` (converting `backend/sql/001_init.sql` into proper Knex migrations) and one-time pool binding (`DefaultModel.knex(db())`). Configure MySQL pool with `{ supportBigNumbers: true, bigNumberStrings: true, dateStrings: true }`.
- **Objection.js for ALL Runtime DB Access:** Every read, upsert/write, aggregation, and multi-table transaction MUST go through Objection.js models (`DefaultModel`, `DefaultModel.transaction()`). Never run raw Knex runtime queries. Explicitly normalize MySQL `TINYINT(1)` booleans (`v === true || v === 1`).
- **Single Dispatch Owner & Clean Contracts:** Mount child `next-connect` routers onto one `mainRouter`; call `.handler({ onError, onNoMatch })` once at the root; every non-terminal async middleware must `return await next();` exactly once; distinguish `404` vs `405` (+ `Allow` header); keep transport logic out of services; use a typed `AppError`.
- **Zero-PII Invariants:** NEVER log IP addresses, `X-Forwarded-For`, user-agents, partner emails, or Telegram chat IDs. Cap JSON bodies (`<= 64 KiB`), reject `__proto__`/`constructor`/`prototype` keys, and emit `X-Robots-Tag: noindex, nofollow`, `X-Content-Type-Options: nosniff`, and `Cache-Control: private, no-store, max-age=0` on dynamic/OTP endpoints.

### Endpoints & Services to Implement
1. **Health & Authoritative Server Time (`GET /v1/health`, `GET /v1/time`):**
   - `/v1/time` returns `{ "utcEpochMs": ..., "iso": "..." }` to prevent device clock-rollback bypasses for Strict Time Lock.
2. **Automated Blocklist Compiler (`backend/scripts/compile-blocklist.ts` + `GET /v1/blocklist/latest`):**
   - Downloads and merges trusted open-source NSFW blocklists (HaGeZi NSFW, OISD NSFW) + approved Objection.js `BlocklistReport` rows (`status = 'approved'` & `is_published = 1`) + `backend/data/community-blocklist.txt`, deduplicates domains, outputs gzipped `backend/data/compiled/blocklist_latest.json.gz` with SHA-256 checksum & semantic version, records the release via Objection.js `BlocklistRelease` inside `DefaultModel.transaction()`, and serves it with `ETag` / `304 Not Modified`.
   - `POST /v1/blocklist/report`: Validates `{ domain, category }` with Zod and upserts into `BlocklistReport` via Objection.js with zero user metadata.
3. **Daily Educational Content Bundle (`GET /v1/content/bundle?lang=fa|en`):**
   - Serves science-backed bilingual micro-lessons (neuroplasticity, dopamine regulation, urge surfing, stress & HALT) mapped to days `1..90` and cohorts (`0d`, `1-3d`, `4-7d`, `8-14d`, `15-30d`, `31-60d`, `61-90d`, `90d+`) with neutral lock-screen titles.
   - Seed at least 30 high-quality bilingual (`fa` & `en`) daily entries in `backend/data/content/`.
4. **Accountability Partner OTP (`POST /v1/otp/send` & `POST /v1/otp/verify`):**
   - Accepts `{ channel: "telegram" | "email", destination: string, locale: "fa" | "en" }`.
   - **Telegram Bot API is the primary zero-cost channel**; Email via Nodemailer SMTP is optional (returns `503` cleanly when SMTP env vars are unset).
   - Generates a 6-digit OTP (`crypto.randomInt`), stores ONLY `sha256(otp)` + `requestId` + 10-minute TTL in bounded RAM (max 5 verification attempts), dispatches, and immediately discards `destination` from memory.
5. **Zero-PII Anonymous Cohort Telemetry (`POST /v1/telemetry/cohort` & `GET /v1/telemetry/public-stats`):**
   - Validates the strict schema in `docs/PRIVACY-ARCHITECTURE.md` (`.strict()`, rejecting any extra/PII fields) and updates `DailyCohortStat` via Objection.js transactionally.
6. **Optional FCM HTTP v1 Topic Broadcaster (`backend/src/services/fcm-topic.ts`):**
   - Admin CLI script (`npm run broadcast:cohort`) signing OAuth2 JWTs for FCM HTTP v1 API to broadcast neutral stealth notifications to an anonymous topic (e.g., `cohort_d08_14_fa`).
7. **Deployment & BIE v3.1.4 Verification:**
   - Add `backend/ecosystem.config.cjs` (PM2 fork mode, `127.0.0.1:4000`, `NODE_ENV=production`) and a weekly cron example for `compile-blocklist.ts`.
   - Run BIE static triage: `python .agents/skills/backend-infrastructure-engineering/scripts/audit_repo.py backend`.
   - Run real loopback HTTP contract & integration tests (`vitest` + `.agents/skills/backend-infrastructure-engineering/scripts/http-contract.mjs`) booting `ultimate-express` + `next-connect` on `127.0.0.1`, covering `404` vs `405 + Allow`, Zero-PII strict schema rejection, OTP expiry/attempt limit/contact non-persistence, ETag caching, and Objection.js MySQL models/migrations (mapping results against applicable BIE `evals/acceptance.json` cases `A01–A07`, `A11–A12`, `A17–A18` honestly reporting any case `BLOCKED` if MySQL is not running locally).
```
