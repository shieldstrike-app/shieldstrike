# ShieldStrike Zero-PII Privacy Architecture

ShieldStrike is engineered so that **even if the Hetzner server or MySQL database were completely compromised, no individual user could be identified or linked to browsing activity**.

## 1. Hard Privacy Invariants

1. **Zero IP Logging at Edge (Nginx):** The Nginx server block for `shieldstrike.is-a.dev` MUST set `access_log off;`, limit `error_log` to `crit`, and avoid forwarding `X-Forwarded-For` / `X-Real-IP` to the Node.js process. In-memory rate limiting uses either Nginx `limit_req_zone` (pure RAM ring buffer, never written to disk) or hourly-rotated ephemeral hashes in RAM.
2. **Zero Accounts & Zero Identifiers:** No user registration, no email storage, no phone numbers, no IMEI, no Android ID, no Advertising ID.
3. **Ephemeral Accountability OTP:** When a user requests an unlock OTP for their Accountability Partner, the partner's Telegram Chat ID (or optional Email) is transmitted over TLS strictly to dispatch the message and is **discarded from memory immediately after dispatch** (only `sha256(otp)` + expiry + anonymous request ID are held in RAM/TTL map for 10 minutes).
4. **Browsing URLs Never Leave the Device:** Domain and keyword matching run 100% locally in Java (`BlockerAccessibilityService`). Neither blocked URLs nor visited domains are ever transmitted to the backend.
5. **Least-Privilege MySQL Separation:** The runtime MySQL account (`shieldstrike_app`) holds DML privileges (`SELECT, INSERT, UPDATE`) on the `shieldstrike` database only — no `DROP`/`ALTER` privileges and zero PII columns in any table.

## 2. Anonymous Cohort Telemetry Schema (Opt-In)

When enabled by the user, the client sends a minimal periodic heartbeat using a locally generated, user-rotatable UUID v4:

```json
{
  "anon_id": "550e8400-e29b-41d4-a716-446655440000",
  "locale": "fa",
  "streak_bucket": "8-14d",
  "urges_blocked_delta": 3,
  "lock_bypass_attempts_delta": 1,
  "active_lock_modes": ["RANDOM_TEXT", "TIME_LOCK"],
  "app_version": "1.0.0"
}
```

### Allowed `streak_bucket` Values (Coarse Bucketing)
- `0d` (Day 0 / reset)
- `1-3d`
- `4-7d`
- `8-14d`
- `15-30d`
- `31-60d`
- `61-90d`
- `90d+`

MySQL aggregates deltas into `daily_cohort_stats` keyed solely by `(stat_date_utc, streak_bucket, locale)`—never storing raw individual timelines or IP addresses.
