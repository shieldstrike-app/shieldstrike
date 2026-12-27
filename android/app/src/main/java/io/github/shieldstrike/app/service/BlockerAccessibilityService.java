package io.github.shieldstrike.app.service;

import android.accessibilityservice.AccessibilityService;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Browser;
import android.util.Log;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import androidx.annotation.Nullable;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import io.github.shieldstrike.app.core.BlockerStorage;
import io.github.shieldstrike.app.ui.BlockOverlayActivity;

/**
 * Primary battery-conscious protection engine running independently of the Capacitor WebView.
 *
 * <p>Subscribes selectively to {@link AccessibilityEvent#TYPE_WINDOW_STATE_CHANGED} and throttled
 * {@link AccessibilityEvent#TYPE_WINDOW_CONTENT_CHANGED} events to enforce:
 * <ol>
 *   <li>Anti-Uninstall &amp; Anti-Tamper Guard (active ONLY when protection is enabled AND a lock is engaged).</li>
 *   <li>Browser URL bar, Incognito/Private tab, and in-app WebView Guard.</li>
 * </ol>
 */
public class BlockerAccessibilityService extends AccessibilityService {

    private static final String LOG_TAG = "ShieldStrikeGuard";
    private static final long CONTENT_SCAN_THROTTLE_MS = 180L;
    private static final long BLOCK_ACTION_DEBOUNCE_MS = 2500L;
    private static final long BROWSER_OVERLAY_DELAY_MS = 550L;
    private static final long SOCIAL_OVERLAY_DELAY_MS = 220L;
    private static final long MINDFUL_PAUSE_OVERLAY_DELAY_MS = 120L;
    private static final long ANTI_TAMPER_OVERLAY_DELAY_MS = 280L;
    private static final int MAX_TAMPER_NODES = 220;
    private static final int MAX_BROWSER_NODES = 160;
    private static final int MAX_WEBVIEW_HEADER_NODES = 24;

    private static final String CLASS_WEBVIEW = "android.webkit.WebView";
    private static final String SAFE_REDIRECT_URL = "https://www.google.com";

    private static volatile boolean serviceRunning = false;

    private static final Set<String> IGNORED_PACKAGES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "com.android.systemui",
            "com.android.launcher",
            "com.android.launcher3",
            "com.google.android.apps.nexuslauncher",
            "com.sec.android.app.launcher",
            "com.miui.home",
            "com.oppo.launcher",
            "com.huawei.android.launcher"
    )));

    private static final Set<String> TAMPER_MONITORED_PACKAGES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "com.android.settings",
            "com.google.android.packageinstaller",
            "com.android.packageinstaller",
            "com.android.permissioncontroller",
            "com.google.android.permissioncontroller",
            "com.miui.securitycenter",
            "com.miui.packageinstaller",
            "com.xiaomi.securitycenter",
            "com.samsung.android.lool",
            "com.samsung.android.settings",
            "com.samsung.android.packageinstaller",
            "com.coloros.safecenter",
            "com.oplus.safecenter",
            "com.huawei.systemmanager",
            "com.iqoo.secure",
            "com.android.vending"
    )));

    private static final Set<String> IN_APP_BROWSER_PACKAGES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "org.telegram.messenger",
            "org.telegram.messenger.web",
            "org.thunderdog.challegram",
            "org.telegram.plus",
            "com.instagram.android",
            "com.twitter.android",
            "com.reddit.frontpage",
            "com.discord",
            "com.whatsapp"
    )));

    private static final Map<String, List<String>> BROWSER_URL_BAR_IDS;
    private static final Map<String, List<String>> BROWSER_EDIT_URL_BAR_IDS;
    private static final Map<String, List<String>> BROWSER_TAB_SWITCHER_IDS;
    private static final Map<String, List<String>> BROWSER_INCOGNITO_VIEW_IDS;
    private static final List<String> NORMALIZED_TAMPER_KEYWORDS;
    private static final List<String> NORMALIZED_INCOGNITO_INDICATORS;

    static {
        Map<String, List<String>> urlBars = new HashMap<>();
        urlBars.put("com.android.chrome", Collections.singletonList("com.android.chrome:id/url_bar"));
        urlBars.put("com.chrome.beta", Collections.singletonList("com.chrome.beta:id/url_bar"));
        urlBars.put("com.chrome.dev", Collections.singletonList("com.chrome.dev:id/url_bar"));
        urlBars.put("com.chrome.canary", Collections.singletonList("com.chrome.canary:id/url_bar"));
        urlBars.put("com.brave.browser", Collections.singletonList("com.brave.browser:id/url_bar"));
        urlBars.put("com.brave.browser_beta", Collections.singletonList("com.brave.browser_beta:id/url_bar"));
        urlBars.put("com.microsoft.emmx", Collections.singletonList("com.microsoft.emmx:id/url_bar"));
        urlBars.put("org.mozilla.firefox", Arrays.asList(
                "org.mozilla.firefox:id/mozac_browser_toolbar_url_view",
                "org.mozilla.firefox:id/url_bar_title"
        ));
        urlBars.put("org.mozilla.firefox_beta", Arrays.asList(
                "org.mozilla.firefox_beta:id/mozac_browser_toolbar_url_view",
                "org.mozilla.firefox_beta:id/url_bar_title"
        ));
        urlBars.put("org.mozilla.fenix", Collections.singletonList(
                "org.mozilla.fenix:id/mozac_browser_toolbar_url_view"
        ));
        urlBars.put("org.mozilla.focus", Collections.singletonList("org.mozilla.focus:id/display_url"));
        urlBars.put("com.sec.android.app.sbrowser", Collections.singletonList(
                "com.sec.android.app.sbrowser:id/location_bar_edit_text"
        ));
        urlBars.put("com.sec.android.app.sbrowser.beta", Collections.singletonList(
                "com.sec.android.app.sbrowser.beta:id/location_bar_edit_text"
        ));
        urlBars.put("com.opera.browser", Collections.singletonList("com.opera.browser:id/url_field"));
        urlBars.put("com.opera.mini.native", Collections.singletonList("com.opera.mini.native:id/url_field"));
        urlBars.put("com.opera.gx", Collections.singletonList("com.opera.gx:id/url_field"));
        urlBars.put("com.opera.touch", Collections.singletonList("com.opera.touch:id/addressbarEdit"));
        urlBars.put("com.duckduckgo.mobile.android", Collections.singletonList(
                "com.duckduckgo.mobile.android:id/omnibarTextInput"
        ));
        urlBars.put("com.vivaldi.browser", Collections.singletonList("com.vivaldi.browser:id/url_bar"));
        urlBars.put("com.kiwibrowser.browser", Collections.singletonList("com.kiwibrowser.browser:id/url_bar"));
        urlBars.put("com.yandex.browser", Arrays.asList(
                "com.yandex.browser:id/bro_omnibar_address_title_text",
                "com.yandex.browser:id/bro_omnibar_address_edit_text"
        ));
        BROWSER_URL_BAR_IDS = Collections.unmodifiableMap(urlBars);

        Map<String, List<String>> editUrlBars = new HashMap<>();
        editUrlBars.put("org.mozilla.firefox", Collections.singletonList(
                "org.mozilla.firefox:id/mozac_browser_toolbar_edit_url_view"
        ));
        editUrlBars.put("org.mozilla.firefox_beta", Collections.singletonList(
                "org.mozilla.firefox_beta:id/mozac_browser_toolbar_edit_url_view"
        ));
        editUrlBars.put("org.mozilla.fenix", Collections.singletonList(
                "org.mozilla.fenix:id/mozac_browser_toolbar_edit_url_view"
        ));
        editUrlBars.put("org.mozilla.focus", Collections.singletonList("org.mozilla.focus:id/urlView"));
        editUrlBars.put("com.yandex.browser", Collections.singletonList(
                "com.yandex.browser:id/bro_omnibar_address_edit_text"
        ));
        BROWSER_EDIT_URL_BAR_IDS = Collections.unmodifiableMap(editUrlBars);

        Map<String, List<String>> tabSwitcherIds = new HashMap<>();
        for (String pkg : Arrays.asList(
                "com.android.chrome", "com.chrome.beta", "com.chrome.dev", "com.chrome.canary",
                "com.brave.browser", "com.brave.browser_beta", "com.microsoft.emmx",
                "com.vivaldi.browser", "com.kiwibrowser.browser"
        )) {
            tabSwitcherIds.put(pkg, Arrays.asList(
                    pkg + ":id/hub_toolbar",
                    pkg + ":id/hub_pane_host",
                    pkg + ":id/pane_switcher",
                    pkg + ":id/tab_list_recycler_view",
                    pkg + ":id/tab_switcher_toolbar",
                    pkg + ":id/tab_grid_dialog_recycler_view",
                    pkg + ":id/tab_switcher_view_holder"
            ));
        }
        for (String pkg : Arrays.asList(
                "org.mozilla.firefox", "org.mozilla.firefox_beta", "org.mozilla.fenix"
        )) {
            tabSwitcherIds.put(pkg, Arrays.asList(
                    pkg + ":id/tabsTray",
                    pkg + ":id/tab_wrapper"
            ));
        }
        tabSwitcherIds.put("com.sec.android.app.sbrowser", Arrays.asList(
                "com.sec.android.app.sbrowser:id/tab_manager_layout",
                "com.sec.android.app.sbrowser:id/multi_tab_recycler_view"
        ));
        tabSwitcherIds.put("com.sec.android.app.sbrowser.beta", Arrays.asList(
                "com.sec.android.app.sbrowser.beta:id/tab_manager_layout",
                "com.sec.android.app.sbrowser.beta:id/multi_tab_recycler_view"
        ));
        tabSwitcherIds.put("com.opera.browser", Arrays.asList(
                "com.opera.browser:id/tab_switcher_grid",
                "com.opera.browser:id/tabs_grid"
        ));
        tabSwitcherIds.put("com.opera.gx", Arrays.asList(
                "com.opera.gx:id/tab_switcher_grid",
                "com.opera.gx:id/tabs_grid"
        ));
        BROWSER_TAB_SWITCHER_IDS = Collections.unmodifiableMap(tabSwitcherIds);

        Map<String, List<String>> incognitoIds = new HashMap<>();
        for (String pkg : Arrays.asList(
                "com.android.chrome", "com.chrome.beta", "com.chrome.dev", "com.chrome.canary",
                "com.brave.browser", "com.brave.browser_beta", "com.microsoft.emmx",
                "com.vivaldi.browser", "com.kiwibrowser.browser"
        )) {
            incognitoIds.put(pkg, Arrays.asList(
                    pkg + ":id/incognito_badge",
                    pkg + ":id/incognito_ntp_icon",
                    pkg + ":id/new_incognito_tab_title"
            ));
        }
        incognitoIds.put("com.sec.android.app.sbrowser", Arrays.asList(
                "com.sec.android.app.sbrowser:id/secret_mode_icon",
                "com.sec.android.app.sbrowser:id/secret_mode_badge"
        ));
        incognitoIds.put("com.sec.android.app.sbrowser.beta", Arrays.asList(
                "com.sec.android.app.sbrowser.beta:id/secret_mode_icon",
                "com.sec.android.app.sbrowser.beta:id/secret_mode_badge"
        ));
        incognitoIds.put("com.opera.browser", Collections.singletonList("com.opera.browser:id/private_mode_indicator"));
        incognitoIds.put("com.opera.gx", Collections.singletonList("com.opera.gx:id/private_mode_indicator"));
        BROWSER_INCOGNITO_VIEW_IDS = Collections.unmodifiableMap(incognitoIds);

        List<String> rawTamperKeywords = Arrays.asList(
                "uninstall",
                "force stop",
                "device admin",
                "device administrators",
                "accessibility",
                "deactivate",
                "clear storage",
                "clear data",
                "حذف نصب",
                "لغو نصب",
                "توقف اجباری",
                "توقف کامل",
                "دسترس‌پذیری",
                "دسترس پذیری",
                "سرپرست دستگاه",
                "سرپرست‌های دستگاه",
                "مدیر دستگاه",
                "مدیران دستگاه",
                "غیرفعال‌سازی",
                "غیرفعال کردن",
                "پاک کردن داده‌ها"
        );
        List<String> normalizedTamper = new ArrayList<>(rawTamperKeywords.size());
        for (String kw : rawTamperKeywords) {
            String n = BlockerStorage.normalizeSearchText(kw, false);
            if (!n.isEmpty() && !normalizedTamper.contains(n)) {
                normalizedTamper.add(n);
            }
        }
        NORMALIZED_TAMPER_KEYWORDS = Collections.unmodifiableList(normalizedTamper);

        List<String> rawIncognito = Arrays.asList(
                "you've gone incognito",
                "you’ve gone incognito",
                "you're browsing inprivate",
                "you’re browsing inprivate",
                "شما در حالت ناشناس هستید",
                "حالت ناشناس فعال",
                "مرور خصوصی فعال"
        );
        List<String> normalizedIncognito = new ArrayList<>(rawIncognito.size());
        for (String term : rawIncognito) {
            String n = BlockerStorage.normalizeSearchText(term, false);
            if (!n.isEmpty() && !normalizedIncognito.contains(n)) {
                normalizedIncognito.add(n);
            }
        }
        NORMALIZED_INCOGNITO_INDICATORS = Collections.unmodifiableList(normalizedIncognito);
    }

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final SocialMediaGuard socialMediaGuard = new SocialMediaGuard();
    private BlockerStorage storage;
    private boolean isDebugBuild = false;
    private long lastContentScanElapsedMs = 0L;
    private long lastBlockTriggerElapsedMs = 0L;

    public static boolean isServiceRunning() {
        return serviceRunning;
    }

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        this.storage = BlockerStorage.getInstance(this);
        this.isDebugBuild = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        serviceRunning = true;
        logDebug("BlockerAccessibilityService connected (debug logging active)");
    }

    @Override
    public boolean onUnbind(Intent intent) {
        serviceRunning = false;
        mainHandler.removeCallbacksAndMessages(null);
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        serviceRunning = false;
        mainHandler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    @Override
    public void onInterrupt() {
        // No ongoing speech/feedback to cancel.
    }

    @Override
    public void onAccessibilityEvent(@Nullable AccessibilityEvent event) {
        if (event == null) {
            return;
        }
        int eventType = event.getEventType();
        if (eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
                && eventType != AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
            return;
        }

        CharSequence pkgSeq = event.getPackageName();
        if (pkgSeq == null || pkgSeq.length() == 0) {
            return;
        }
        String packageName = pkgSeq.toString();

        // Never inspect ShieldStrike itself or system launchers.
        if (getPackageName().equals(packageName) || IGNORED_PACKAGES.contains(packageName)) {
            if (eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
                socialMediaGuard.onForegroundPackageChanged(packageName, SystemClock.elapsedRealtime());
            }
            return;
        }

        BlockerStorage localStorage = ensureStorage();
        if (!localStorage.isProtectionActive()) {
            socialMediaGuard.resetDoomscrollSession();
            return;
        }

        long nowElapsed = SystemClock.elapsedRealtime();
        if (eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            socialMediaGuard.onForegroundPackageChanged(packageName, nowElapsed);
        }
        if (nowElapsed - lastBlockTriggerElapsedMs < BLOCK_ACTION_DEBOUNCE_MS) {
            return;
        }

        boolean isStateChange = (eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED);
        if (!isStateChange) {
            if (nowElapsed - lastContentScanElapsedMs < CONTENT_SCAN_THROTTLE_MS) {
                return;
            }
            lastContentScanElapsedMs = nowElapsed;
        }

        // 1. Anti-Uninstall & Anti-Tamper Guard (ONLY when protectionActive && lock engaged).
        if (TAMPER_MONITORED_PACKAGES.contains(packageName)) {
            if (localStorage.isAntiTamperActive()) {
                inspectTamperWindow(localStorage);
            }
            return;
        }

        // 2. Known Browser Guard (URL bar + Incognito/Private mode).
        if (BROWSER_URL_BAR_IDS.containsKey(packageName)) {
            inspectBrowserWindow(packageName, localStorage);
            return;
        }

        // 3. In-App Browsers (Telegram, Instagram, X, etc.), Generic WebViews, & Phase 3 Social Guard.
        //    Never let non-browser overlay/IME/PiP events (e.g. YouTube PiP, keyboards)
        //    scan a real browser's active window as a generic WebView.
        boolean isKnownInAppHost = IN_APP_BROWSER_PACKAGES.contains(packageName);
        boolean eventMentionsWebView = event.getClassName() != null
                && event.getClassName().toString().contains("WebView");
        if (isKnownInAppHost || eventMentionsWebView) {
            inspectInAppOrSocialWindow(packageName, isStateChange, nowElapsed, localStorage);
        }
    }

    private BlockerStorage ensureStorage() {
        if (storage == null) {
            storage = BlockerStorage.getInstance(this);
        }
        return storage;
    }

    // -------------------------------------------------------------------------
    // Anti-Uninstall & Anti-Tamper Guard
    // -------------------------------------------------------------------------

    private void inspectTamperWindow(BlockerStorage localStorage) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) {
            return;
        }
        ArrayDeque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
        queue.add(root);
        try {
            List<String> identityTokens = buildAppIdentityTokens(localStorage.getStealthAlias());
            boolean mentionsApp = false;
            boolean mentionsTamper = false;
            int visited = 0;

            while (!queue.isEmpty() && visited < MAX_TAMPER_NODES) {
                AccessibilityNodeInfo node = queue.poll();
                if (node == null) {
                    continue;
                }
                visited++;
                try {
                    String nodeText = extractNormalizedNodeText(node);
                    if (!nodeText.isEmpty()) {
                        if (!mentionsApp && containsAnyToken(nodeText, identityTokens)) {
                            mentionsApp = true;
                        }
                        if (!mentionsTamper && containsAnyToken(nodeText, NORMALIZED_TAMPER_KEYWORDS)) {
                            mentionsTamper = true;
                        }
                        if (mentionsApp && mentionsTamper) {
                            triggerAntiTamperBlock(localStorage);
                            return;
                        }
                    }

                    int childCount = node.getChildCount();
                    for (int i = 0; i < childCount && (visited + queue.size()) < MAX_TAMPER_NODES; i++) {
                        AccessibilityNodeInfo child = node.getChild(i);
                        if (child != null) {
                            queue.add(child);
                        }
                    }
                } finally {
                    if (node != root) {
                        safeRecycle(node);
                    }
                }
            }
        } finally {
            while (!queue.isEmpty()) {
                AccessibilityNodeInfo remaining = queue.poll();
                if (remaining != null && remaining != root) {
                    safeRecycle(remaining);
                }
            }
            safeRecycle(root);
        }
    }

    private List<String> buildAppIdentityTokens(String stealthAlias) {
        return buildAppIdentityTokens(stealthAlias, getPackageName());
    }

    public static List<String> buildAppIdentityTokens(String stealthAlias, String packageName) {
        List<String> tokens = new ArrayList<>(8);
        tokens.add("shieldstrike");
        tokens.add(BlockerStorage.normalizeSearchText("شیلداسترایک", false));
        if (packageName != null && !packageName.isEmpty()) {
            tokens.add(packageName.toLowerCase(Locale.ROOT));
        }
        if (BlockerStorage.ALIAS_NOTES.equals(stealthAlias)) {
            tokens.add("quicknotes");
            tokens.add(BlockerStorage.normalizeSearchText("یادداشت‌یار", false));
            tokens.add(BlockerStorage.normalizeSearchText("یادداشتیار", false));
        } else if (BlockerStorage.ALIAS_CALC.equals(stealthAlias)) {
            tokens.add("simplecalc");
            tokens.add(BlockerStorage.normalizeSearchText("ماشین‌حساب ساده", false));
            tokens.add(BlockerStorage.normalizeSearchText("ماشین حساب", false));
        }
        return tokens;
    }

    private void triggerAntiTamperBlock(BlockerStorage localStorage) {
        logDebug("Blocking reason=ANTI_TAMPER");
        lastBlockTriggerElapsedMs = SystemClock.elapsedRealtime();
        localStorage.incrementLockBypassAttempts();
        performGlobalAction(GLOBAL_ACTION_HOME);
        scheduleBlockOverlay(BlockOverlayActivity.REASON_ANTI_TAMPER, ANTI_TAMPER_OVERLAY_DELAY_MS);
    }

    // -------------------------------------------------------------------------
    // Browser & Incognito Guard
    // -------------------------------------------------------------------------

    private void inspectBrowserWindow(String packageName, BlockerStorage localStorage) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) {
            return;
        }
        try {
            // 0. Never block while the user is in the browser's Tab Switcher / Tab Manager so
            //    they can freely close old blocked/incognito tabs or switch to legitimate tabs.
            if (isInBrowserTabSwitcher(root, packageName)) {
                return;
            }

            // 1. Fast view-ID check for Incognito / Private mode badges (always active on open tabs).
            if (localStorage.isBlockIncognito() && hasVisibleIncognitoViewId(root, packageName)) {
                logDebug("Blocking " + packageName + " reason=INCOGNITO_VIEW_ID");
                triggerBrowserContentBlock(packageName, localStorage);
                return;
            }

            // 2. Skip URL/domain/keyword & omnibox-dropdown scanning while the user is actively typing
            //    in the address bar so Chrome/browser inline autocomplete never false-triggers mid-typing.
            boolean editingUrlBar = isEditingBrowserUrlBar(root, packageName);
            boolean visibleUrlBarFound = false;

            if (!editingUrlBar) {
                List<String> urlBarIds = BROWSER_URL_BAR_IDS.get(packageName);
                if (urlBarIds != null) {
                    for (String viewId : urlBarIds) {
                        List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(viewId);
                        if (nodes == null || nodes.isEmpty()) {
                            continue;
                        }
                        try {
                            for (AccessibilityNodeInfo urlNode : nodes) {
                                if (urlNode == null || !urlNode.isVisibleToUser()) {
                                    continue;
                                }
                                visibleUrlBarFound = true;
                                if (isUrlBarBeingEdited(urlNode)) {
                                    editingUrlBar = true;
                                    break;
                                }
                                if (matchesNodeAgainstBlocklist(urlNode, localStorage)) {
                                    CharSequence rawUrl = urlNode.getText();
                                    String rawStr = rawUrl != null ? rawUrl.toString() : "";
                                    logDebug("Blocking " + packageName
                                            + " reason=URL_BAR_MATCH viewId=" + viewId
                                            + " domainHit=" + localStorage.isDomainBlocked(rawStr)
                                            + " kwHit=" + localStorage.isKeywordBlocked(rawStr));
                                    triggerBrowserContentBlock(packageName, localStorage);
                                    return;
                                }
                            }
                        } finally {
                            safeRecycleList(nodes);
                        }
                        if (editingUrlBar) {
                            break;
                        }
                    }
                }
            }

            // 3. Only check active Incognito NTP/banner text when an actual tab chrome is active
            //    (never scan arbitrary Tab Switcher, History, or Settings text nodes as URLs).
            if (localStorage.isBlockIncognito() && (visibleUrlBarFound || editingUrlBar)) {
                if (scanBrowserChromeAndTitle(root, localStorage, true, false)) {
                    logDebug("Blocking " + packageName + " reason=INCOGNITO_BANNER_TEXT");
                    triggerBrowserContentBlock(packageName, localStorage);
                }
            }
        } finally {
            safeRecycle(root);
        }
    }

    private boolean isInBrowserTabSwitcher(AccessibilityNodeInfo root, String packageName) {
        List<String> switcherIds = BROWSER_TAB_SWITCHER_IDS.get(packageName);
        if (switcherIds == null) {
            return false;
        }
        for (String viewId : switcherIds) {
            List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(viewId);
            if (nodes == null || nodes.isEmpty()) {
                continue;
            }
            try {
                for (AccessibilityNodeInfo node : nodes) {
                    if (node != null && node.isVisibleToUser()) {
                        return true;
                    }
                }
            } finally {
                safeRecycleList(nodes);
            }
        }
        return false;
    }

    private boolean isEditingBrowserUrlBar(AccessibilityNodeInfo root, String packageName) {
        // Check active input focus first (catches focused browser EditText address bars even if view ID varies).
        AccessibilityNodeInfo focusedInput = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (focusedInput != null) {
            try {
                if (isBrowserAddressBarEditText(focusedInput, packageName)) {
                    return true;
                }
            } finally {
                if (focusedInput != root) {
                    safeRecycle(focusedInput);
                }
            }
        }

        // Check edit-only URL bar IDs (e.g. Firefox's mozac_browser_toolbar_edit_url_view).
        List<String> editIds = BROWSER_EDIT_URL_BAR_IDS.get(packageName);
        if (editIds != null && hasFocusedOrSelectingNode(root, editIds)) {
            return true;
        }

        // Check standard URL bar IDs for focus or active inline autocomplete selection.
        List<String> urlIds = BROWSER_URL_BAR_IDS.get(packageName);
        return urlIds != null && hasFocusedOrSelectingNode(root, urlIds);
    }

    private boolean hasFocusedOrSelectingNode(AccessibilityNodeInfo root, List<String> viewIds) {
        for (String viewId : viewIds) {
            List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(viewId);
            if (nodes == null || nodes.isEmpty()) {
                continue;
            }
            try {
                for (AccessibilityNodeInfo node : nodes) {
                    if (node != null && isUrlBarBeingEdited(node)) {
                        return true;
                    }
                }
            } finally {
                safeRecycleList(nodes);
            }
        }
        return false;
    }

    private static boolean isUrlBarBeingEdited(AccessibilityNodeInfo node) {
        if (node.isFocused()) {
            return true;
        }
        int selStart = node.getTextSelectionStart();
        int selEnd = node.getTextSelectionEnd();
        return selStart >= 0 && selEnd > selStart;
    }

    private static boolean isBrowserAddressBarEditText(AccessibilityNodeInfo node, String packageName) {
        CharSequence classSeq = node.getClassName();
        if (classSeq == null || !classSeq.toString().endsWith("EditText")) {
            return false;
        }
        String viewId = node.getViewIdResourceName();
        if (isExplicitInAppUrlBarId(viewId)) {
            return true;
        }
        if (viewId == null || viewId.isEmpty()) {
            return false;
        }
        List<String> urlIds = BROWSER_URL_BAR_IDS.get(packageName);
        if (urlIds != null && urlIds.contains(viewId)) {
            return true;
        }
        List<String> editIds = BROWSER_EDIT_URL_BAR_IDS.get(packageName);
        return editIds != null && editIds.contains(viewId);
    }

    private boolean hasVisibleIncognitoViewId(AccessibilityNodeInfo root, String packageName) {
        List<String> incognitoIds = BROWSER_INCOGNITO_VIEW_IDS.get(packageName);
        if (incognitoIds == null) {
            return false;
        }
        Rect bounds = new Rect();
        for (String viewId : incognitoIds) {
            List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(viewId);
            if (nodes == null || nodes.isEmpty()) {
                continue;
            }
            try {
                for (AccessibilityNodeInfo node : nodes) {
                    if (node == null || !node.isVisibleToUser()) {
                        continue;
                    }
                    node.getBoundsInScreen(bounds);
                    if (!bounds.isEmpty() && bounds.width() > 2 && bounds.height() > 2) {
                        logDebug("Detected incognito viewId=" + viewId + " bounds=" + bounds.toShortString());
                        return true;
                    }
                }
            } finally {
                safeRecycleList(nodes);
            }
        }
        return false;
    }

    private boolean scanBrowserChromeAndTitle(
            AccessibilityNodeInfo root,
            BlockerStorage localStorage,
            boolean checkIncognitoText,
            boolean checkFallbackUrls
    ) {
        ArrayDeque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
        queue.add(root);
        int visited = 0;

        try {
            while (!queue.isEmpty() && visited < MAX_BROWSER_NODES) {
                AccessibilityNodeInfo node = queue.poll();
                if (node == null) {
                    continue;
                }
                visited++;
                try {
                    CharSequence className = node.getClassName();
                    boolean isWebView = className != null && CLASS_WEBVIEW.equals(className.toString());

                    if (isWebView) {
                        // Inspect WebView root title/URL but never treat webpage body text as browser chrome.
                        if (checkFallbackUrls && matchesNodeAgainstBlocklist(node, localStorage)) {
                            return true;
                        }
                        continue;
                    }

                    if (checkIncognitoText && node.isVisibleToUser()) {
                        String normalized = extractNormalizedNodeText(node);
                        if (!normalized.isEmpty()
                                && containsAnyToken(normalized, NORMALIZED_INCOGNITO_INDICATORS)) {
                            return true;
                        }
                    }

                    if (checkFallbackUrls && matchesNodeAgainstBlocklist(node, localStorage)) {
                        return true;
                    }

                    int childCount = node.getChildCount();
                    for (int i = 0; i < childCount && (visited + queue.size()) < MAX_BROWSER_NODES; i++) {
                        AccessibilityNodeInfo child = node.getChild(i);
                        if (child != null) {
                            queue.add(child);
                        }
                    }
                } finally {
                    if (node != root) {
                        safeRecycle(node);
                    }
                }
            }
        } finally {
            while (!queue.isEmpty()) {
                AccessibilityNodeInfo remaining = queue.poll();
                if (remaining != null && remaining != root) {
                    safeRecycle(remaining);
                }
            }
        }
        return false;
    }

    // -------------------------------------------------------------------------
    // Generic In-App Browser, WebView & Phase 3 Social Media Guard
    // -------------------------------------------------------------------------

    private void inspectInAppOrSocialWindow(
            String eventPackageName,
            boolean isStateChange,
            long nowElapsed,
            BlockerStorage localStorage
    ) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) {
            return;
        }

        // Verify the ACTUAL active window package before scanning so overlay/IME/PiP events
        // never run the generic WebView or Social scanner against a full browser, Settings, or ShieldStrike.
        CharSequence rootPkgSeq = root.getPackageName();
        String rootPkg = rootPkgSeq != null ? rootPkgSeq.toString() : null;
        if (rootPkg == null
                || getPackageName().equals(rootPkg)
                || IGNORED_PACKAGES.contains(rootPkg)
                || TAMPER_MONITORED_PACKAGES.contains(rootPkg)) {
            safeRecycle(root);
            return;
        }
        if (BROWSER_URL_BAR_IDS.containsKey(rootPkg)) {
            safeRecycle(root);
            inspectBrowserWindow(rootPkg, localStorage);
            return;
        }

        try {
            // 1. Check in-app WebViews first (keeps Telegram/Instagram/X WebView URL/domain blocking intact).
            boolean webViewHandled = inspectWebViewFromRoot(root, eventPackageName, rootPkg, localStorage);
            if (webViewHandled) {
                return;
            }

            // 2. Phase 3 Social Media Guard (Instagram Reels/Explore/keywords/anti-doomscroll + Telegram channels/search).
            if (SocialMediaGuard.isTargetSocialPackage(rootPkg)) {
                SocialMediaGuard.GuardResult result = socialMediaGuard.inspectWindow(
                        root, rootPkg, isStateChange, nowElapsed, localStorage
                );
                if (result.action == SocialMediaGuard.ActionType.BLOCK_CONTENT) {
                    logDebug("Blocking social pkg=" + rootPkg + " reason=" + result.reason);
                    triggerSocialContentBlock(localStorage);
                } else if (result.action == SocialMediaGuard.ActionType.MINDFUL_PAUSE) {
                    logDebug("Mindful pause pkg=" + rootPkg + " reason=" + result.reason);
                    triggerMindfulPauseOverlay();
                }
            }
        } finally {
            safeRecycle(root);
        }
    }

    /**
     * Scans {@code root} for an active in-app WebView. Caller owns and recycles {@code root}.
     * Returns {@code true} if a WebView was active (blocked or cleanly inspected as a WebView).
     */
    private boolean inspectWebViewFromRoot(
            AccessibilityNodeInfo root,
            String eventPackageName,
            String rootPkg,
            BlockerStorage localStorage
    ) {
        // Skip WebView URL scanning while user is actively typing in an input field.
        AccessibilityNodeInfo focusedInput = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (focusedInput != null) {
            boolean editingText = false;
            try {
                CharSequence cls = focusedInput.getClassName();
                editingText = cls != null && cls.toString().endsWith("EditText");
            } finally {
                if (focusedInput != root) {
                    safeRecycle(focusedInput);
                }
            }
            if (editingText) {
                return false;
            }
        }

        boolean foundWebView = false;
        boolean matchedBlocklist = false;
        String matchSource = "UNKNOWN";
        List<String> toolbarCandidates = new ArrayList<>();

        Rect rootBounds = new Rect();
        root.getBoundsInScreen(rootBounds);
        int topToolbarCutoffY = rootBounds.top + Math.max(240, (int) (rootBounds.height() * 0.20f));
        Rect nodeBounds = new Rect();

        ArrayDeque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
        queue.add(root);
        int visited = 0;

        try {
            while (!queue.isEmpty() && visited < MAX_BROWSER_NODES) {
                AccessibilityNodeInfo node = queue.poll();
                if (node == null) {
                    continue;
                }
                visited++;
                try {
                    CharSequence classSeq = node.getClassName();
                    String className = classSeq != null ? classSeq.toString() : "";
                    String viewId = node.getViewIdResourceName();

                    if (CLASS_WEBVIEW.equals(className)) {
                        foundWebView = true;
                        if (matchesNodeAgainstBlocklist(node, localStorage)
                                || inspectWebViewHeaders(node, localStorage)) {
                            matchedBlocklist = true;
                            matchSource = "WEBVIEW_ROOT_OR_HEADER";
                            break;
                        }
                        continue;
                    }

                    // Capture ONLY explicit in-app URL bars or top-bar title/URL TextViews (never body text).
                    if (isExplicitInAppUrlBarId(viewId)) {
                        foundWebView = true;
                        collectRawTexts(node, toolbarCandidates);
                    } else if (isLikelyUrlOrToolbarNode(className, viewId) && node.isVisibleToUser()) {
                        node.getBoundsInScreen(nodeBounds);
                        if (!nodeBounds.isEmpty() && nodeBounds.bottom <= topToolbarCutoffY) {
                            collectRawTexts(node, toolbarCandidates);
                        }
                    }

                    int childCount = node.getChildCount();
                    for (int i = 0; i < childCount && (visited + queue.size()) < MAX_BROWSER_NODES; i++) {
                        AccessibilityNodeInfo child = node.getChild(i);
                        if (child != null) {
                            queue.add(child);
                        }
                    }
                } finally {
                    if (node != root) {
                        safeRecycle(node);
                    }
                }
            }
        } finally {
            while (!queue.isEmpty()) {
                AccessibilityNodeInfo remaining = queue.poll();
                if (remaining != null && remaining != root) {
                    safeRecycle(remaining);
                }
            }
        }

        if (!foundWebView) {
            return false;
        }

        if (!matchedBlocklist) {
            for (String candidate : toolbarCandidates) {
                if (localStorage.matchesBlocklist(candidate)) {
                    matchedBlocklist = true;
                    matchSource = "IN_APP_TOOLBAR";
                    break;
                }
            }
        }

        if (matchedBlocklist) {
            logDebug("Blocking WebView eventPkg=" + eventPackageName + " rootPkg=" + rootPkg + " reason=" + matchSource);
            triggerWebViewContentBlock(localStorage);
        }
        return true;
    }

    private boolean inspectWebViewHeaders(AccessibilityNodeInfo webViewRoot, BlockerStorage localStorage) {
        ArrayDeque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
        int rootChildren = webViewRoot.getChildCount();
        for (int i = 0; i < rootChildren && queue.size() < MAX_WEBVIEW_HEADER_NODES; i++) {
            AccessibilityNodeInfo child = webViewRoot.getChild(i);
            if (child != null) {
                queue.add(child);
            }
        }

        int visited = 0;
        try {
            while (!queue.isEmpty() && visited < MAX_WEBVIEW_HEADER_NODES) {
                AccessibilityNodeInfo node = queue.poll();
                if (node == null) {
                    continue;
                }
                visited++;
                try {
                    if (matchesNodeAgainstBlocklist(node, localStorage)) {
                        return true;
                    }
                    int count = node.getChildCount();
                    for (int i = 0; i < count && (visited + queue.size()) < MAX_WEBVIEW_HEADER_NODES; i++) {
                        AccessibilityNodeInfo child = node.getChild(i);
                        if (child != null) {
                            queue.add(child);
                        }
                    }
                } finally {
                    safeRecycle(node);
                }
            }
        } finally {
            while (!queue.isEmpty()) {
                safeRecycle(queue.poll());
            }
        }
        return false;
    }

    /**
     * Neutralizes the blocked browser tab (or escapes Incognito) by steering the browser to a safe
     * normal page first, then launches {@link BlockOverlayActivity} after a short delay so the
     * overlay stays cleanly on top without a Home-action race or browser restore loop.
     */
    private void triggerBrowserContentBlock(String browserPackage, BlockerStorage localStorage) {
        lastBlockTriggerElapsedMs = SystemClock.elapsedRealtime();
        localStorage.incrementBlockedAttempts();

        Intent safeIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(SAFE_REDIRECT_URL));
        safeIntent.addCategory(Intent.CATEGORY_BROWSABLE);
        safeIntent.setPackage(browserPackage);
        safeIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        // Tag with ShieldStrike's package so Chrome reuses one safe tab instead of spawning duplicates.
        safeIntent.putExtra(Browser.EXTRA_APPLICATION_ID, getPackageName());
        try {
            startActivity(safeIntent);
            logDebug("Sent safe redirect intent to " + browserPackage);
        } catch (RuntimeException ex) {
            logDebug("Safe redirect intent failed for " + browserPackage + ": " + ex.getClass().getSimpleName());
            performGlobalAction(GLOBAL_ACTION_BACK);
        }

        scheduleBlockOverlay(BlockOverlayActivity.REASON_CONTENT_BLOCKED, BROWSER_OVERLAY_DELAY_MS);
    }

    private void logDebug(String message) {
        if (isDebugBuild) {
            Log.d(LOG_TAG, message);
        }
    }

    /**
     * Dismisses an in-app WebView (Telegram, Instagram, X, etc.) via Back, then launches
     * {@link BlockOverlayActivity} cleanly on top without invoking GLOBAL_ACTION_HOME.
     */
    private void triggerWebViewContentBlock(BlockerStorage localStorage) {
        lastBlockTriggerElapsedMs = SystemClock.elapsedRealtime();
        localStorage.incrementBlockedAttempts();
        performGlobalAction(GLOBAL_ACTION_BACK);
        scheduleBlockOverlay(BlockOverlayActivity.REASON_CONTENT_BLOCKED, BROWSER_OVERLAY_DELAY_MS);
    }

    /**
     * Navigates back from blocked social surfaces (Reels, Explore, or flagged channel/caption)
     * and opens {@link BlockOverlayActivity} after a brief debounce so it never loops.
     */
    private void triggerSocialContentBlock(BlockerStorage localStorage) {
        lastBlockTriggerElapsedMs = SystemClock.elapsedRealtime();
        localStorage.incrementBlockedAttempts();
        performGlobalAction(GLOBAL_ACTION_BACK);
        scheduleBlockOverlay(BlockOverlayActivity.REASON_CONTENT_BLOCKED, SOCIAL_OVERLAY_DELAY_MS);
    }

    /**
     * Gentle Anti-Doomscroll mindful awareness overlay without incrementing blocked counters.
     */
    private void triggerMindfulPauseOverlay() {
        lastBlockTriggerElapsedMs = SystemClock.elapsedRealtime();
        scheduleBlockOverlay(BlockOverlayActivity.REASON_MINDFUL_PAUSE, MINDFUL_PAUSE_OVERLAY_DELAY_MS);
    }

    private void scheduleBlockOverlay(String reason, long delayMs) {
        mainHandler.removeCallbacksAndMessages(null);
        mainHandler.postDelayed(() -> launchBlockOverlay(reason), delayMs);
    }

    private void launchBlockOverlay(String reason) {
        Intent intent = BlockOverlayActivity.createIntent(this, reason);
        try {
            startActivity(intent);
        } catch (RuntimeException ignored) {
            // Avoid crashing the AccessibilityService if the system rejects activity launch transiently.
        }
    }

    // -------------------------------------------------------------------------
    // Node Text Extraction & Safe Recycling Helpers
    // -------------------------------------------------------------------------

    private static boolean matchesNodeAgainstBlocklist(
            AccessibilityNodeInfo node,
            BlockerStorage localStorage
    ) {
        CharSequence text = node.getText();
        if (text != null && text.length() > 0 && localStorage.matchesBlocklist(text.toString())) {
            return true;
        }
        CharSequence desc = node.getContentDescription();
        return desc != null && desc.length() > 0 && localStorage.matchesBlocklist(desc.toString());
    }

    private static String extractNormalizedNodeText(AccessibilityNodeInfo node) {
        CharSequence text = node.getText();
        CharSequence desc = node.getContentDescription();
        if (text != null && text.length() > 0 && desc != null && desc.length() > 0) {
            return BlockerStorage.normalizeSearchText(text + " " + desc, false);
        }
        if (text != null && text.length() > 0) {
            return BlockerStorage.normalizeSearchText(text.toString(), false);
        }
        if (desc != null && desc.length() > 0) {
            return BlockerStorage.normalizeSearchText(desc.toString(), false);
        }
        return "";
    }

    private static void collectRawTexts(AccessibilityNodeInfo node, List<String> out) {
        CharSequence text = node.getText();
        if (text != null && text.length() > 0) {
            out.add(text.toString());
        }
        CharSequence desc = node.getContentDescription();
        if (desc != null && desc.length() > 0) {
            out.add(desc.toString());
        }
    }

    private static boolean isLikelyUrlOrToolbarNode(String className, @Nullable String viewId) {
        if (isExplicitInAppUrlBarId(viewId)) {
            return true;
        }
        return className.endsWith("TextView") || className.endsWith("EditText");
    }

    private static boolean isExplicitInAppUrlBarId(@Nullable String viewId) {
        if (viewId == null || viewId.isEmpty()) {
            return false;
        }
        String lower = viewId.toLowerCase(Locale.ROOT);
        return lower.contains("url_bar")
                || lower.contains("url_field")
                || lower.contains("edit_url_view")
                || lower.contains("urlview")
                || lower.contains("location_bar")
                || lower.contains("addressbar")
                || lower.contains("omnibar")
                || lower.contains("iab_url")
                || lower.contains("browser_url")
                || lower.contains("web_url");
    }

    private static boolean containsAnyToken(String haystack, List<String> tokens) {
        for (String token : tokens) {
            if (!token.isEmpty() && haystack.contains(token)) {
                return true;
            }
        }
        return false;
    }

    @SuppressWarnings("deprecation")
    private static void safeRecycle(@Nullable AccessibilityNodeInfo node) {
        if (node == null) {
            return;
        }
        try {
            node.recycle();
        } catch (IllegalStateException ignored) {
            // Node already recycled on this OS version.
        }
    }

    private static void safeRecycleList(@Nullable List<AccessibilityNodeInfo> nodes) {
        if (nodes == null) {
            return;
        }
        for (AccessibilityNodeInfo node : nodes) {
            safeRecycle(node);
        }
    }
}
