# ShieldStrike Zero-PII Backend (Hetzner — Nginx + `ultimate-express` + `next-connect` + `Objection.js` + MySQL 8+)

Lightweight, ultra-fast, privacy-preserving backend built strictly according to **`.agents/skills/backend-infrastructure-engineering` (BIE v3.1.4)** and deployed on your existing Hetzner VPS at `https://shieldstrike.is-a.dev` (with GitHub Pages fallback discovery at `https://shieldstrike-app.github.io/endpoints.json`).

## Runtime Stack (BIE v3.1.4 Compliant)
- **HTTP Engine:** `ultimate-express` (bound strictly to `127.0.0.1:4000`) + `next-connect` (`createRouter`, single root `.handler({ onError, onNoMatch })`)
- **Data Access:** **Objection.js** (`DefaultModel` + `DefaultModel.transaction()`) for ALL runtime reads, writes, and aggregations
- **Migrations Only:** **Knex** strictly for `backend/db/migrations/` and one-time `DefaultModel.knex(db())` pool binding
- **Database:** Existing Hetzner **MySQL 8+** (`supportBigNumbers: true, bigNumberStrings: true, dateStrings: true`, least-privilege `shieldstrike_app` runtime user)
- **Reverse Proxy:** Existing Hetzner **Nginx** (`backend/nginx/shieldstrike.is-a.dev.conf`) + Certbot Let's Encrypt TLS (`access_log off;` + stripped client IP headers)
- **Process Manager:** PM2 (`backend/ecosystem.config.cjs`, generated in Phase 2)

## Free Domain Registration (`is-a.dev`)
1. Fork `https://github.com/is-a-dev/register`.
2. Copy `backend/is-a-dev-register.json` to `domains/shieldstrike.json` in your fork, replacing `YOUR_GITHUB_USERNAME`, `YOUR_EMAIL`, and `YOUR_HETZNER_IPV4`.
3. Open a Pull Request. Once merged, copy `backend/nginx/shieldstrike.is-a.dev.conf` to `/etc/nginx/sites-available/`, symlink it into `sites-enabled/`, run `nginx -t && systemctl reload nginx`, and issue TLS via `certbot --nginx -d shieldstrike.is-a.dev`.

Built in Phase 2 using `prompts/04-phase2-hetzner-zero-pii-backend.md`.
