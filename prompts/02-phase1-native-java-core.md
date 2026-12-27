# Prompt 02 — Phase 1B: Android Native Protection Core in Java

Copy and send this prompt once `docs/DESIGN-DIRECTION.md` is locked (or in parallel with UI review):

---

```text
Read `docs/PROJECT-HANDBOOK.md` (§3 & §4) and `src/plugins/blocker-core.ts`.

Act as a senior Android systems engineer writing clean, thread-safe, battery-efficient **Java** (Android API 28+, strictly NO Kotlin) inside `android/app/src/main/java/io/github/shieldstrike/app/`.

Implement the Phase 1 Native Protection Core:
1. `core/BlockerStorage.java`:
   - Uses `SharedPreferences` + thread-safe in-memory `HashSet<String>` caches for O(1) domain lookup and fast lowercase keyword matching.
   - Persists: `protectionActive`, `lockMode` (`NONE`, `RANDOM_TEXT`, `TIME_LOCK`, `PARTNER_OTP`, `COOLDOWN`), `lockUntilEpochMs`, `blockIncognito`, `blockedAttemptsCount`, `lockBypassAttemptsCount`, `blockedDomains`, and `blockedKeywords`.
   - Ships with a safe, offline starter seed blocklist (loaded on first launch until Phase 2 backend sync updates it).
2. `receiver/BlockerDeviceAdminReceiver.java` + `res/xml/device_admin_policies.xml`:
   - Extends `DeviceAdminReceiver` to block unauthorized uninstallation while active.
   - Overrides `onDisableRequested` to return a firm bilingual warning and trigger an immediate redirect if lock is active.
3. `service/BlockerAccessibilityService.java` + `res/xml/accessibility_service_config.xml`:
   - Subscribes selectively to `TYPE_WINDOW_STATE_CHANGED` and throttled `TYPE_WINDOW_CONTENT_CHANGED` (`notificationTimeout="120"`, `flagReportViewIds`).
   - **Anti-Uninstall & Anti-Tamper Guard:** When `protectionActive` and a lock is active (`lockMode != NONE` or `now < lockUntilEpochMs`), detect foreground packages `com.android.settings`, `com.google.android.packageinstaller`, `com.android.packageinstaller`, and common OEM settings/security packages (MIUI/OneUI). If visible window text matches ShieldStrike (or its active stealth alias) alongside settings keywords ("Uninstall", "Force stop", "Device admin", "Accessibility", "حذف نصب", "توقف اجباری", "دسترس‌پذیری", "سرپرست دستگاه"), increment `lockBypassAttemptsCount`, call `performGlobalAction(GLOBAL_ACTION_HOME)`, and launch `BlockOverlayActivity` with reason `ANTI_TAMPER`.
   - **Browser & WebView Guard:** Support URL bar node IDs for Chrome, Brave, Edge, Firefox, Samsung Internet, Opera, plus generic WebView URL/title scanning (Telegram/Instagram in-app browsers). Normalize hostnames and check `blockedDomains` and `blockedKeywords`. When `blockIncognito` is enabled, detect Incognito/Private mode banners/descriptions and block them. On match, increment `blockedAttemptsCount`, execute `performGlobalAction(GLOBAL_ACTION_BACK)` + `GLOBAL_ACTION_HOME`, and launch `BlockOverlayActivity` with reason `CONTENT_BLOCKED`.
4. `ui/BlockOverlayActivity.java` + XML layout:
   - Fast, native full-screen confidential overlay (`FLAG_ACTIVITY_NEW_TASK | FLAG_ACTIVITY_CLEAR_TOP | FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS`).
   - Displays calm, non-explicit bilingual copy (no embarrassing words on screen) with two actions: "Return Home" and "Open ShieldStrike Panic Protocol".
5. `plugin/BlockerCorePlugin.java`:
   - `@CapacitorPlugin(name = "BlockerCore")` implementing every method defined in `src/plugins/blocker-core.ts` (`getServiceStatus`, `openAccessibilitySettings`, `requestDeviceAdmin`, `setProtectionActive`, `setBlockIncognito`, `updateBlocklist`, `setLockConfig`, `clearLock`, `setStealthAlias`).
   - Register `BlockerCorePlugin.class` inside `MainActivity.java`.
6. Update `AndroidManifest.xml` with `BIND_ACCESSIBILITY_SERVICE`, `BIND_DEVICE_ADMIN`, `RECEIVE_BOOT_COMPLETED`, and `BlockOverlayActivity`.

Run `cd android && ./gradlew assembleDebug` and verify zero Java compilation or manifest merge errors.
```
