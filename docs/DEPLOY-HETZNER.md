# ShieldStrike Hetzner Production Deployment Runbook

This runbook documents the verified, zero-blast-radius production topology for the **ShieldStrike Zero-PII Backend** (`https://shieldstrike.is-a.dev`) running alongside existing services on a shared Ubuntu 24+/26+ Hetzner VPS.

---

## 1. Architecture & Isolation Summary

| Layer | Production Configuration |
| :--- | :--- |
| **Directory** | `/opt/shieldstrike/backend` (app), `/opt/shieldstrike/secrets` (`chmod 700`), `/opt/shieldstrike/logs` (`chmod 750`) |
| **Node.js Runtime** | Isolated **Node.js 24 LTS** via `nvm` (`/root/.nvm/versions/node/v24.21.0/bin/node`) — never modifies global `/usr/bin/node` |
| **Database** | Dedicated MySQL 8+ database `shieldstrike` (`utf8mb4_unicode_ci`) & least-privilege user `shieldstrike_app` (`127.0.0.1` / `localhost`) with access strictly limited to `shieldstrike.*` |
| **Process Manager** | PM2 `fork` mode (`shieldstrike-api`), bound strictly to `127.0.0.1:4000`, `max_memory_restart: 300M` |
| **Weekly Compiler** | `/etc/cron.d/shieldstrike-blocklist` (Sundays `03:30 UTC`, executes `dist/scripts/compile-blocklist.js` directly with Node 24) |
| **Reverse Proxy** | `/etc/nginx/sites-available/shieldstrike.is-a.dev` -> symlinked in `/etc/nginx/sites-enabled/` (`access_log off;`, IP headers stripped, `client_max_body_size 64k`, unique `shieldstrike_api_limit` / `shieldstrike_otp_limit` zones) |
| **Fallback Discovery** | Static HTTPS manifest published at `https://shieldstrike-app.github.io/endpoints.json` |

---

## 2. Isolated MySQL 8+ Provisioning

Create the dedicated database and least-privilege account without touching existing databases:

```sql
CREATE DATABASE IF NOT EXISTS `shieldstrike`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

CREATE USER IF NOT EXISTS 'shieldstrike_app'@'127.0.0.1'
  IDENTIFIED BY '<STRONG_32+_CHAR_RANDOM_PASSWORD>';
CREATE USER IF NOT EXISTS 'shieldstrike_app'@'localhost'
  IDENTIFIED BY '<STRONG_32+_CHAR_RANDOM_PASSWORD>';

GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES
  ON `shieldstrike`.* TO 'shieldstrike_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES
  ON `shieldstrike`.* TO 'shieldstrike_app'@'localhost';

FLUSH PRIVILEGES;
```

Verify isolation: connecting as `shieldstrike_app` and running `SHOW DATABASES;` must return only `shieldstrike`, `information_schema`, and `performance_schema`.

---

## 3. Backend Deployment, Migrations & Initial Blocklist

1. Create isolated directories:
   ```bash
   mkdir -p /opt/shieldstrike/backend /opt/shieldstrike/secrets /opt/shieldstrike/logs
   chmod 700 /opt/shieldstrike/secrets
   chmod 750 /opt/shieldstrike/logs
   ```
2. Copy `backend/` source (excluding `node_modules`, `dist`, `.env`, and `data/compiled`) into `/opt/shieldstrike/backend`.
3. Place optional Firebase service account JSON at `/opt/shieldstrike/secrets/firebase-adminsdk.json` (`chmod 600`).
4. Create `/opt/shieldstrike/backend/.env` (`chmod 600`) based on `backend/.env.example`:
   - `NODE_ENV=production`, `HOST=127.0.0.1`, `PORT=4000`, `APP_ORIGIN=https://shieldstrike.is-a.dev`
   - `MYSQL_*` pointing to `127.0.0.1:3306`, database `shieldstrike`, user `shieldstrike_app`
   - Optional `TELEGRAM_BOT_TOKEN`, `FCM_PROJECT_ID`, and `FCM_SERVICE_ACCOUNT_JSON_PATH=/opt/shieldstrike/secrets/firebase-adminsdk.json`
   - Leave `SMTP_*` empty if email OTP is not configured (returns clean `503`).
5. Install, build, migrate, compile initial blocklist, and prune devDependencies using isolated Node 24:
   ```bash
   export PATH="/root/.nvm/versions/node/v24.21.0/bin:$PATH"
   cd /opt/shieldstrike/backend
   npm_config_cache=/tmp/ss-npm-cache npm ci --no-audit --no-fund
   npm run typecheck
   npm run build
   npm run db:migrate
   node dist/scripts/compile-blocklist.js
   npm prune --omit=dev
   rm -rf /tmp/ss-npm-cache
   ```

---

## 4. PM2 Process & Dedicated Weekly Cron

1. Configure `/opt/shieldstrike/backend/ecosystem.config.cjs` pointing `interpreter` explicitly to `/root/.nvm/versions/node/v24.21.0/bin/node`, `cwd` to `/opt/shieldstrike/backend`, `exec_mode: 'fork'`, `max_memory_restart: '300M'`, and log files under `/opt/shieldstrike/logs/`.
2. Start **only** `shieldstrike-api` (never run `pm2 restart all` / `pm2 reload all` on shared hosts):
   ```bash
   pm2 start ecosystem.config.cjs --only shieldstrike-api
   pm2 save
   ```
3. Install `/etc/cron.d/shieldstrike-blocklist` (`chmod 644`, `root:root`):
   ```cron
   SHELL=/bin/bash
   PATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin
   30 3 * * 0 root cd /opt/shieldstrike/backend && /root/.nvm/versions/node/v24.21.0/bin/node /opt/shieldstrike/backend/dist/scripts/compile-blocklist.js >> /opt/shieldstrike/logs/compiler.log 2>&1
   ```

---

## 5. Zero-PII Nginx Vhost & Let's Encrypt HTTPS

1. Create `/var/www/shieldstrike-acme` (`chmod 755`) and install `/etc/nginx/sites-available/shieldstrike.is-a.dev`:
   - Unique rate-limit zones (`shieldstrike_api_limit:10m rate=10r/s`, `shieldstrike_otp_limit:5m rate=3r/m`)
   - `access_log off;` and `error_log /var/log/nginx/shieldstrike-error.log crit;`
   - `client_max_body_size 64k;`
   - `proxy_set_header X-Forwarded-For "";` and `proxy_set_header X-Real-IP "";`
   - `location ^~ /.well-known/acme-challenge/ { root /var/www/shieldstrike-acme; default_type "text/plain"; allow all; }`
2. Enable and reload gracefully (never restart Nginx before `nginx -t` succeeds):
   ```bash
   ln -sfn /etc/nginx/sites-available/shieldstrike.is-a.dev /etc/nginx/sites-enabled/shieldstrike.is-a.dev
   sudo nginx -t && sudo systemctl reload nginx
   ```
3. Once `dig +short shieldstrike.is-a.dev` resolves to the Hetzner IPv4, issue HTTPS:
   ```bash
   sudo certbot --nginx -d shieldstrike.is-a.dev --redirect
   ```

---

## 6. Post-Deploy Verification & Endpoint Discovery Mirror

### Verify Live Endpoints
```bash
curl -s https://shieldstrike.is-a.dev/v1/health
curl -s https://shieldstrike.is-a.dev/v1/time
curl -sI https://shieldstrike.is-a.dev/v1/blocklist/latest
curl -s "https://shieldstrike.is-a.dev/v1/content/bundle?lang=fa" | head -c 200
curl -s https://shieldstrike.is-a.dev/v1/telemetry/public-stats
```

Confirm:
- `/v1/health` returns `{"status":"ok","db":"ok",...}`
- `/v1/blocklist/latest` returns `ETag`, `X-Blocklist-Sha256`, `X-Blocklist-Version`, and `304 Not Modified` on `If-None-Match`
- Zero `shieldstrike.is-a.dev` lines appear in `/var/log/nginx/access.log`
- All unrelated co-hosted PM2 processes and Nginx sites retain identical PIDs and HTTP status codes.

### Publish `endpoints.json` to GitHub Pages
Copy `public/endpoints.example.json` as `endpoints.json` in the root of `shieldstrike-app/shieldstrike-app.github.io` (`main` branch, HTTPS enforced) so installed Android apps automatically recover if the primary API domain or VPS IP ever changes.
