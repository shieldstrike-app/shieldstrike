# Security Policy

## Supported Versions

Security fixes are maintained on the latest `main` branch and current `v1.x` releases.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities, anti-tamper bypasses, or privacy leaks.

Instead, report vulnerabilities privately via:
- **GitHub Private Vulnerability Reporting** (Security tab -> *Report a vulnerability* on `shieldstrike-app/shieldstrike`).

Include:
1. A concise description of the issue and affected component (Android Java service, Capacitor bridge, WebView UI, or Zero-PII backend).
2. Minimal reproduction steps (and Android version / OEM if device-specific).
3. Potential impact assessment.

We aim to acknowledge reports within **72 hours** and publish coordinated fixes with credit (if desired) upon resolution.

---

## Zero-PII Threat Model & Hard Invariants

ShieldStrike is designed under an **assumed-compromise backend model**: even if the API server or MySQL database were fully exposed, no individual user can be identified or tied to browsing behavior.

1. **Zero Edge IP Logging:** Production Nginx sets `access_log off;`, writes only `crit` errors, caps request bodies at `64k`, and strips `X-Forwarded-For` and `X-Real-IP` before proxying to `127.0.0.1`.
2. **Zero Browsing Data Transmission:** All URL, WebView, Incognito, social-media, and optional Local DNS VPN matching happens 100% locally on the user's Android device.
3. **Ephemeral Partner OTP:** Partner destinations (Telegram Chat ID or optional email) are kept on-device only, transmitted over TLS solely to dispatch a 6-digit code, and discarded immediately after dispatch. Only `sha256(otp)` + 10-minute TTL + attempt counter (`max 5`) reside briefly in backend RAM.
4. **Release Build Hardening:**
   - Production Capacitor builds forbid cleartext HTTP, mixed content, and dev server URLs.
   - Debug-only helpers (`DebugEscapeReceiver`, local cleartext `network_security_config.xml`) live strictly under `android/app/src/debug/` and are verified absent from release manifests by CI.
   - Release APKs are R8-minified and published with `SHA256SUMS.txt` so users can verify binary integrity before installing.
5. **Cryptographic Blocklist Integrity:** Synced blocklist updates verify the `X-Blocklist-Sha256` digest against downloaded gzipped payloads before atomically swapping the built-in base list; failover discovery manifests strictly require HTTPS and reject credentials, loopback hosts, or prototype-pollution keys.
