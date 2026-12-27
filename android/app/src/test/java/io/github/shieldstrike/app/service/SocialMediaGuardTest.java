package io.github.shieldstrike.app.service;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.SharedPreferences;

import org.junit.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Random;
import java.util.Set;

import io.github.shieldstrike.app.core.BlockerStorage;

/**
 * Pure-JVM unit tests for {@link SocialMediaGuard} and Phase 3 {@link BlockerStorage}
 * social/VPN persistence, Persian/hashtag normalization, debounce, and anti-doomscroll timing.
 */
public class SocialMediaGuardTest {

    private static final Clock FIXED_CLOCK = Clock.fixed(
            Instant.parse("2026-12-27T00:00:00Z"),
            ZoneOffset.UTC
    );

    @Test
    public void classifiesTargetSocialPackagesAccurately() {
        assertTrue(SocialMediaGuard.isInstagramPackage("com.instagram.android"));
        assertTrue(SocialMediaGuard.isTelegramPackage("org.telegram.messenger"));
        assertTrue(SocialMediaGuard.isTelegramPackage("org.telegram.messenger.web"));
        assertTrue(SocialMediaGuard.isTelegramPackage("org.thunderdog.challegram"));

        assertTrue(SocialMediaGuard.isTargetSocialPackage("com.instagram.android"));
        assertTrue(SocialMediaGuard.isTargetSocialPackage("org.thunderdog.challegram"));
        assertFalse(SocialMediaGuard.isTargetSocialPackage("com.android.chrome"));
        assertFalse(SocialMediaGuard.isTargetSocialPackage(null));
    }

    @Test
    public void matchesSocialHashtagsBilingualPersianAndEmbeddedBioDomains() {
        BlockerStorage storage = new BlockerStorage(new MapSharedPreferences(), FIXED_CLOCK);
        storage.updateBaseBlocklist(
                Collections.singletonList("blocked-adult.example"),
                Arrays.asList("nsfw", "سکس", "محتوای نامناسب"),
                "test-v1"
        );

        // Hashtags and @mentions split cleanly without breaking short whole-token safety
        assertTrue(SocialMediaGuard.matchesSocialText("Check #nsfw_daily clips", storage));
        assertTrue(SocialMediaGuard.matchesSocialText("@channel_nsfw_bot", storage));
        assertFalse(SocialMediaGuard.matchesSocialText("A completely clean photography bio", storage));

        // Arabic/Persian character normalization (ي/ك/ZWNJ) inside hashtags & Telegram headers
        assertTrue(SocialMediaGuard.matchesSocialText("کانال #سكسي و #سكس", storage));
        assertTrue(SocialMediaGuard.matchesSocialText("محتواي\u200Cنامناسب کانال", storage));

        // Embedded blocked domain in Instagram bio or Telegram channel description
        assertTrue(SocialMediaGuard.matchesSocialText("Link in bio: sub.blocked-adult.example/go", storage));
        assertFalse(SocialMediaGuard.matchesSocialText("Visit teamoverse.com for focus tips", storage));
    }

    @Test
    public void enforcesMinimumPerPackageDebounceOnContentChanges() {
        SocialMediaGuard guard = new SocialMediaGuard(new Random(42L));

        // First scan allowed
        assertTrue(guard.shouldScanPackage(SocialMediaGuard.PKG_INSTAGRAM, false, 1000L));
        // Rapid content event (< 250ms) debounced
        assertFalse(guard.shouldScanPackage(SocialMediaGuard.PKG_INSTAGRAM, false, 1120L));
        assertFalse(guard.shouldScanPackage(SocialMediaGuard.PKG_INSTAGRAM, false, 1249L));
        // Independent package is NOT blocked by Instagram's debounce
        assertTrue(guard.shouldScanPackage(SocialMediaGuard.PKG_TELEGRAM, false, 1150L));
        // At >= 250ms, Instagram scans again
        assertTrue(guard.shouldScanPackage(SocialMediaGuard.PKG_INSTAGRAM, false, 1250L));
        // Window state change bypasses content debounce immediately
        assertTrue(guard.shouldScanPackage(SocialMediaGuard.PKG_INSTAGRAM, true, 1260L));
    }

    @Test
    public void evaluatesAntiDoomscrollThresholdTypingSuppressionAndSessionReset() {
        // Deterministic Random with fixed seed
        SocialMediaGuard guard = new SocialMediaGuard(new Random(7L));
        long threshold10 = SocialMediaGuard.computeRandomizedThresholdMs(10, new Random(7L));
        assertTrue(threshold10 >= 8L * 60_000L && threshold10 <= 11L * 60_000L + 30_000L);

        // Disabled -> never triggers
        assertFalse(guard.evaluateDoomscroll(1_000L, false, 10, false));

        // Start session at t = 10_000ms
        long t0 = 10_000L;
        assertFalse(guard.evaluateDoomscroll(t0, true, 10, false));
        // Keep session alive with periodic scrolling below threshold
        assertFalse(guard.evaluateDoomscroll(t0 + 60_000L, true, 10, false));
        assertFalse(guard.evaluateDoomscroll(t0 + 120_000L, true, 10, false));

        // Keep scrolling right up to threshold while user IS typing -> suppressed!
        long step = t0 + 180_000L;
        while (step < t0 + threshold10) {
            assertFalse(guard.evaluateDoomscroll(step, true, 10, false));
            step += 60_000L;
        }
        assertFalse(guard.evaluateDoomscroll(t0 + threshold10 + 1_000L, true, 10, true));

        // Once user stops typing past threshold -> fires mindful pause and resets session!
        assertTrue(guard.evaluateDoomscroll(t0 + threshold10 + 2_000L, true, 10, false));

        // Immediately after firing, fresh session starts -> does not double-fire
        assertFalse(guard.evaluateDoomscroll(t0 + threshold10 + 5_000L, true, 10, false));

        // Leaving Instagram for > SESSION_RESET_GAP_MS resets session cleanly
        long resumeTime = t0 + threshold10 + 5_000L + SocialMediaGuard.SESSION_RESET_GAP_MS + 10_000L;
        assertFalse(guard.evaluateDoomscroll(resumeTime, true, 5, false));
        assertFalse(guard.evaluateDoomscroll(resumeTime + 60_000L, true, 5, false));
    }

    @Test
    public void persistsPhase3SocialAndVpnDefaultsWithLocalVpnOffByDefault() {
        MapSharedPreferences prefs = new MapSharedPreferences();
        BlockerStorage storage = new BlockerStorage(prefs, FIXED_CLOCK);

        BlockerStorage.SocialAndVpnConfig defaults = storage.getSocialAndVpnConfig();
        assertFalse(defaults.localVpnEnabled); // Strictly OFF by default
        assertTrue(defaults.vpnSafeSearchEnabled);
        assertFalse(defaults.igBlockReels);
        assertFalse(defaults.igBlockExplore);
        assertTrue(defaults.igKeywordGuard);
        assertFalse(defaults.igDoomscrollEnabled);
        assertEquals(10, defaults.igDoomscrollMinutes);
        assertTrue(defaults.tgKeywordGuard);

        // Update + clamp doomscroll interval to [5..15]
        BlockerStorage.SocialAndVpnConfig updated = storage.setSocialGuardConfig(
                true, true, false, true, 99, false
        );
        assertTrue(updated.igBlockReels);
        assertTrue(updated.igBlockExplore);
        assertFalse(updated.igKeywordGuard);
        assertTrue(updated.igDoomscrollEnabled);
        assertEquals(15, updated.igDoomscrollMinutes);
        assertFalse(updated.tgKeywordGuard);

        storage.setLocalVpnEnabled(true);
        storage.setVpnSafeSearchEnabled(false);

        // Reload from SharedPreferences to verify persistence
        BlockerStorage reloaded = new BlockerStorage(prefs, FIXED_CLOCK);
        BlockerStorage.SocialAndVpnConfig cfg = reloaded.getSocialAndVpnConfig();
        assertTrue(cfg.igBlockReels);
        assertTrue(cfg.igBlockExplore);
        assertFalse(cfg.igKeywordGuard);
        assertTrue(cfg.igDoomscrollEnabled);
        assertEquals(15, cfg.igDoomscrollMinutes);
        assertFalse(cfg.tgKeywordGuard);
        assertTrue(cfg.localVpnEnabled);
        assertFalse(cfg.vpnSafeSearchEnabled);

        // Fast DNS host check covers both base and custom domains + trailing dot + subdomains
        reloaded.updateBaseBlocklist(Collections.singletonList("base-blocked.org"), Collections.emptyList(), "v1");
        reloaded.updateBlocklist(Collections.singletonList("custom-blocked.net"), Collections.emptyList(), "c1");
        assertTrue(reloaded.isBlockedHost("sub.base-blocked.org."));
        assertTrue(reloaded.isBlockedHost("WWW.CUSTOM-BLOCKED.NET"));
        assertFalse(reloaded.isBlockedHost("safe-example.org"));
    }

    private static final class MapSharedPreferences implements SharedPreferences {
        private final Map<String, Object> data = new HashMap<>();

        @Override public Map<String, ?> getAll() { return new HashMap<>(data); }
        @Override public String getString(String key, String defValue) {
            Object v = data.get(key);
            return v instanceof String ? (String) v : defValue;
        }
        @Override @SuppressWarnings("unchecked")
        public Set<String> getStringSet(String key, Set<String> defValues) {
            Object v = data.get(key);
            return v instanceof Set ? new HashSet<>((Set<String>) v) : defValues;
        }
        @Override public int getInt(String key, int defValue) {
            Object v = data.get(key);
            return v instanceof Integer ? (Integer) v : defValue;
        }
        @Override public long getLong(String key, long defValue) {
            Object v = data.get(key);
            return v instanceof Long ? (Long) v : defValue;
        }
        @Override public float getFloat(String key, float defValue) {
            Object v = data.get(key);
            return v instanceof Float ? (Float) v : defValue;
        }
        @Override public boolean getBoolean(String key, boolean defValue) {
            Object v = data.get(key);
            return v instanceof Boolean ? (Boolean) v : defValue;
        }
        @Override public boolean contains(String key) { return data.containsKey(key); }
        @Override public Editor edit() { return new MapEditor(data); }
        @Override public void registerOnSharedPreferenceChangeListener(OnSharedPreferenceChangeListener l) {}
        @Override public void unregisterOnSharedPreferenceChangeListener(OnSharedPreferenceChangeListener l) {}
    }

    private static final class MapEditor implements SharedPreferences.Editor {
        private final Map<String, Object> target;
        private final Map<String, Object> staged = new HashMap<>();
        private final Set<String> removals = new HashSet<>();
        private boolean clearAll = false;

        MapEditor(Map<String, Object> target) { this.target = target; }

        @Override public SharedPreferences.Editor putString(String k, String v) { staged.put(k, v); return this; }
        @Override public SharedPreferences.Editor putStringSet(String k, Set<String> v) {
            staged.put(k, v == null ? null : new HashSet<>(v));
            return this;
        }
        @Override public SharedPreferences.Editor putInt(String k, int v) { staged.put(k, v); return this; }
        @Override public SharedPreferences.Editor putLong(String k, long v) { staged.put(k, v); return this; }
        @Override public SharedPreferences.Editor putFloat(String k, float v) { staged.put(k, v); return this; }
        @Override public SharedPreferences.Editor putBoolean(String k, boolean v) { staged.put(k, v); return this; }
        @Override public SharedPreferences.Editor remove(String k) { removals.add(k); return this; }
        @Override public SharedPreferences.Editor clear() { clearAll = true; return this; }
        @Override public boolean commit() { apply(); return true; }
        @Override public void apply() {
            if (clearAll) target.clear();
            for (String k : removals) target.remove(k);
            for (Map.Entry<String, Object> e : staged.entrySet()) {
                if (e.getValue() == null) target.remove(e.getKey());
                else target.put(e.getKey(), e.getValue());
            }
        }
    }
}
