# ShieldStrike (`شیلداسترایک`)

**Open-source, non-profit, zero-PII Android focus shield & recovery companion — built in pure Java (Android API 28+), Capacitor 7, React 19, TypeScript, and a self-hosted Zero-PII Node.js 24 backend.**

- **Landing Page & Endpoint Discovery:** https://shieldstrike-app.github.io
- **Zero-PII API Origin (`is-a.dev`):** https://shieldstrike.is-a.dev
- **Android Application ID:** `io.github.shieldstrike.app`
- **Languages:** Bilingual — Persian (`fa`, RTL, primary) & English (`en`, LTR)
- **License:** MIT — 100% free & open source with zero paywalls, zero ads, and zero tracking.

---

## معرفی کوتاه (فارسی)

**شیلداسترایک** یک برنامه متن‌باز، رایگان و کاملاً محرمانه برای اندروید است که بدون نیاز به حساب کاربری و بدون ثبت تاریخچه یا اطلاعات هویتی، به شما کمک می‌کند در لحظه‌های وسوسه وقفه آگاهانه بسازید و تمرکز خود را حفظ کنید.

- **حریم خصوصی کامل (Zero-PII):** تمام بررسی دامنه‌ها، کلیدواژه‌ها و شبکه‌های اجتماعی ۱۰۰٪ روی خود گوشی انجام می‌شود. هیچ تاریخچه مرورگر، IP یا ایمیلی روی سرور ذخیره نمی‌شود.
- **سازگار با VPN همزمان:** موتور اصلی پایش مرورگرها و شبکه‌های اجتماعی با `AccessibilityService` و `DeviceAdminReceiver` کار می‌کند تا در کنار VPNهای دیگر بدون اختلال فعال بماند (و محافظت DNS محلی به‌صورت کاملاً اختیاری و خاموش در پیش‌فرض ارائه شده است).
- **قفل‌های بازدارنده تنظیمات:** پیمان متنی شخصی (بدون امکان کپی/چسباندن)، قفل زمانی مقاوم در برابر تغییر ساعت گوشی، تایید همراه پاسخ‌گویی (OTP تلگرام/ایمیل بدون ذخیره روی سرور) و قفل تأخیر ۲۴ ساعته.
- **ابزارهای همراهی و بازیابی:** شمارنده روز پاکی، پروتکل اضطراری ۳ دقیقه‌ای (تنفس مربعی ۴-۴-۴-۴ + دلیل شروع من)، ثبت ساعات پرخطر (HALT)، یادداشت روزانه محرمانه و حالت مخفی (تغییر نام و آیکون).

---

## Architecture Highlights

### 1. Native Android Protection Core (100% Pure Java, API 28+, Zero Kotlin)
- **`BlockerAccessibilityService`:** Battery-conscious event filtering (`TYPE_WINDOW_STATE_CHANGED` + throttled `TYPE_WINDOW_CONTENT_CHANGED`), browser URL bar & Incognito/Private tab blocking (Chrome, Brave, Edge, Firefox, Samsung Internet, Opera, Vivaldi, DuckDuckGo) + in-app WebView protection, and locked-only anti-tamper / anti-uninstall protection supporting active stealth aliases.
- **`SocialMediaGuard`:** Independent lock-guarded toggles for Instagram (Reels, Explore/Search, bilingual caption/bio/hashtag filtering, optional randomized Anti-Doomscroll mindful pause) and Telegram (channel/bot/search header & bio filtering), strictly preserving private DM/comment typing.
- **`OptionalLocalVpnService` + `DnsPacketHandler`:** Strictly **OFF by default** and labeled incompatible with simultaneous VPN apps. Pure-Java DNS-only local TUN (`10.66.66.1/32`) returning `NXDOMAIN` for blocked domains and enforcing Google, Bing, and YouTube SafeSearch / Restricted Mode VIPs locally on-device.
- **`BlockerStorage` + `BlocklistSyncWorker`:** Independent offline base seed list (`seed_domains.txt.gz`, never wiped by user custom rules), WorkManager 24h sync with `ETag`/`304` + SHA-256 verification + automatic HTTPS `endpoints.json` failover, and monotonic `(authoritativeUtcMs, elapsedRealtime())` anti-clock-rollback anchors.
- **`BlockerDeviceAdminReceiver`, `BlockOverlayActivity`, & Biometric Gate:** `FLAG_SECURE` confidential overlay, launcher icon/name stealth aliases (`QuickNotes`/`یادداشت‌یار`, `SimpleCalc`/`ماشین‌حساب ساده`), and AndroidX Biometric lock.

### 2. Zero-PII Backend (`backend/`)
- Node.js 24 LTS + TypeScript (`strict: true`) + `ultimate-express` + `next-connect` + **Objection.js** + Knex (migrations-only) + MySQL 8+ behind Nginx (`access_log off;`, stripped `X-Forwarded-For` & `X-Real-IP`).
- Serves compiled gzipped open-source NSFW blocklists (`/v1/blocklist/latest`), authoritative UTC server time (`/v1/time`), bilingual science-backed daily micro-lessons (`/v1/content/bundle`), ephemeral 10-minute RAM-only Accountability Partner OTP dispatch (`/v1/otp/*`), and opt-in coarse cohort telemetry (`/v1/telemetry/cohort`).
- See [docs/PRIVACY-ARCHITECTURE.md](docs/PRIVACY-ARCHITECTURE.md) and [docs/DEPLOY-HETZNER.md](docs/DEPLOY-HETZNER.md).

---

## Build From Source (Reproducible & F-Droid Friendly)

### Prerequisites
- Node.js **24 LTS** & npm
- **JDK 21** & Android SDK (API 35) for Android builds
- MySQL 8+ (only required for running the optional self-hosted backend)

### 1. Web UI & Tests
```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

### 2. Android APK (Unsigned / Self-Signed FOSS Build)
Firebase (`google-services.json`) is strictly optional; FOSS builds without it compile and run cleanly with full on-device protection and offline local daily notifications.

```bash
npm run cap:sync
cd android
./gradlew testDebugUnitTest assembleRelease
```

To build a **signed** release APK, provide signing credentials via environment variables (`SHIELDSTRIKE_KEYSTORE_PATH`, `SHIELDSTRIKE_KEYSTORE_PASSWORD`, `SHIELDSTRIKE_KEY_ALIAS`, `SHIELDSTRIKE_KEY_PASSWORD`) or a git-ignored `android/keystore.properties` file. Without credentials, Gradle produces a clean unsigned R8-hardened APK at `android/app/build/outputs/apk/release/app-release-unsigned.apk`.

### 3. Self-Hosted Zero-PII Backend
```bash
cd backend
cp .env.example .env
# Edit .env with your isolated MySQL credentials & optional TELEGRAM_BOT_TOKEN
npm ci
npm run typecheck
npm run build
npm run db:migrate
npm run compile:blocklist
npm start
```

---

## Distribution & Transparency

- **GitHub Releases:** Signed APKs are published alongside `SHA256SUMS.txt` generated directly from GitHub Actions ([.github/workflows/release.yml](.github/workflows/release.yml)).
- **F-Droid / Independent Builds:** All fonts (`Vazirmatn`, `Plus Jakarta Sans`, `JetBrains Mono`) are bundled SIL OFL assets; no proprietary blobs are required for core functionality.
- **Security & Privacy:** See [SECURITY.md](SECURITY.md) and [docs/PRIVACY-ARCHITECTURE.md](docs/PRIVACY-ARCHITECTURE.md).
- **Contributing:** See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Licensed under the [MIT License](LICENSE).
