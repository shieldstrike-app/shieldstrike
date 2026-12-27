# Prompt 06 — Phase 3: Social Media Guard & Opt-In Local VPN

Copy and send this prompt after Phase 2 is verified on a physical Android device:

---

```text
Read `docs/PROJECT-HANDBOOK.md` (§3.1 & §3.3).

Implement Phase 3 in **Java** (`android/`) and expose controls cleanly in the Settings UI (`src/`):

1. **Social Media Guard (`service/SocialMediaGuard.java` invoked by `BlockerAccessibilityService`):**
   - Target packages: `com.instagram.android`, `org.telegram.messenger`, `org.telegram.messenger.web`, `org.thunderdog.challegram` (Telegram X).
   - **Instagram Controls (independently toggleable):**
     - Block Reels tab completely (detect selected Reels tab/player container -> navigate back or show `BlockOverlayActivity`).
     - Block Explore / Search feed.
     - Hashtag & Keyword Scanner: Traverse visible text nodes with a bounded node/depth cap (prevent UI lag/ANR) to detect sensitive hashtags/keywords in captions, search queries, and bios.
     - Optional **Randomized Scroll Interruption**: Configurable anti-doomscroll friction that randomly interrupts feed scrolling after N minutes with a calm awareness prompt.
   - **Telegram Controls:**
     - Keyword/channel-title scanning on visible chat headers and search bars; block matching channels/bots and in-app browser views.
   - Performance Guardrail: Throttle node traversal (minimum 250ms debounce per package), recycle every `AccessibilityNodeInfo` cleanly to prevent memory leaks, and benchmark CPU/battery impact.

2. **Opt-In Network-Level DNS Protection (`service/OptionalLocalVpnService.java`):**
   - Strictly **OFF by default**, labeled clearly in both `fa` and `en`: *"Network-Level DNS Blocker (Incompatible with simultaneous VPN apps — disable if you use a VPN)"*.
   - Lightweight local Android `VpnService` intercepting UDP port 53 DNS packets only (no traffic leaves the device to any external proxy server).
   - Drops/NXDOMAINs queries matching `BlockerStorage.blockedDomains` and rewrites Google/Bing/YouTube DNS queries to official SafeSearch/Restricted IPs when SafeSearch enforcement is toggled on.
   - Handles VPN revocation (`onRevoke`) gracefully and notifies the UI without crashing.

3. **UI & Verification:**
   - Add a dedicated "Social Media & Network Protection" settings section (guarded by the active Lock Engine).
   - Run `npm run typecheck`, `npm run lint`, `npm run cap:sync`, and `./gradlew assembleDebug`.
```
