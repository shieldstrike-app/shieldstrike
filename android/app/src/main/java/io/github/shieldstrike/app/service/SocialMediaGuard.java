package io.github.shieldstrike.app.service;

import android.graphics.Rect;
import android.view.accessibility.AccessibilityNodeInfo;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.Set;

import io.github.shieldstrike.app.core.BlockerStorage;

/**
 * Battery-efficient, leak-free Social Media Guard called by {@link BlockerAccessibilityService}.
 *
 * <p>Covers:
 * <ul>
 *   <li><b>Instagram</b> ({@code com.instagram.android}): Block Reels, Block Explore/Search,
 *       Caption/Bio/Hashtag/Search keyword scanning (skipping active {@code EditText} typing),
 *       and optional Anti-Doomscroll randomized mindful pause interrupt.</li>
 *   <li><b>Telegram</b> ({@code org.telegram.messenger}, {@code org.telegram.messenger.web},
 *       {@code org.thunderdog.challegram}): Channel/Bot/Search header &amp; bio keyword scanning
 *       (never blocking private typing while an {@code EditText} compose box is focused).</li>
 * </ul>
 */
public final class SocialMediaGuard {

    public static final String PKG_INSTAGRAM = "com.instagram.android";
    public static final String PKG_TELEGRAM = "org.telegram.messenger";
    public static final String PKG_TELEGRAM_WEB = "org.telegram.messenger.web";
    public static final String PKG_TELEGRAM_X = "org.thunderdog.challegram";

    public static final long MIN_PACKAGE_SCAN_DEBOUNCE_MS = 250L;
    public static final long SESSION_RESET_GAP_MS = 90_000L;
    public static final int MAX_TRAVERSAL_NODES = 120;
    public static final int MAX_TRAVERSAL_DEPTH = 10;

    private static final Set<String> TELEGRAM_PACKAGES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            PKG_TELEGRAM,
            PKG_TELEGRAM_WEB,
            PKG_TELEGRAM_X
    )));

    private static final Set<String> INSTAGRAM_REELS_VIEW_IDS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "com.instagram.android:id/clips_viewer_view_pager",
            "com.instagram.android:id/clips_video_container",
            "com.instagram.android:id/clips_swipe_refresh_container",
            "com.instagram.android:id/clips_ufi_component"
    )));

    private static final String INSTAGRAM_REELS_TAB_ID = "com.instagram.android:id/clips_tab";
    private static final String INSTAGRAM_EXPLORE_TAB_ID = "com.instagram.android:id/search_tab";

    private static final Set<String> INSTAGRAM_EXPLORE_VIEW_IDS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "com.instagram.android:id/explore_grid_recycler_view",
            "com.instagram.android:id/discovery_recycler_view",
            "com.instagram.android:id/explore_view_pager"
    )));

    private static final List<String> REELS_TAB_LABELS = Collections.unmodifiableList(Arrays.asList(
            "reels",
            BlockerStorage.normalizeSearchText("ریلز", false)
    ));

    private static final List<String> EXPLORE_TAB_LABELS = Collections.unmodifiableList(Arrays.asList(
            "search and explore",
            "explore",
            BlockerStorage.normalizeSearchText("جستجو و کاوش", false),
            BlockerStorage.normalizeSearchText("اکسپلور", false),
            BlockerStorage.normalizeSearchText("کاوش", false)
    ));

    public enum ActionType {
        NONE,
        BLOCK_CONTENT,
        MINDFUL_PAUSE
    }

    public static final class GuardResult {
        public static final GuardResult NONE = new GuardResult(ActionType.NONE, "NONE");

        public final ActionType action;
        public final String reason;

        public GuardResult(@NonNull ActionType action, @NonNull String reason) {
            this.action = action;
            this.reason = reason;
        }
    }

    private static final class NodeEntry {
        final AccessibilityNodeInfo node;
        final int depth;

        NodeEntry(AccessibilityNodeInfo node, int depth) {
            this.node = node;
            this.depth = depth;
        }
    }

    private final Map<String, Long> lastPackageScanElapsedMs = new HashMap<>();
    private final Random random;

    // Continuous Instagram feed session state for optional Anti-Doomscroll random interrupt.
    private long igSessionStartElapsedMs = -1L;
    private long igLastSeenElapsedMs = -1L;
    private long igSessionThresholdMs = -1L;
    private int igThresholdConfiguredMinutes = -1;

    public SocialMediaGuard() {
        this(new Random());
    }

    public SocialMediaGuard(@NonNull Random random) {
        this.random = random;
    }

    public static boolean isInstagramPackage(@Nullable String packageName) {
        return PKG_INSTAGRAM.equals(packageName);
    }

    public static boolean isTelegramPackage(@Nullable String packageName) {
        return packageName != null && TELEGRAM_PACKAGES.contains(packageName);
    }

    public static boolean isTargetSocialPackage(@Nullable String packageName) {
        return isInstagramPackage(packageName) || isTelegramPackage(packageName);
    }

    /**
     * Enforces minimum {@code 250ms} per-package debounce on {@code TYPE_WINDOW_CONTENT_CHANGED}
     * events to keep accessibility battery overhead negligible.
     */
    public boolean shouldScanPackage(
            @NonNull String packageName,
            boolean isWindowStateChange,
            long nowElapsedMs
    ) {
        Long last = lastPackageScanElapsedMs.get(packageName);
        if (!isWindowStateChange && last != null && (nowElapsedMs - last) < MIN_PACKAGE_SCAN_DEBOUNCE_MS) {
            return false;
        }
        lastPackageScanElapsedMs.put(packageName, nowElapsedMs);
        return true;
    }

    /**
     * Resets the Instagram continuous doomscroll session when the user leaves Instagram
     * for longer than {@link #SESSION_RESET_GAP_MS} or after a mindful pause fires.
     */
    public void onForegroundPackageChanged(@Nullable String packageName, long nowElapsedMs) {
        if (!isInstagramPackage(packageName)
                && igLastSeenElapsedMs >= 0L
                && (nowElapsedMs - igLastSeenElapsedMs) >= SESSION_RESET_GAP_MS) {
            resetDoomscrollSession();
        }
    }

    public void resetDoomscrollSession() {
        igSessionStartElapsedMs = -1L;
        igLastSeenElapsedMs = -1L;
        igSessionThresholdMs = -1L;
        igThresholdConfiguredMinutes = -1;
    }

    /**
     * Pure deterministic-friendly evaluation of the optional Anti-Doomscroll random interrupt.
     *
     * <p>When enabled, chooses a randomized threshold in {@code [80%, 115%]} of the configured
     * interval ({@code 5–15} minutes) per continuous scrolling session so the gentle interrupt
     * breaks autopilot without feeling robotic. Skips firing while the user is actively typing.
     */
    public boolean evaluateDoomscroll(
            long nowElapsedMs,
            boolean enabled,
            int configuredMinutes,
            boolean isUserTyping
    ) {
        if (!enabled) {
            resetDoomscrollSession();
            return false;
        }

        int clampedMinutes = BlockerStorage.clampDoomscrollMinutes(configuredMinutes);
        if (igSessionStartElapsedMs < 0L
                || (igLastSeenElapsedMs >= 0L && (nowElapsedMs - igLastSeenElapsedMs) >= SESSION_RESET_GAP_MS)) {
            igSessionStartElapsedMs = nowElapsedMs;
            igSessionThresholdMs = computeRandomizedThresholdMs(clampedMinutes, random);
            igThresholdConfiguredMinutes = clampedMinutes;
        } else if (igThresholdConfiguredMinutes != clampedMinutes) {
            igSessionThresholdMs = computeRandomizedThresholdMs(clampedMinutes, random);
            igThresholdConfiguredMinutes = clampedMinutes;
        }

        igLastSeenElapsedMs = nowElapsedMs;

        if (isUserTyping) {
            return false;
        }

        long elapsedInSession = nowElapsedMs - igSessionStartElapsedMs;
        if (elapsedInSession >= igSessionThresholdMs) {
            resetDoomscrollSession();
            return true;
        }
        return false;
    }

    /**
     * Computes a randomized threshold in {@code [80%, 115%]} of {@code configuredMinutes}.
     */
    public static long computeRandomizedThresholdMs(int configuredMinutes, @NonNull Random rng) {
        int clamped = BlockerStorage.clampDoomscrollMinutes(configuredMinutes);
        long baseMs = clamped * 60_000L;
        // Uniform multiplier in [0.80, 1.15]
        double factor = 0.80d + (rng.nextDouble() * 0.35d);
        return Math.max(4L * 60_000L, Math.round(baseMs * factor));
    }

    /**
     * Normalizes social captions, bios, channel headers, and hashtags (splitting {@code #},
     * {@code @}, underscores, slashes, punctuation, and folding Arabic/Persian characters) so
     * bilingual keyword matching works seamlessly without false positives.
     */
    @NonNull
    public static String normalizeSocialText(@Nullable String raw) {
        if (raw == null || raw.isEmpty()) {
            return "";
        }
        String pre = raw
                .replace('#', ' ')
                .replace('@', ' ')
                .replace('|', ' ')
                .replace('\u2022', ' ')
                .replace('\u00B7', ' ')
                .replace('\n', ' ')
                .replace('\r', ' ');
        return BlockerStorage.normalizeSearchText(pre, true);
    }

    /**
     * Pure JVM matching helper checking a social text node (caption, hashtag, bio, search item,
     * or Telegram channel header) against {@link BlockerStorage} keywords and embedded blocked hosts.
     */
    public static boolean matchesSocialText(@Nullable String rawText, @NonNull BlockerStorage storage) {
        if (rawText == null || rawText.isEmpty()) {
            return false;
        }
        String normalized = normalizeSocialText(rawText);
        if (!normalized.isEmpty() && storage.isKeywordBlocked(normalized)) {
            return true;
        }

        // Also check embedded URLs / domains inside bios, channel descriptions, or captions.
        if (rawText.indexOf('.') >= 0) {
            String[] parts = rawText.split("[\\s,;()\\[\\]<>\"']+");
            for (String token : parts) {
                if (token.length() < 4 || token.indexOf('.') < 0) {
                    continue;
                }
                if (storage.isDomainBlocked(token) || storage.isBlockedHost(token)) {
                    return true;
                }
            }
        }
        return false;
    }

    /**
     * Inspects an active Instagram or Telegram window tree. Caller owns and recycles {@code root}.
     */
    @NonNull
    public GuardResult inspectWindow(
            @NonNull AccessibilityNodeInfo root,
            @NonNull String packageName,
            boolean isWindowStateChange,
            long nowElapsedMs,
            @NonNull BlockerStorage storage
    ) {
        if (!isTargetSocialPackage(packageName)) {
            return GuardResult.NONE;
        }
        if (!shouldScanPackage(packageName, isWindowStateChange, nowElapsedMs)) {
            return GuardResult.NONE;
        }

        BlockerStorage.SocialAndVpnConfig config = storage.getSocialAndVpnConfig();
        if (isInstagramPackage(packageName)) {
            return inspectInstagram(root, config, nowElapsedMs, storage);
        }
        if (isTelegramPackage(packageName)) {
            return inspectTelegram(root, config, storage);
        }
        return GuardResult.NONE;
    }

    @NonNull
    private GuardResult inspectInstagram(
            @NonNull AccessibilityNodeInfo root,
            @NonNull BlockerStorage.SocialAndVpnConfig config,
            long nowElapsedMs,
            @NonNull BlockerStorage storage
    ) {
        boolean anyIgEnabled = config.igBlockReels
                || config.igBlockExplore
                || config.igKeywordGuard
                || config.igDoomscrollEnabled;
        if (!anyIgEnabled) {
            resetDoomscrollSession();
            return GuardResult.NONE;
        }

        // 1. Fast view-ID check for Reels tab/viewer & Explore tab/grid.
        if (config.igBlockReels && isInstagramReelsActiveById(root)) {
            return new GuardResult(ActionType.BLOCK_CONTENT, "IG_REELS_VIEW_ID");
        }
        if (config.igBlockExplore && isInstagramExploreActiveById(root)) {
            return new GuardResult(ActionType.BLOCK_CONTENT, "IG_EXPLORE_VIEW_ID");
        }

        boolean userTyping = isUserTypingInEditText(root);

        // 2. Single bounded BFS traversal (strictly capped nodes & depth, all children recycled).
        boolean needTreeScan = config.igBlockReels || config.igBlockExplore || (config.igKeywordGuard && !userTyping);
        if (needTreeScan) {
            GuardResult treeMatch = scanInstagramTree(root, config, userTyping, storage);
            if (treeMatch.action != ActionType.NONE) {
                return treeMatch;
            }
        }

        // 3. Optional Anti-Doomscroll randomized mindful pause interrupt.
        if (evaluateDoomscroll(nowElapsedMs, config.igDoomscrollEnabled, config.igDoomscrollMinutes, userTyping)) {
            return new GuardResult(ActionType.MINDFUL_PAUSE, "IG_DOOMSCROLL_PAUSE");
        }

        return GuardResult.NONE;
    }

    @NonNull
    private GuardResult scanInstagramTree(
            @NonNull AccessibilityNodeInfo root,
            @NonNull BlockerStorage.SocialAndVpnConfig config,
            boolean userTyping,
            @NonNull BlockerStorage storage
    ) {
        ArrayDeque<NodeEntry> queue = new ArrayDeque<>();
        queue.add(new NodeEntry(root, 0));
        int visited = 0;

        try {
            while (!queue.isEmpty() && visited < MAX_TRAVERSAL_NODES) {
                NodeEntry entry = queue.poll();
                if (entry == null || entry.node == null) {
                    continue;
                }
                AccessibilityNodeInfo node = entry.node;
                visited++;
                try {
                    if (node.isVisibleToUser()) {
                        String viewId = node.getViewIdResourceName();
                        if (config.igBlockReels && matchesReelsNode(node, viewId)) {
                            return new GuardResult(ActionType.BLOCK_CONTENT, "IG_REELS_TREE");
                        }
                        if (config.igBlockExplore && matchesExploreNode(node, viewId)) {
                            return new GuardResult(ActionType.BLOCK_CONTENT, "IG_EXPLORE_TREE");
                        }
                        if (config.igKeywordGuard && !userTyping && !isEditableNode(node)) {
                            if (matchesNodeText(node, storage)) {
                                return new GuardResult(ActionType.BLOCK_CONTENT, "IG_KEYWORD_OR_HASHTAG");
                            }
                        }
                    }

                    if (entry.depth < MAX_TRAVERSAL_DEPTH) {
                        int childCount = node.getChildCount();
                        for (int i = 0; i < childCount && (visited + queue.size()) < MAX_TRAVERSAL_NODES; i++) {
                            AccessibilityNodeInfo child = node.getChild(i);
                            if (child != null) {
                                queue.add(new NodeEntry(child, entry.depth + 1));
                            }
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
                NodeEntry remaining = queue.poll();
                if (remaining != null && remaining.node != null && remaining.node != root) {
                    safeRecycle(remaining.node);
                }
            }
        }
        return GuardResult.NONE;
    }

    @NonNull
    private GuardResult inspectTelegram(
            @NonNull AccessibilityNodeInfo root,
            @NonNull BlockerStorage.SocialAndVpnConfig config,
            @NonNull BlockerStorage storage
    ) {
        if (!config.tgKeywordGuard) {
            return GuardResult.NONE;
        }

        // Never block while user is actively typing in a Telegram chat/DM EditText compose box.
        if (isUserTypingInEditText(root)) {
            return GuardResult.NONE;
        }

        Rect rootBounds = new Rect();
        root.getBoundsInScreen(rootBounds);
        int headerCutoffY = rootBounds.top + Math.max(260, (int) (rootBounds.height() * 0.24f));
        Rect nodeBounds = new Rect();

        ArrayDeque<NodeEntry> queue = new ArrayDeque<>();
        queue.add(new NodeEntry(root, 0));
        int visited = 0;

        try {
            while (!queue.isEmpty() && visited < MAX_TRAVERSAL_NODES) {
                NodeEntry entry = queue.poll();
                if (entry == null || entry.node == null) {
                    continue;
                }
                AccessibilityNodeInfo node = entry.node;
                visited++;
                try {
                    if (node.isVisibleToUser() && !isEditableNode(node)) {
                        node.getBoundsInScreen(nodeBounds);
                        boolean isHeader = !nodeBounds.isEmpty() && nodeBounds.bottom <= headerCutoffY;
                        boolean isTextOrListRow = isTelegramInspectableNode(node, isHeader);
                        if (isTextOrListRow && matchesNodeText(node, storage)) {
                            return new GuardResult(
                                    ActionType.BLOCK_CONTENT,
                                    isHeader ? "TG_HEADER_KEYWORD" : "TG_CHANNEL_OR_SEARCH_KEYWORD"
                            );
                        }
                    }

                    if (entry.depth < MAX_TRAVERSAL_DEPTH) {
                        int childCount = node.getChildCount();
                        for (int i = 0; i < childCount && (visited + queue.size()) < MAX_TRAVERSAL_NODES; i++) {
                            AccessibilityNodeInfo child = node.getChild(i);
                            if (child != null) {
                                queue.add(new NodeEntry(child, entry.depth + 1));
                            }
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
                NodeEntry remaining = queue.poll();
                if (remaining != null && remaining.node != null && remaining.node != root) {
                    safeRecycle(remaining.node);
                }
            }
        }
        return GuardResult.NONE;
    }

    // -------------------------------------------------------------------------
    // Node Classification & Safe Recycling Helpers
    // -------------------------------------------------------------------------

    private static boolean isInstagramReelsActiveById(@NonNull AccessibilityNodeInfo root) {
        if (hasSelectedVisibleViewId(root, INSTAGRAM_REELS_TAB_ID)) {
            return true;
        }
        for (String viewId : INSTAGRAM_REELS_VIEW_IDS) {
            if (hasVisibleNonEmptyViewId(root, viewId)) {
                return true;
            }
        }
        return false;
    }

    private static boolean isInstagramExploreActiveById(@NonNull AccessibilityNodeInfo root) {
        if (hasSelectedVisibleViewId(root, INSTAGRAM_EXPLORE_TAB_ID)) {
            return true;
        }
        for (String viewId : INSTAGRAM_EXPLORE_VIEW_IDS) {
            if (hasVisibleNonEmptyViewId(root, viewId)) {
                return true;
            }
        }
        return false;
    }

    private static boolean matchesReelsNode(@NonNull AccessibilityNodeInfo node, @Nullable String viewId) {
        if (viewId != null) {
            if (INSTAGRAM_REELS_TAB_ID.equals(viewId) && node.isSelected()) {
                return true;
            }
            if (INSTAGRAM_REELS_VIEW_IDS.contains(viewId) && hasNonEmptyBounds(node)) {
                return true;
            }
        }
        if (node.isSelected()) {
            String desc = normalizedDesc(node);
            return !desc.isEmpty() && REELS_TAB_LABELS.contains(desc);
        }
        return false;
    }

    private static boolean matchesExploreNode(@NonNull AccessibilityNodeInfo node, @Nullable String viewId) {
        if (viewId != null) {
            if (INSTAGRAM_EXPLORE_TAB_ID.equals(viewId) && node.isSelected()) {
                return true;
            }
            if (INSTAGRAM_EXPLORE_VIEW_IDS.contains(viewId) && hasNonEmptyBounds(node)) {
                return true;
            }
        }
        if (node.isSelected()) {
            String desc = normalizedDesc(node);
            return !desc.isEmpty() && EXPLORE_TAB_LABELS.contains(desc);
        }
        return false;
    }

    private static boolean isTelegramInspectableNode(@NonNull AccessibilityNodeInfo node, boolean isHeader) {
        if (isHeader) {
            return true;
        }
        CharSequence clsSeq = node.getClassName();
        String cls = clsSeq != null ? clsSeq.toString() : "";
        // Telegram renders channel headers, bios, and search results inside TextViews and custom Views.
        return cls.endsWith("TextView") || cls.endsWith("View") || cls.endsWith("ViewGroup");
    }

    private static boolean matchesNodeText(@NonNull AccessibilityNodeInfo node, @NonNull BlockerStorage storage) {
        CharSequence text = node.getText();
        if (text != null && text.length() > 0 && matchesSocialText(text.toString(), storage)) {
            return true;
        }
        CharSequence desc = node.getContentDescription();
        return desc != null && desc.length() > 0 && matchesSocialText(desc.toString(), storage);
    }

    private static boolean isUserTypingInEditText(@NonNull AccessibilityNodeInfo root) {
        AccessibilityNodeInfo focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (focused == null) {
            return false;
        }
        try {
            return isEditableNode(focused);
        } finally {
            if (focused != root) {
                safeRecycle(focused);
            }
        }
    }

    private static boolean isEditableNode(@NonNull AccessibilityNodeInfo node) {
        if (node.isEditable()) {
            return true;
        }
        CharSequence cls = node.getClassName();
        return cls != null && cls.toString().endsWith("EditText");
    }

    private static boolean hasSelectedVisibleViewId(@NonNull AccessibilityNodeInfo root, @NonNull String viewId) {
        List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(viewId);
        if (nodes == null || nodes.isEmpty()) {
            return false;
        }
        try {
            for (AccessibilityNodeInfo node : nodes) {
                if (node != null && node.isVisibleToUser() && node.isSelected()) {
                    return true;
                }
            }
            return false;
        } finally {
            safeRecycleList(nodes);
        }
    }

    private static boolean hasVisibleNonEmptyViewId(@NonNull AccessibilityNodeInfo root, @NonNull String viewId) {
        List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(viewId);
        if (nodes == null || nodes.isEmpty()) {
            return false;
        }
        try {
            for (AccessibilityNodeInfo node : nodes) {
                if (node != null && node.isVisibleToUser() && hasNonEmptyBounds(node)) {
                    return true;
                }
            }
            return false;
        } finally {
            safeRecycleList(nodes);
        }
    }

    private static boolean hasNonEmptyBounds(@NonNull AccessibilityNodeInfo node) {
        Rect bounds = new Rect();
        node.getBoundsInScreen(bounds);
        return !bounds.isEmpty() && bounds.width() > 2 && bounds.height() > 2;
    }

    @NonNull
    private static String normalizedDesc(@NonNull AccessibilityNodeInfo node) {
        CharSequence desc = node.getContentDescription();
        if (desc == null || desc.length() == 0) {
            return "";
        }
        return BlockerStorage.normalizeSearchText(desc.toString().toLowerCase(Locale.ROOT), false);
    }

    @SuppressWarnings("deprecation")
    private static void safeRecycle(@Nullable AccessibilityNodeInfo node) {
        if (node == null) {
            return;
        }
        try {
            node.recycle();
        } catch (IllegalStateException ignored) {
            // Node already recycled.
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
