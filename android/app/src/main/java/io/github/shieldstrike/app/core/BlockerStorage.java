package io.github.shieldstrike.app.core;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.AssetManager;
import android.os.SystemClock;

import java.io.BufferedOutputStream;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantReadWriteLock;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

/**
 * Thread-safe local persistence and O(1) in-memory cache layer for ShieldStrike's
 * native protection engine.
 *
 * <p>Maintains two strictly independent blocklist layers:
 * <ul>
 *   <li><b>Base blocklist</b> ({@code baseDomains} / {@code baseKeywords}): loaded asynchronously
 *       on a background {@link ExecutorService} from bundled compressed Android assets
 *       ({@code seed_domains.txt.gz} and {@code seed_keywords.txt}), later updatable by Phase 2 sync.</li>
 *   <li><b>Custom blocklist</b> ({@code customDomains} / {@code customKeywords}): user-managed
 *       via Settings {@link #updateBlocklist(Collection, Collection, String)}; adding or removing
 *       custom rules never overwrites or wipes the base blocklist.</li>
 * </ul>
 */
public final class BlockerStorage {

    public static final String PREFS_NAME = "shieldstrike_native_core";

    public static final String ASSET_SEED_DOMAINS_GZ = "seed_domains.txt.gz";
    public static final String ASSET_SEED_DOMAINS_PLAIN = "seed_domains.txt";
    public static final String ASSET_SEED_KEYWORDS = "seed_keywords.txt";

    public static final String FILE_SYNCED_DOMAINS_GZ = "synced_base_domains.txt.gz";
    public static final String FILE_SYNCED_KEYWORDS = "synced_base_keywords.txt";
    public static final String FILE_CONTENT_FA = "content_bundle_fa.json";
    public static final String FILE_CONTENT_EN = "content_bundle_en.json";

    public static final String DEFAULT_API_BASE_URL = "https://shieldstrike.is-a.dev";
    public static final String DEFAULT_FALLBACK_DISCOVERY_URL =
            "https://shieldstrike-app.github.io/endpoints.json";

    public static final String LOCK_MODE_NONE = "NONE";
    public static final String LOCK_MODE_RANDOM_TEXT = "RANDOM_TEXT";
    public static final String LOCK_MODE_TIME_LOCK = "TIME_LOCK";
    public static final String LOCK_MODE_PARTNER_OTP = "PARTNER_OTP";
    public static final String LOCK_MODE_COOLDOWN = "COOLDOWN";

    public static final String ALIAS_DEFAULT = "DEFAULT";
    public static final String ALIAS_NOTES = "NOTES";
    public static final String ALIAS_CALC = "CALC";

    public static final String PENDING_ACTION_PANIC = "PANIC";

    public static final int MIN_RANDOM_TEXT_LENGTH = 100;
    public static final int MAX_RANDOM_TEXT_LENGTH = 500;
    public static final int DEFAULT_RANDOM_TEXT_LENGTH = 150;

    public static final int DAILY_WINDOW_DAYS = 28;
    public static final int DAILY_RETENTION_DAYS = 35;

    private static final String KEY_PROTECTION_ACTIVE = "protection_active";
    private static final String KEY_LOCK_MODE = "lock_mode";
    private static final String KEY_LOCK_UNTIL_EPOCH_MS = "lock_until_epoch_ms";
    private static final String KEY_RANDOM_TEXT_LENGTH = "random_text_length";
    private static final String KEY_BLOCK_INCOGNITO = "block_incognito";
    private static final String KEY_BLOCKED_ATTEMPTS_COUNT = "blocked_attempts_count";
    private static final String KEY_LOCK_BYPASS_ATTEMPTS_COUNT = "lock_bypass_attempts_count";
    private static final String KEY_CUSTOM_DOMAINS = "custom_domains";
    private static final String KEY_CUSTOM_KEYWORDS = "custom_keywords";
    private static final String KEY_BLOCKLIST_VERSION = "blocklist_version";
    private static final String KEY_BASE_BLOCKLIST_VERSION = "base_blocklist_version";
    private static final String KEY_DAILY_BLOCKED_COUNTS = "daily_blocked_counts";
    private static final String KEY_PENDING_ACTION = "pending_action";
    private static final String KEY_STEALTH_ALIAS = "stealth_alias";
    private static final String KEY_BIOMETRIC_LOCK_ENABLED = "biometric_lock_enabled";
    private static final String KEY_TIME_ANCHOR_UTC_MS = "time_anchor_utc_ms";
    private static final String KEY_TIME_ANCHOR_ELAPSED_MS = "time_anchor_elapsed_ms";
    private static final String KEY_API_BASE_URL = "api_base_url";
    private static final String KEY_CONFIGURED_API_BASE_URL = "configured_api_base_url";
    private static final String KEY_FALLBACK_DISCOVERY_URL = "fallback_discovery_url";
    private static final String KEY_MIRROR_BLOCKLIST_URL = "mirror_blocklist_url";
    private static final String KEY_MIRROR_CONTENT_BASE_URL = "mirror_content_base_url";
    private static final String KEY_PRIMARY_FAIL_COUNT = "primary_fail_count";
    private static final String KEY_BLOCKLIST_ETAG = "blocklist_etag";
    private static final String KEY_BLOCKLIST_SHA256 = "blocklist_sha256";
    private static final String KEY_LAST_SYNC_EPOCH_MS = "last_sync_epoch_ms";
    private static final String KEY_CONTENT_ETAG_FA = "content_etag_fa";
    private static final String KEY_CONTENT_ETAG_EN = "content_etag_en";
    private static final String KEY_SUBSCRIBED_COHORT_TOPIC = "subscribed_cohort_topic";

    // Phase 3: Social Media Guard & Opt-In Local DNS VPN
    public static final int MIN_DOOMSCROLL_MINUTES = 5;
    public static final int MAX_DOOMSCROLL_MINUTES = 15;
    public static final int DEFAULT_DOOMSCROLL_MINUTES = 10;

    private static final String KEY_IG_BLOCK_REELS = "social_ig_block_reels";
    private static final String KEY_IG_BLOCK_EXPLORE = "social_ig_block_explore";
    private static final String KEY_IG_KEYWORD_GUARD = "social_ig_keyword_guard";
    private static final String KEY_IG_DOOMSCROLL_ENABLED = "social_ig_doomscroll_enabled";
    private static final String KEY_IG_DOOMSCROLL_MINUTES = "social_ig_doomscroll_minutes";
    private static final String KEY_TG_KEYWORD_GUARD = "social_tg_keyword_guard";
    private static final String KEY_LOCAL_VPN_ENABLED = "vpn_local_dns_enabled";
    private static final String KEY_VPN_SAFE_SEARCH_ENABLED = "vpn_safe_search_enabled";

    private static final Set<String> VALID_LOCK_MODES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            LOCK_MODE_NONE,
            LOCK_MODE_RANDOM_TEXT,
            LOCK_MODE_TIME_LOCK,
            LOCK_MODE_PARTNER_OTP,
            LOCK_MODE_COOLDOWN
    )));

    private static final Set<String> VALID_STEALTH_ALIASES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            ALIAS_DEFAULT,
            ALIAS_NOTES,
            ALIAS_CALC
    )));

    /**
     * Abstraction over bundled seed asset streams so Android uses {@link AssetManager}
     * and pure-JVM JUnit tests can supply real asset files without Android runtime stubs.
     */
    public interface SeedSource {
        InputStream openGzipDomains() throws IOException;
        InputStream openKeywords() throws IOException;
    }

    /**
     * Monotonic elapsed-realtime clock abstraction ({@link SystemClock#elapsedRealtime()} on Android;
     * injectable in pure-JVM JUnit tests for clock-tamper verification).
     */
    public interface MonotonicClock {
        long elapsedRealtimeMs();
    }

    private static final ExecutorService SEED_EXECUTOR = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "shieldstrike-seed-loader");
        thread.setDaemon(true);
        return thread;
    });

    private static volatile BlockerStorage instance;

    private final SharedPreferences prefs;
    private final Clock clock;
    private final MonotonicClock monotonicClock;
    private final File cacheDir;
    private final ReentrantReadWriteLock rwLock = new ReentrantReadWriteLock();
    private final CountDownLatch baseLoadLatch = new CountDownLatch(1);

    private boolean protectionActive;
    private String lockMode;
    private long lockUntilEpochMs;
    private int randomTextLength;
    private boolean blockIncognito;
    private int blockedAttemptsCount;
    private int lockBypassAttemptsCount;
    private String blocklistVersion;
    private String baseBlocklistVersion;
    private String pendingAction;
    private String stealthAlias;
    private boolean biometricLockEnabled;
    private long timeAnchorUtcMs;
    private long timeAnchorElapsedMs;
    private String apiBaseUrl;
    private String configuredApiBaseUrl;
    private String fallbackDiscoveryUrl;
    private String mirrorBlocklistUrl;
    private String mirrorContentBaseUrl;
    private int primaryFailCount;
    private String blocklistEtag;
    private String blocklistSha256;
    private long lastSyncEpochMs;
    private String contentEtagFa;
    private String contentEtagEn;
    private String subscribedCohortTopic;

    // Phase 3: Social Media Guard & Opt-In Local DNS VPN
    private boolean igBlockReels;
    private boolean igBlockExplore;
    private boolean igKeywordGuard;
    private boolean igDoomscrollEnabled;
    private int igDoomscrollMinutes;
    private boolean tgKeywordGuard;
    private boolean localVpnEnabled;
    private boolean vpnSafeSearchEnabled;

    private volatile boolean baseSuperseded = false;

    private final HashSet<String> baseDomains = new HashSet<>();
    private final HashSet<String> baseKeywords = new HashSet<>();
    private final HashSet<String> customDomains = new HashSet<>();
    private final HashSet<String> customKeywords = new HashSet<>();
    private final Map<String, Integer> dailyBlockedCounts = new HashMap<>();

    public static final class DailyBlockedCount {
        public final String date;
        public final int count;

        public DailyBlockedCount(String date, int count) {
            this.date = date;
            this.count = count;
        }
    }

    public static final class BlocklistStats {
        public final int domainCount;
        public final int keywordCount;

        public BlocklistStats(int domainCount, int keywordCount) {
            this.domainCount = domainCount;
            this.keywordCount = keywordCount;
        }
    }

    public static final class SocialAndVpnConfig {
        public final boolean igBlockReels;
        public final boolean igBlockExplore;
        public final boolean igKeywordGuard;
        public final boolean igDoomscrollEnabled;
        public final int igDoomscrollMinutes;
        public final boolean tgKeywordGuard;
        public final boolean localVpnEnabled;
        public final boolean vpnSafeSearchEnabled;

        public SocialAndVpnConfig(
                boolean igBlockReels,
                boolean igBlockExplore,
                boolean igKeywordGuard,
                boolean igDoomscrollEnabled,
                int igDoomscrollMinutes,
                boolean tgKeywordGuard,
                boolean localVpnEnabled,
                boolean vpnSafeSearchEnabled
        ) {
            this.igBlockReels = igBlockReels;
            this.igBlockExplore = igBlockExplore;
            this.igKeywordGuard = igKeywordGuard;
            this.igDoomscrollEnabled = igDoomscrollEnabled;
            this.igDoomscrollMinutes = igDoomscrollMinutes;
            this.tgKeywordGuard = tgKeywordGuard;
            this.localVpnEnabled = localVpnEnabled;
            this.vpnSafeSearchEnabled = vpnSafeSearchEnabled;
        }
    }

    public static BlockerStorage getInstance(Context context) {
        if (instance == null) {
            synchronized (BlockerStorage.class) {
                if (instance == null) {
                    Context appCtx = context.getApplicationContext();
                    SharedPreferences sp = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                    AssetManager assets = appCtx.getAssets();
                    SeedSource assetSource = new SeedSource() {
                        @Override
                        public InputStream openGzipDomains() throws IOException {
                            try {
                                return assets.open(ASSET_SEED_DOMAINS_GZ);
                            } catch (IOException notFound) {
                                // AAPT2 automatically unwraps *.gz assets inside APKs and drops the .gz suffix.
                                return assets.open(ASSET_SEED_DOMAINS_PLAIN);
                            }
                        }

                        @Override
                        public InputStream openKeywords() throws IOException {
                            return assets.open(ASSET_SEED_KEYWORDS);
                        }
                    };
                    instance = new BlockerStorage(
                            sp,
                            Clock.systemDefaultZone(),
                            SystemClock::elapsedRealtime,
                            assetSource,
                            appCtx.getFilesDir()
                    );
                }
            }
        }
        return instance;
    }

    public BlockerStorage(SharedPreferences prefs) {
        this(prefs, Clock.systemDefaultZone(), System::currentTimeMillis, null, null);
    }

    public BlockerStorage(SharedPreferences prefs, Clock clock) {
        this(prefs, clock, () -> 0L, null, null);
    }

    public BlockerStorage(SharedPreferences prefs, Clock clock, SeedSource seedSource) {
        this(prefs, clock, () -> 0L, seedSource, null);
    }

    public BlockerStorage(
            SharedPreferences prefs,
            Clock clock,
            MonotonicClock monotonicClock,
            SeedSource seedSource,
            File cacheDir
    ) {
        this.prefs = prefs;
        this.clock = clock;
        this.monotonicClock = monotonicClock != null ? monotonicClock : () -> 0L;
        this.cacheDir = cacheDir;
        loadPreferencesState();
        if (seedSource != null || (cacheDir != null && new File(cacheDir, FILE_SYNCED_DOMAINS_GZ).isFile())) {
            loadBaseSeedAsync(seedSource);
        } else {
            baseLoadLatch.countDown();
        }
    }

    private void loadPreferencesState() {
        rwLock.writeLock().lock();
        try {
            this.protectionActive = prefs.getBoolean(KEY_PROTECTION_ACTIVE, false);
            this.lockMode = sanitizeLockMode(prefs.getString(KEY_LOCK_MODE, LOCK_MODE_NONE));
            this.lockUntilEpochMs = Math.max(0L, prefs.getLong(KEY_LOCK_UNTIL_EPOCH_MS, 0L));
            this.randomTextLength = clampRandomTextLength(
                    prefs.getInt(KEY_RANDOM_TEXT_LENGTH, DEFAULT_RANDOM_TEXT_LENGTH));
            this.blockIncognito = prefs.getBoolean(KEY_BLOCK_INCOGNITO, true);
            this.blockedAttemptsCount = Math.max(0, prefs.getInt(KEY_BLOCKED_ATTEMPTS_COUNT, 0));
            this.lockBypassAttemptsCount = Math.max(0, prefs.getInt(KEY_LOCK_BYPASS_ATTEMPTS_COUNT, 0));
            this.blocklistVersion = prefs.getString(KEY_BLOCKLIST_VERSION, "custom-v1");
            this.baseBlocklistVersion = prefs.getString(KEY_BASE_BLOCKLIST_VERSION, "bundled-seed-v1");
            this.pendingAction = sanitizePendingAction(prefs.getString(KEY_PENDING_ACTION, null));
            this.stealthAlias = sanitizeStealthAlias(prefs.getString(KEY_STEALTH_ALIAS, ALIAS_DEFAULT));
            this.biometricLockEnabled = prefs.getBoolean(KEY_BIOMETRIC_LOCK_ENABLED, false);
            this.timeAnchorUtcMs = Math.max(0L, prefs.getLong(KEY_TIME_ANCHOR_UTC_MS, 0L));
            this.timeAnchorElapsedMs = Math.max(0L, prefs.getLong(KEY_TIME_ANCHOR_ELAPSED_MS, 0L));
            this.apiBaseUrl = nonEmptyOrDefault(prefs.getString(KEY_API_BASE_URL, null), DEFAULT_API_BASE_URL);
            this.configuredApiBaseUrl = prefs.getString(KEY_CONFIGURED_API_BASE_URL, null);
            this.fallbackDiscoveryUrl = nonEmptyOrDefault(
                    prefs.getString(KEY_FALLBACK_DISCOVERY_URL, null),
                    DEFAULT_FALLBACK_DISCOVERY_URL
            );
            this.mirrorBlocklistUrl = sanitizeNullableString(prefs.getString(KEY_MIRROR_BLOCKLIST_URL, null));
            this.mirrorContentBaseUrl = sanitizeNullableString(prefs.getString(KEY_MIRROR_CONTENT_BASE_URL, null));
            this.primaryFailCount = Math.max(0, prefs.getInt(KEY_PRIMARY_FAIL_COUNT, 0));
            this.blocklistEtag = sanitizeNullableString(prefs.getString(KEY_BLOCKLIST_ETAG, null));
            this.blocklistSha256 = sanitizeNullableString(prefs.getString(KEY_BLOCKLIST_SHA256, null));
            this.lastSyncEpochMs = Math.max(0L, prefs.getLong(KEY_LAST_SYNC_EPOCH_MS, 0L));
            this.contentEtagFa = sanitizeNullableString(prefs.getString(KEY_CONTENT_ETAG_FA, null));
            this.contentEtagEn = sanitizeNullableString(prefs.getString(KEY_CONTENT_ETAG_EN, null));
            this.subscribedCohortTopic = sanitizeNullableString(
                    prefs.getString(KEY_SUBSCRIBED_COHORT_TOPIC, null)
            );

            // Phase 3 defaults: Local DNS VPN strictly OFF by default; Reels/Explore/Doomscroll opt-in;
            // caption/channel keyword filtering & SafeSearch ready when enabled.
            this.igBlockReels = prefs.getBoolean(KEY_IG_BLOCK_REELS, false);
            this.igBlockExplore = prefs.getBoolean(KEY_IG_BLOCK_EXPLORE, false);
            this.igKeywordGuard = prefs.getBoolean(KEY_IG_KEYWORD_GUARD, true);
            this.igDoomscrollEnabled = prefs.getBoolean(KEY_IG_DOOMSCROLL_ENABLED, false);
            this.igDoomscrollMinutes = clampDoomscrollMinutes(
                    prefs.getInt(KEY_IG_DOOMSCROLL_MINUTES, DEFAULT_DOOMSCROLL_MINUTES)
            );
            this.tgKeywordGuard = prefs.getBoolean(KEY_TG_KEYWORD_GUARD, true);
            this.localVpnEnabled = prefs.getBoolean(KEY_LOCAL_VPN_ENABLED, false);
            this.vpnSafeSearchEnabled = prefs.getBoolean(KEY_VPN_SAFE_SEARCH_ENABLED, true);

            this.customDomains.clear();
            Set<String> storedDomains = prefs.getStringSet(KEY_CUSTOM_DOMAINS, null);
            if (storedDomains != null) {
                for (String domain : storedDomains) {
                    String normalized = normalizeDomain(domain);
                    if (normalized != null) {
                        this.customDomains.add(normalized);
                    }
                }
            }

            this.customKeywords.clear();
            Set<String> storedKeywords = prefs.getStringSet(KEY_CUSTOM_KEYWORDS, null);
            if (storedKeywords != null) {
                for (String keyword : storedKeywords) {
                    String normalized = normalizeKeyword(keyword);
                    if (normalized != null) {
                        this.customKeywords.add(normalized);
                    }
                }
            }

            this.dailyBlockedCounts.clear();
            String rawDaily = prefs.getString(KEY_DAILY_BLOCKED_COUNTS, "");
            parseDailyCounts(rawDaily, this.dailyBlockedCounts);
            if (pruneDailyCountsLocked(today())) {
                prefs.edit()
                        .putString(KEY_DAILY_BLOCKED_COUNTS, serializeDailyCounts(this.dailyBlockedCounts))
                        .apply();
            }
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    private void loadBaseSeedAsync(SeedSource seedSource) {
        SEED_EXECUTOR.execute(() -> {
            try {
                HashSet<String> loadedDomains = new HashSet<>(65536);
                HashSet<String> loadedKeywords = new HashSet<>(64);
                boolean loadedFromSyncedCache = false;

                if (cacheDir != null) {
                    File syncedDomains = new File(cacheDir, FILE_SYNCED_DOMAINS_GZ);
                    if (syncedDomains.isFile() && syncedDomains.length() > 0L) {
                        try (InputStream raw = new FileInputStream(syncedDomains);
                             InputStream decoded = wrapGzipIfDetected(raw);
                             BufferedReader reader = new BufferedReader(
                                     new InputStreamReader(decoded, StandardCharsets.UTF_8), 16384)) {
                            readDomainLines(reader, loadedDomains);
                            if (!loadedDomains.isEmpty()) {
                                loadedFromSyncedCache = true;
                            }
                        } catch (IOException ignored) {
                            loadedDomains.clear();
                        }
                    }

                    if (loadedFromSyncedCache) {
                        File syncedKeywords = new File(cacheDir, FILE_SYNCED_KEYWORDS);
                        if (syncedKeywords.isFile() && syncedKeywords.length() > 0L) {
                            try (BufferedReader reader = new BufferedReader(
                                    new InputStreamReader(new FileInputStream(syncedKeywords), StandardCharsets.UTF_8),
                                    4096)) {
                                readKeywordLines(reader, loadedKeywords);
                            } catch (IOException ignored) {
                                // Fall through with empty synced keywords; seed fallback below fills if needed.
                            }
                        }
                    }
                }

                if (!loadedFromSyncedCache && seedSource != null) {
                    try (InputStream raw = seedSource.openGzipDomains()) {
                        if (raw != null) {
                            try (InputStream decoded = wrapGzipIfDetected(raw);
                                 BufferedReader reader = new BufferedReader(
                                         new InputStreamReader(decoded, StandardCharsets.UTF_8), 16384)) {
                                readDomainLines(reader, loadedDomains);
                            }
                        }
                    } catch (IOException ignored) {
                        // Gracefully degrade if seed domains asset is missing or unreadable.
                    }
                }

                if (loadedKeywords.isEmpty() && seedSource != null) {
                    try (InputStream raw = seedSource.openKeywords()) {
                        if (raw != null) {
                            try (BufferedReader reader = new BufferedReader(
                                    new InputStreamReader(raw, StandardCharsets.UTF_8), 4096)) {
                                readKeywordLines(reader, loadedKeywords);
                            }
                        }
                    } catch (IOException ignored) {
                        // Gracefully degrade if seed keywords asset is missing or unreadable.
                    }
                }

                if (!baseSuperseded) {
                    rwLock.writeLock().lock();
                    try {
                        if (!baseSuperseded) {
                            this.baseDomains.clear();
                            this.baseDomains.addAll(loadedDomains);
                            this.baseKeywords.clear();
                            this.baseKeywords.addAll(loadedKeywords);
                        }
                    } finally {
                        rwLock.writeLock().unlock();
                    }
                }
            } finally {
                baseLoadLatch.countDown();
            }
        });
    }

    /**
     * Waits up to {@code timeoutMs} for the background base seed asset loader to finish.
     * Safe to invoke from Capacitor's background plugin thread or JUnit tests; never call
     * from the Android main UI / AccessibilityService thread.
     */
    public boolean awaitBaseLoaded(long timeoutMs) {
        try {
            return baseLoadLatch.await(Math.max(0L, timeoutMs), TimeUnit.MILLISECONDS);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    private static InputStream wrapGzipIfDetected(InputStream raw) throws IOException {
        java.io.BufferedInputStream buffered = new java.io.BufferedInputStream(raw, 16384);
        buffered.mark(2);
        int b1 = buffered.read();
        int b2 = buffered.read();
        buffered.reset();
        if (b1 == 0x1F && b2 == 0x8B) {
            return new GZIPInputStream(buffered, 16384);
        }
        return buffered;
    }

    private static void readDomainLines(BufferedReader reader, HashSet<String> target) throws IOException {
        String line;
        while ((line = reader.readLine()) != null) {
            if (line.isEmpty() || line.charAt(0) == '#') {
                continue;
            }
            String normalized = normalizeDomain(line);
            if (normalized != null) {
                target.add(normalized);
            }
        }
    }

    private static void readKeywordLines(BufferedReader reader, HashSet<String> target) throws IOException {
        String line;
        while ((line = reader.readLine()) != null) {
            if (line.isEmpty() || line.charAt(0) == '#') {
                continue;
            }
            String normalized = normalizeKeyword(line);
            if (normalized != null) {
                target.add(normalized);
            }
        }
    }

    // -------------------------------------------------------------------------
    // Protection & Lock State
    // -------------------------------------------------------------------------

    public boolean isProtectionActive() {
        rwLock.readLock().lock();
        try {
            return protectionActive;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public void setProtectionActive(boolean active) {
        rwLock.writeLock().lock();
        try {
            this.protectionActive = active;
            prefs.edit().putBoolean(KEY_PROTECTION_ACTIVE, active).apply();
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public String getLockMode() {
        rwLock.readLock().lock();
        try {
            return lockMode;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public long getLockUntilEpochMs() {
        rwLock.readLock().lock();
        try {
            return lockUntilEpochMs;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public int getRandomTextLength() {
        rwLock.readLock().lock();
        try {
            return randomTextLength;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public void setLockConfig(String mode, Integer textLength, Long untilEpochMs) {
        String sanitizedMode = sanitizeLockMode(mode);
        rwLock.writeLock().lock();
        try {
            this.lockMode = sanitizedMode;
            if (textLength != null) {
                this.randomTextLength = clampRandomTextLength(textLength);
            }
            if (LOCK_MODE_NONE.equals(sanitizedMode)) {
                this.lockUntilEpochMs = untilEpochMs != null ? Math.max(0L, untilEpochMs) : 0L;
            } else if (untilEpochMs != null) {
                this.lockUntilEpochMs = Math.max(0L, untilEpochMs);
            } else if (!LOCK_MODE_TIME_LOCK.equals(sanitizedMode)) {
                this.lockUntilEpochMs = 0L;
            }
            prefs.edit()
                    .putString(KEY_LOCK_MODE, this.lockMode)
                    .putInt(KEY_RANDOM_TEXT_LENGTH, this.randomTextLength)
                    .putLong(KEY_LOCK_UNTIL_EPOCH_MS, this.lockUntilEpochMs)
                    .apply();
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public boolean requestCooldownUnlock(long unlockAtEpochMs) {
        rwLock.writeLock().lock();
        try {
            if (!LOCK_MODE_COOLDOWN.equals(this.lockMode)) {
                return false;
            }
            this.lockUntilEpochMs = Math.max(0L, unlockAtEpochMs);
            prefs.edit().putLong(KEY_LOCK_UNTIL_EPOCH_MS, this.lockUntilEpochMs).apply();
            return true;
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public boolean cancelCooldownUnlock() {
        rwLock.writeLock().lock();
        try {
            if (!LOCK_MODE_COOLDOWN.equals(this.lockMode)) {
                return false;
            }
            this.lockUntilEpochMs = 0L;
            prefs.edit().putLong(KEY_LOCK_UNTIL_EPOCH_MS, 0L).apply();
            return true;
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public void clearLock() {
        rwLock.writeLock().lock();
        try {
            this.lockMode = LOCK_MODE_NONE;
            this.lockUntilEpochMs = 0L;
            prefs.edit()
                    .putString(KEY_LOCK_MODE, LOCK_MODE_NONE)
                    .putLong(KEY_LOCK_UNTIL_EPOCH_MS, 0L)
                    .apply();
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    // -------------------------------------------------------------------------
    // Authoritative Monotonic Time Anchor (Anti-Clock-Tamper for Time/Cooldown Lock)
    // -------------------------------------------------------------------------

    public void recordAuthoritativeTime(long authoritativeUtcMs) {
        recordAuthoritativeTime(authoritativeUtcMs, monotonicClock.elapsedRealtimeMs());
    }

    public void recordAuthoritativeTime(long authoritativeUtcMs, long elapsedRealtimeMs) {
        if (authoritativeUtcMs <= 0L) {
            return;
        }
        long safeElapsed = Math.max(0L, elapsedRealtimeMs);
        rwLock.writeLock().lock();
        try {
            this.timeAnchorUtcMs = authoritativeUtcMs;
            this.timeAnchorElapsedMs = safeElapsed;
            prefs.edit()
                    .putLong(KEY_TIME_ANCHOR_UTC_MS, authoritativeUtcMs)
                    .putLong(KEY_TIME_ANCHOR_ELAPSED_MS, safeElapsed)
                    .apply();
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public long getEffectiveNowEpochMs() {
        return getEffectiveNowEpochMs(clock.millis(), monotonicClock.elapsedRealtimeMs());
    }

    /**
     * Computes tamper-resistant current UTC epoch milliseconds using the paired
     * {@code (authoritativeUtcMs, SystemClock.elapsedRealtime())} anchor.
     *
     * <p>Within the same boot ({@code elapsedNowMs >= timeAnchorElapsedMs}), the monotonic
     * anchor drives elapsed time independently of Android's system wall clock so neither
     * rolling the clock backward nor jumping it forward offline can defeat Strict Time Lock
     * or 24-hour Cooldown. Across a reboot ({@code elapsedNowMs < timeAnchorElapsedMs}),
     * time never moves behind the last authoritative server timestamp until re-synced online.
     */
    public long getEffectiveNowEpochMs(long wallNowMs, long elapsedNowMs) {
        rwLock.readLock().lock();
        try {
            if (timeAnchorUtcMs <= 0L) {
                return wallNowMs;
            }
            if (elapsedNowMs >= timeAnchorElapsedMs) {
                return timeAnchorUtcMs + (elapsedNowMs - timeAnchorElapsedMs);
            }
            return Math.max(wallNowMs, timeAnchorUtcMs);
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public boolean isLockEngaged() {
        return isLockEngaged(getEffectiveNowEpochMs());
    }

    public boolean isLockEngaged(long nowEpochMs) {
        rwLock.readLock().lock();
        try {
            if (LOCK_MODE_TIME_LOCK.equals(lockMode)) {
                return lockUntilEpochMs > 0L && nowEpochMs < lockUntilEpochMs;
            }
            if (LOCK_MODE_COOLDOWN.equals(lockMode)) {
                return lockUntilEpochMs <= 0L || nowEpochMs < lockUntilEpochMs;
            }
            if (!LOCK_MODE_NONE.equals(lockMode)) {
                return true;
            }
            return lockUntilEpochMs > 0L && nowEpochMs < lockUntilEpochMs;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public boolean isAntiTamperActive() {
        return isAntiTamperActive(getEffectiveNowEpochMs());
    }

    public boolean isAntiTamperActive(long nowEpochMs) {
        rwLock.readLock().lock();
        try {
            if (!protectionActive) {
                return false;
            }
            if (LOCK_MODE_TIME_LOCK.equals(lockMode)) {
                return lockUntilEpochMs > 0L && nowEpochMs < lockUntilEpochMs;
            }
            if (LOCK_MODE_COOLDOWN.equals(lockMode)) {
                return lockUntilEpochMs <= 0L || nowEpochMs < lockUntilEpochMs;
            }
            if (!LOCK_MODE_NONE.equals(lockMode)) {
                return true;
            }
            return lockUntilEpochMs > 0L && nowEpochMs < lockUntilEpochMs;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public boolean isBiometricLockEnabled() {
        rwLock.readLock().lock();
        try {
            return biometricLockEnabled;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public void setBiometricLockEnabled(boolean enabled) {
        rwLock.writeLock().lock();
        try {
            this.biometricLockEnabled = enabled;
            prefs.edit().putBoolean(KEY_BIOMETRIC_LOCK_ENABLED, enabled).apply();
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public boolean isBlockIncognito() {
        rwLock.readLock().lock();
        try {
            return blockIncognito;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public void setBlockIncognito(boolean enabled) {
        rwLock.writeLock().lock();
        try {
            this.blockIncognito = enabled;
            prefs.edit().putBoolean(KEY_BLOCK_INCOGNITO, enabled).apply();
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public String getStealthAlias() {
        rwLock.readLock().lock();
        try {
            return stealthAlias;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public void setStealthAlias(String alias) {
        String sanitized = sanitizeStealthAlias(alias);
        rwLock.writeLock().lock();
        try {
            this.stealthAlias = sanitized;
            prefs.edit().putString(KEY_STEALTH_ALIAS, sanitized).apply();
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public String getBlocklistVersion() {
        rwLock.readLock().lock();
        try {
            return blocklistVersion;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public String getBaseBlocklistVersion() {
        rwLock.readLock().lock();
        try {
            return baseBlocklistVersion;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    // -------------------------------------------------------------------------
    // Phase 3: Social Media Guard & Opt-In Local DNS VPN Settings
    // -------------------------------------------------------------------------

    public SocialAndVpnConfig getSocialAndVpnConfig() {
        rwLock.readLock().lock();
        try {
            return new SocialAndVpnConfig(
                    igBlockReels,
                    igBlockExplore,
                    igKeywordGuard,
                    igDoomscrollEnabled,
                    igDoomscrollMinutes,
                    tgKeywordGuard,
                    localVpnEnabled,
                    vpnSafeSearchEnabled
            );
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public SocialAndVpnConfig setSocialGuardConfig(
            Boolean igBlockReels,
            Boolean igBlockExplore,
            Boolean igKeywordGuard,
            Boolean igDoomscrollEnabled,
            Integer igDoomscrollMinutes,
            Boolean tgKeywordGuard
    ) {
        rwLock.writeLock().lock();
        try {
            SharedPreferences.Editor editor = prefs.edit();
            if (igBlockReels != null) {
                this.igBlockReels = igBlockReels;
                editor.putBoolean(KEY_IG_BLOCK_REELS, this.igBlockReels);
            }
            if (igBlockExplore != null) {
                this.igBlockExplore = igBlockExplore;
                editor.putBoolean(KEY_IG_BLOCK_EXPLORE, this.igBlockExplore);
            }
            if (igKeywordGuard != null) {
                this.igKeywordGuard = igKeywordGuard;
                editor.putBoolean(KEY_IG_KEYWORD_GUARD, this.igKeywordGuard);
            }
            if (igDoomscrollEnabled != null) {
                this.igDoomscrollEnabled = igDoomscrollEnabled;
                editor.putBoolean(KEY_IG_DOOMSCROLL_ENABLED, this.igDoomscrollEnabled);
            }
            if (igDoomscrollMinutes != null) {
                this.igDoomscrollMinutes = clampDoomscrollMinutes(igDoomscrollMinutes);
                editor.putInt(KEY_IG_DOOMSCROLL_MINUTES, this.igDoomscrollMinutes);
            }
            if (tgKeywordGuard != null) {
                this.tgKeywordGuard = tgKeywordGuard;
                editor.putBoolean(KEY_TG_KEYWORD_GUARD, this.tgKeywordGuard);
            }
            editor.apply();
            return new SocialAndVpnConfig(
                    this.igBlockReels,
                    this.igBlockExplore,
                    this.igKeywordGuard,
                    this.igDoomscrollEnabled,
                    this.igDoomscrollMinutes,
                    this.tgKeywordGuard,
                    this.localVpnEnabled,
                    this.vpnSafeSearchEnabled
            );
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public boolean isLocalVpnEnabled() {
        rwLock.readLock().lock();
        try {
            return localVpnEnabled;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public void setLocalVpnEnabled(boolean enabled) {
        rwLock.writeLock().lock();
        try {
            this.localVpnEnabled = enabled;
            prefs.edit().putBoolean(KEY_LOCAL_VPN_ENABLED, enabled).apply();
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public boolean isVpnSafeSearchEnabled() {
        rwLock.readLock().lock();
        try {
            return vpnSafeSearchEnabled;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public void setVpnSafeSearchEnabled(boolean enabled) {
        rwLock.writeLock().lock();
        try {
            this.vpnSafeSearchEnabled = enabled;
            prefs.edit().putBoolean(KEY_VPN_SAFE_SEARCH_ENABLED, enabled).apply();
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public static int clampDoomscrollMinutes(int minutes) {
        if (minutes < MIN_DOOMSCROLL_MINUTES) {
            return MIN_DOOMSCROLL_MINUTES;
        }
        if (minutes > MAX_DOOMSCROLL_MINUTES) {
            return MAX_DOOMSCROLL_MINUTES;
        }
        return minutes;
    }

    // -------------------------------------------------------------------------
    // Sync Metadata, Endpoint Failover & Offline Content Cache
    // -------------------------------------------------------------------------

    public String getActiveApiBaseUrl() {
        rwLock.readLock().lock();
        try {
            return apiBaseUrl;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public String getFallbackDiscoveryUrl() {
        rwLock.readLock().lock();
        try {
            return fallbackDiscoveryUrl;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public String getMirrorBlocklistUrl() {
        rwLock.readLock().lock();
        try {
            return mirrorBlocklistUrl;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public String getMirrorContentBaseUrl() {
        rwLock.readLock().lock();
        try {
            return mirrorContentBaseUrl;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public String getBlocklistEtag() {
        rwLock.readLock().lock();
        try {
            return blocklistEtag;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public String getBlocklistSha256() {
        rwLock.readLock().lock();
        try {
            return blocklistSha256;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public long getLastSyncEpochMs() {
        rwLock.readLock().lock();
        try {
            return lastSyncEpochMs;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public int getPrimaryFailCount() {
        rwLock.readLock().lock();
        try {
            return primaryFailCount;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public int incrementPrimaryFailCount() {
        rwLock.writeLock().lock();
        try {
            this.primaryFailCount++;
            prefs.edit().putInt(KEY_PRIMARY_FAIL_COUNT, this.primaryFailCount).apply();
            return this.primaryFailCount;
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public void resetPrimaryFailCount() {
        rwLock.writeLock().lock();
        try {
            if (this.primaryFailCount != 0) {
                this.primaryFailCount = 0;
                prefs.edit().putInt(KEY_PRIMARY_FAIL_COUNT, 0).apply();
            }
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public void configureEndpoints(
            String rawApiBaseUrl,
            String rawFallbackDiscoveryUrl,
            boolean allowDebugCleartextLocal
    ) {
        String validApi = EndpointDiscoveryValidator.validateConfiguredApiBaseUrl(
                rawApiBaseUrl, allowDebugCleartextLocal
        );
        String validFallback = EndpointDiscoveryValidator.validateHttpsUrl(rawFallbackDiscoveryUrl, false);

        rwLock.writeLock().lock();
        try {
            SharedPreferences.Editor editor = prefs.edit();
            boolean changed = false;
            if (validApi != null && !validApi.equals(this.configuredApiBaseUrl)) {
                this.configuredApiBaseUrl = validApi;
                this.apiBaseUrl = validApi;
                this.primaryFailCount = 0;
                editor.putString(KEY_CONFIGURED_API_BASE_URL, validApi);
                editor.putString(KEY_API_BASE_URL, validApi);
                editor.putInt(KEY_PRIMARY_FAIL_COUNT, 0);
                changed = true;
            }
            if (validFallback != null && !validFallback.equals(this.fallbackDiscoveryUrl)) {
                this.fallbackDiscoveryUrl = validFallback;
                editor.putString(KEY_FALLBACK_DISCOVERY_URL, validFallback);
                changed = true;
            }
            if (changed) {
                editor.apply();
            }
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public void applyDiscoveryEndpoints(EndpointDiscoveryValidator.DiscoveryEndpoints endpoints) {
        if (endpoints == null) {
            return;
        }
        rwLock.writeLock().lock();
        try {
            this.apiBaseUrl = endpoints.primaryApiBaseUrl;
            this.mirrorBlocklistUrl = endpoints.mirrorBlocklistUrl;
            this.mirrorContentBaseUrl = endpoints.mirrorContentBaseUrl;
            this.primaryFailCount = 0;
            prefs.edit()
                    .putString(KEY_API_BASE_URL, this.apiBaseUrl)
                    .putString(KEY_MIRROR_BLOCKLIST_URL, this.mirrorBlocklistUrl)
                    .putString(KEY_MIRROR_CONTENT_BASE_URL, this.mirrorContentBaseUrl)
                    .putInt(KEY_PRIMARY_FAIL_COUNT, 0)
                    .apply();
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public void markSyncNotModified(long syncEpochMs) {
        rwLock.writeLock().lock();
        try {
            this.lastSyncEpochMs = Math.max(0L, syncEpochMs);
            this.primaryFailCount = 0;
            prefs.edit()
                    .putLong(KEY_LAST_SYNC_EPOCH_MS, this.lastSyncEpochMs)
                    .putInt(KEY_PRIMARY_FAIL_COUNT, 0)
                    .apply();
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public BlocklistStats persistSyncedBaseBlocklist(
            Collection<String> domains,
            Collection<String> keywords,
            String version,
            String etag,
            String sha256,
            long syncEpochMs
    ) {
        HashSet<String> normalizedDomains = new HashSet<>(domains == null ? 16 : domains.size());
        if (domains != null) {
            for (String raw : domains) {
                String domain = normalizeDomain(raw);
                if (domain != null) {
                    normalizedDomains.add(domain);
                }
            }
        }

        HashSet<String> normalizedKeywords = new HashSet<>(keywords == null ? 16 : keywords.size());
        if (keywords != null) {
            for (String raw : keywords) {
                String keyword = normalizeKeyword(raw);
                if (keyword != null) {
                    normalizedKeywords.add(keyword);
                }
            }
        }

        // Write synced base files atomically before swapping in-memory sets.
        if (cacheDir != null && !normalizedDomains.isEmpty()) {
            writeGzipLinesAtomically(new File(cacheDir, FILE_SYNCED_DOMAINS_GZ), normalizedDomains);
            if (!normalizedKeywords.isEmpty()) {
                writePlainLinesAtomically(new File(cacheDir, FILE_SYNCED_KEYWORDS), normalizedKeywords);
            }
        }

        rwLock.writeLock().lock();
        try {
            this.baseSuperseded = true;
            this.baseDomains.clear();
            this.baseDomains.addAll(normalizedDomains);

            if (!normalizedKeywords.isEmpty()) {
                this.baseKeywords.clear();
                this.baseKeywords.addAll(normalizedKeywords);
            }

            if (version != null && !version.trim().isEmpty()) {
                this.baseBlocklistVersion = version.trim();
            }
            this.blocklistEtag = sanitizeNullableString(etag);
            this.blocklistSha256 = sanitizeNullableString(sha256);
            this.lastSyncEpochMs = Math.max(0L, syncEpochMs);
            this.primaryFailCount = 0;

            SharedPreferences.Editor editor = prefs.edit()
                    .putString(KEY_BASE_BLOCKLIST_VERSION, this.baseBlocklistVersion)
                    .putLong(KEY_LAST_SYNC_EPOCH_MS, this.lastSyncEpochMs)
                    .putInt(KEY_PRIMARY_FAIL_COUNT, 0);
            if (this.blocklistEtag != null) {
                editor.putString(KEY_BLOCKLIST_ETAG, this.blocklistEtag);
            } else {
                editor.remove(KEY_BLOCKLIST_ETAG);
            }
            if (this.blocklistSha256 != null) {
                editor.putString(KEY_BLOCKLIST_SHA256, this.blocklistSha256);
            } else {
                editor.remove(KEY_BLOCKLIST_SHA256);
            }
            editor.apply();

            return new BlocklistStats(this.baseDomains.size(), this.baseKeywords.size());
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public String getSubscribedCohortTopic() {
        rwLock.readLock().lock();
        try {
            return subscribedCohortTopic;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public void setSubscribedCohortTopic(String topic) {
        String clean = sanitizeNullableString(topic);
        rwLock.writeLock().lock();
        try {
            this.subscribedCohortTopic = clean;
            SharedPreferences.Editor editor = prefs.edit();
            if (clean != null) {
                editor.putString(KEY_SUBSCRIBED_COHORT_TOPIC, clean);
            } else {
                editor.remove(KEY_SUBSCRIBED_COHORT_TOPIC);
            }
            editor.apply();
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public static boolean isValidCohortTopic(String topic) {
        if (topic == null || !topic.startsWith("cohort_")) {
            return false;
        }
        int suffixLen = topic.length() - 7;
        if (suffixLen < 2 || suffixLen > 48) {
            return false;
        }
        for (int i = 7; i < topic.length(); i++) {
            char c = topic.charAt(i);
            boolean ok = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_';
            if (!ok) {
                return false;
            }
        }
        return true;
    }

    public String getContentEtag(String lang) {
        boolean isEn = "en".equalsIgnoreCase(lang);
        rwLock.readLock().lock();
        try {
            return isEn ? contentEtagEn : contentEtagFa;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public void saveCachedContentBundle(String lang, String rawJson, String etag) {
        if (rawJson == null || rawJson.isEmpty()) {
            return;
        }
        boolean isEn = "en".equalsIgnoreCase(lang);
        if (cacheDir != null) {
            File target = new File(cacheDir, isEn ? FILE_CONTENT_EN : FILE_CONTENT_FA);
            writeStringAtomically(target, rawJson);
        }
        String cleanEtag = sanitizeNullableString(etag);
        rwLock.writeLock().lock();
        try {
            if (isEn) {
                this.contentEtagEn = cleanEtag;
            } else {
                this.contentEtagFa = cleanEtag;
            }
            String key = isEn ? KEY_CONTENT_ETAG_EN : KEY_CONTENT_ETAG_FA;
            SharedPreferences.Editor editor = prefs.edit();
            if (cleanEtag != null) {
                editor.putString(key, cleanEtag);
            } else {
                editor.remove(key);
            }
            editor.apply();
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public String getCachedContentBundle(String lang) {
        if (cacheDir == null) {
            return null;
        }
        boolean isEn = "en".equalsIgnoreCase(lang);
        File target = new File(cacheDir, isEn ? FILE_CONTENT_EN : FILE_CONTENT_FA);
        if (!target.isFile() || target.length() <= 0L) {
            return null;
        }
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(new FileInputStream(target), StandardCharsets.UTF_8), 8192)) {
            StringBuilder sb = new StringBuilder((int) Math.min(target.length(), 262_144L));
            char[] buf = new char[4096];
            int n;
            while ((n = reader.read(buf)) != -1) {
                sb.append(buf, 0, n);
            }
            return sb.toString();
        } catch (IOException ignored) {
            return null;
        }
    }

    private static void writeGzipLinesAtomically(File target, Collection<String> lines) {
        File tmp = new File(target.getParentFile(), target.getName() + ".tmp");
        try (BufferedWriter writer = new BufferedWriter(
                new OutputStreamWriter(
                        new GZIPOutputStream(new BufferedOutputStream(new FileOutputStream(tmp), 16384)),
                        StandardCharsets.UTF_8
                ), 16384)) {
            for (String line : lines) {
                writer.write(line);
                writer.newLine();
            }
        } catch (IOException ignored) {
            tmp.delete();
            return;
        }
        replaceFile(tmp, target);
    }

    private static void writePlainLinesAtomically(File target, Collection<String> lines) {
        File tmp = new File(target.getParentFile(), target.getName() + ".tmp");
        try (BufferedWriter writer = new BufferedWriter(
                new OutputStreamWriter(new FileOutputStream(tmp), StandardCharsets.UTF_8), 4096)) {
            for (String line : lines) {
                writer.write(line);
                writer.newLine();
            }
        } catch (IOException ignored) {
            tmp.delete();
            return;
        }
        replaceFile(tmp, target);
    }

    private static void writeStringAtomically(File target, String content) {
        File tmp = new File(target.getParentFile(), target.getName() + ".tmp");
        try (BufferedWriter writer = new BufferedWriter(
                new OutputStreamWriter(new FileOutputStream(tmp), StandardCharsets.UTF_8), 8192)) {
            writer.write(content);
        } catch (IOException ignored) {
            tmp.delete();
            return;
        }
        replaceFile(tmp, target);
    }

    private static void replaceFile(File tmp, File target) {
        if (!tmp.renameTo(target)) {
            if (target.exists() && target.delete()) {
                tmp.renameTo(target);
            } else {
                tmp.delete();
            }
        }
    }

    private static String nonEmptyOrDefault(String value, String fallback) {
        if (value == null || value.trim().isEmpty()) {
            return fallback;
        }
        return value.trim();
    }

    private static String sanitizeNullableString(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    // -------------------------------------------------------------------------
    // Ephemeral Pending Action (Overlay -> MainActivity Panic Routing)
    // -------------------------------------------------------------------------

    public void setPendingAction(String action) {
        String sanitized = sanitizePendingAction(action);
        rwLock.writeLock().lock();
        try {
            this.pendingAction = sanitized;
            SharedPreferences.Editor editor = prefs.edit();
            if (sanitized == null) {
                editor.remove(KEY_PENDING_ACTION);
            } else {
                editor.putString(KEY_PENDING_ACTION, sanitized);
            }
            editor.apply();
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public String peekPendingAction() {
        rwLock.readLock().lock();
        try {
            return pendingAction;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public String consumePendingAction() {
        rwLock.writeLock().lock();
        try {
            String current = this.pendingAction;
            this.pendingAction = null;
            prefs.edit().remove(KEY_PENDING_ACTION).apply();
            return current;
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    // -------------------------------------------------------------------------
    // Counters & Rolling 28-Day Map (Pruned Beyond 35 Days)
    // -------------------------------------------------------------------------

    public int getBlockedAttemptsCount() {
        rwLock.readLock().lock();
        try {
            return blockedAttemptsCount;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public int getLockBypassAttemptsCount() {
        rwLock.readLock().lock();
        try {
            return lockBypassAttemptsCount;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public int incrementBlockedAttempts() {
        return incrementBlockedAttemptsOn(today());
    }

    public int incrementBlockedAttemptsOn(LocalDate date) {
        rwLock.writeLock().lock();
        try {
            this.blockedAttemptsCount++;
            String dateKey = date.toString();
            Integer existing = this.dailyBlockedCounts.get(dateKey);
            this.dailyBlockedCounts.put(dateKey, existing == null ? 1 : existing + 1);
            pruneDailyCountsLocked(date);

            prefs.edit()
                    .putInt(KEY_BLOCKED_ATTEMPTS_COUNT, this.blockedAttemptsCount)
                    .putString(KEY_DAILY_BLOCKED_COUNTS, serializeDailyCounts(this.dailyBlockedCounts))
                    .apply();
            return this.blockedAttemptsCount;
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public int incrementLockBypassAttempts() {
        rwLock.writeLock().lock();
        try {
            this.lockBypassAttemptsCount++;
            prefs.edit().putInt(KEY_LOCK_BYPASS_ATTEMPTS_COUNT, this.lockBypassAttemptsCount).apply();
            return this.lockBypassAttemptsCount;
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public List<DailyBlockedCount> getDailyBlockedCounts() {
        return getDailyBlockedCounts(today());
    }

    public List<DailyBlockedCount> getDailyBlockedCounts(LocalDate referenceDate) {
        rwLock.readLock().lock();
        try {
            List<DailyBlockedCount> result = new ArrayList<>(DAILY_WINDOW_DAYS);
            LocalDate start = referenceDate.minusDays(DAILY_WINDOW_DAYS - 1L);
            for (int i = 0; i < DAILY_WINDOW_DAYS; i++) {
                LocalDate day = start.plusDays(i);
                String key = day.toString();
                Integer count = dailyBlockedCounts.get(key);
                result.add(new DailyBlockedCount(key, count == null ? 0 : count));
            }
            return result;
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public Map<String, Integer> getRetainedDailyCountsSnapshot() {
        rwLock.readLock().lock();
        try {
            return new HashMap<>(dailyBlockedCounts);
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public void pruneDailyCounts(LocalDate referenceDate) {
        rwLock.writeLock().lock();
        try {
            if (pruneDailyCountsLocked(referenceDate)) {
                prefs.edit()
                        .putString(KEY_DAILY_BLOCKED_COUNTS, serializeDailyCounts(this.dailyBlockedCounts))
                        .apply();
            }
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    private boolean pruneDailyCountsLocked(LocalDate referenceDate) {
        LocalDate cutoff = referenceDate.minusDays(DAILY_RETENTION_DAYS);
        boolean changed = false;
        Iterator<Map.Entry<String, Integer>> it = dailyBlockedCounts.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<String, Integer> entry = it.next();
            try {
                LocalDate entryDate = LocalDate.parse(entry.getKey());
                if (entryDate.isBefore(cutoff) || entry.getValue() == null || entry.getValue() <= 0) {
                    it.remove();
                    changed = true;
                }
            } catch (DateTimeParseException ex) {
                it.remove();
                changed = true;
            }
        }
        return changed;
    }

    // -------------------------------------------------------------------------
    // Independent Base & Custom Blocklists + O(1) Lookup
    // -------------------------------------------------------------------------

    /**
     * Replaces user-managed custom domains and keywords in {@link SharedPreferences}.
     * Never modifies or wipes the built-in {@code baseDomains} / {@code baseKeywords}.
     */
    public BlocklistStats updateBlocklist(
            Collection<String> domains,
            Collection<String> keywords,
            String version
    ) {
        HashSet<String> normalizedDomains = new HashSet<>();
        if (domains != null) {
            for (String raw : domains) {
                String domain = normalizeDomain(raw);
                if (domain != null) {
                    normalizedDomains.add(domain);
                }
            }
        }

        HashSet<String> normalizedKeywords = new HashSet<>();
        if (keywords != null) {
            for (String raw : keywords) {
                String keyword = normalizeKeyword(raw);
                if (keyword != null) {
                    normalizedKeywords.add(keyword);
                }
            }
        }

        rwLock.writeLock().lock();
        try {
            this.customDomains.clear();
            this.customDomains.addAll(normalizedDomains);

            this.customKeywords.clear();
            this.customKeywords.addAll(normalizedKeywords);

            if (version != null && !version.trim().isEmpty()) {
                this.blocklistVersion = version.trim();
            }

            prefs.edit()
                    .putStringSet(KEY_CUSTOM_DOMAINS, new HashSet<>(this.customDomains))
                    .putStringSet(KEY_CUSTOM_KEYWORDS, new HashSet<>(this.customKeywords))
                    .putString(KEY_BLOCKLIST_VERSION, this.blocklistVersion)
                    .apply();

            return new BlocklistStats(this.customDomains.size(), this.customKeywords.size());
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    /**
     * Replaces the in-memory base protection blocklist (used by Phase 2 backend sync
     * and tests) without disturbing user-managed custom rules.
     */
    public BlocklistStats updateBaseBlocklist(
            Collection<String> domains,
            Collection<String> keywords,
            String version
    ) {
        HashSet<String> normalizedDomains = new HashSet<>(domains == null ? 16 : domains.size());
        if (domains != null) {
            for (String raw : domains) {
                String domain = normalizeDomain(raw);
                if (domain != null) {
                    normalizedDomains.add(domain);
                }
            }
        }

        HashSet<String> normalizedKeywords = new HashSet<>(keywords == null ? 16 : keywords.size());
        if (keywords != null) {
            for (String raw : keywords) {
                String keyword = normalizeKeyword(raw);
                if (keyword != null) {
                    normalizedKeywords.add(keyword);
                }
            }
        }

        rwLock.writeLock().lock();
        try {
            this.baseSuperseded = true;
            this.baseDomains.clear();
            this.baseDomains.addAll(normalizedDomains);

            this.baseKeywords.clear();
            this.baseKeywords.addAll(normalizedKeywords);

            if (version != null && !version.trim().isEmpty()) {
                this.baseBlocklistVersion = version.trim();
                prefs.edit().putString(KEY_BASE_BLOCKLIST_VERSION, this.baseBlocklistVersion).apply();
            }

            return new BlocklistStats(this.baseDomains.size(), this.baseKeywords.size());
        } finally {
            rwLock.writeLock().unlock();
        }
    }

    public int getBaseDomainCount() {
        rwLock.readLock().lock();
        try {
            return baseDomains.size();
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public int getCustomDomainCount() {
        rwLock.readLock().lock();
        try {
            return customDomains.size();
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public int getBaseKeywordCount() {
        rwLock.readLock().lock();
        try {
            return baseKeywords.size();
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public int getCustomKeywordCount() {
        rwLock.readLock().lock();
        try {
            return customKeywords.size();
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public int getDomainCount() {
        rwLock.readLock().lock();
        try {
            return baseDomains.size() + customDomains.size();
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public int getKeywordCount() {
        rwLock.readLock().lock();
        try {
            return baseKeywords.size() + customKeywords.size();
        } finally {
            rwLock.readLock().unlock();
        }
    }

    /**
     * Checks whether a raw URL or hostname matches any domain or parent domain
     * (subdomains included) across BOTH {@code baseDomains} and {@code customDomains} in O(labels).
     */
    public boolean isDomainBlocked(String rawUrlOrHost) {
        String host = extractHost(rawUrlOrHost);
        if (host == null) {
            return false;
        }
        return isBlockedHostNormalized(host);
    }

    /**
     * Fast O(labels) host check used by {@code OptionalLocalVpnService} DNS queries and
     * social bio link checks. Normalizes trailing dots, uppercase letters, and leading {@code www.}
     * and checks BOTH {@code baseDomains} and {@code customDomains} (subdomains included).
     */
    public boolean isBlockedHost(String rawHost) {
        String host = normalizeDnsHost(rawHost);
        if (host == null) {
            return false;
        }
        return isBlockedHostNormalized(host);
    }

    private boolean isBlockedHostNormalized(String normalizedHost) {
        rwLock.readLock().lock();
        try {
            return containsHostOrParent(normalizedHost, baseDomains)
                    || containsHostOrParent(normalizedHost, customDomains);
        } finally {
            rwLock.readLock().unlock();
        }
    }

    public static String normalizeDnsHost(String rawHost) {
        if (rawHost == null) {
            return null;
        }
        String s = rawHost.trim().toLowerCase(Locale.ROOT);
        while (s.startsWith(".")) {
            s = s.substring(1);
        }
        while (s.endsWith(".")) {
            s = s.substring(0, s.length() - 1);
        }
        if (s.startsWith("www.")) {
            String stripped = s.substring(4);
            if (stripped.indexOf('.') > 0) {
                s = stripped;
            }
        }
        return isValidHostname(s) ? s : null;
    }

    private static boolean containsHostOrParent(String host, HashSet<String> set) {
        if (set.isEmpty()) {
            return false;
        }
        if (set.contains(host)) {
            return true;
        }
        int dotIndex = host.indexOf('.');
        while (dotIndex != -1) {
            String parent = host.substring(dotIndex + 1);
            if (parent.indexOf('.') == -1) {
                // Never match a bare TLD such as "com" or "org".
                break;
            }
            if (set.contains(parent)) {
                return true;
            }
            dotIndex = host.indexOf('.', dotIndex + 1);
        }
        return false;
    }

    /**
     * Checks whether normalized input text matches any lowercase keyword in either
     * {@code baseKeywords} or {@code customKeywords}.
     */
    public boolean isKeywordBlocked(String rawText) {
        if (rawText == null || rawText.isEmpty()) {
            return false;
        }
        String normalizedRaw = normalizeSearchText(rawText, false);
        if (normalizedRaw.isEmpty()) {
            return false;
        }
        String normalizedSeparated = normalizeSearchText(rawText, true);

        rwLock.readLock().lock();
        try {
            return containsKeyword(normalizedRaw, normalizedSeparated, baseKeywords)
                    || containsKeyword(normalizedRaw, normalizedSeparated, customKeywords);
        } finally {
            rwLock.readLock().unlock();
        }
    }

    private static boolean containsKeyword(
            String normalizedRaw,
            String normalizedSeparated,
            HashSet<String> set
    ) {
        if (set.isEmpty()) {
            return false;
        }
        for (String keyword : set) {
            // Short keywords (<= 4 chars like "xxx", "porn", "nsfw", "سکس") require token boundaries
            // so unrelated words or URL query hashes never trigger false positives.
            if (keyword.length() <= 4) {
                if (containsWholeToken(normalizedSeparated, keyword)) {
                    return true;
                }
            } else if (normalizedRaw.contains(keyword) || normalizedSeparated.contains(keyword)) {
                return true;
            }
        }
        return false;
    }

    private static boolean containsWholeToken(String haystack, String token) {
        int tokenLen = token.length();
        int hayLen = haystack.length();
        int idx = haystack.indexOf(token);
        while (idx >= 0) {
            boolean leftBoundary = (idx == 0) || !isWordChar(haystack.charAt(idx - 1));
            int afterIdx = idx + tokenLen;
            boolean rightBoundary = (afterIdx >= hayLen) || !isWordChar(haystack.charAt(afterIdx));
            if (leftBoundary && rightBoundary) {
                return true;
            }
            idx = haystack.indexOf(token, idx + 1);
        }
        return false;
    }

    private static boolean isWordChar(char c) {
        return Character.isLetterOrDigit(c);
    }

    public boolean matchesBlocklist(String rawUrlOrText) {
        return isDomainBlocked(rawUrlOrText) || isKeywordBlocked(rawUrlOrText);
    }

    // -------------------------------------------------------------------------
    // Static Normalization Utilities (Pure Java, Zero Android Runtime Stubs)
    // -------------------------------------------------------------------------

    public static String normalizeDomain(String raw) {
        return extractHost(raw);
    }

    public static String extractHost(String raw) {
        if (raw == null) {
            return null;
        }
        String s = raw.trim().toLowerCase(Locale.ROOT);
        if (s.isEmpty()) {
            return null;
        }

        for (int i = 0; i < s.length(); i++) {
            if (Character.isWhitespace(s.charAt(i))) {
                return null;
            }
        }

        int schemeIdx = s.indexOf("://");
        if (schemeIdx >= 0) {
            String scheme = s.substring(0, schemeIdx);
            if (!isValidScheme(scheme)) {
                return null;
            }
            s = s.substring(schemeIdx + 3);
        } else if (s.startsWith("//")) {
            s = s.substring(2);
        }

        int cut = firstDelimiterIndex(s);
        if (cut >= 0) {
            s = s.substring(0, cut);
        }

        int atIdx = s.lastIndexOf('@');
        if (atIdx >= 0) {
            s = s.substring(atIdx + 1);
        }

        if (s.startsWith("[")) {
            return null;
        }

        int colonIdx = s.indexOf(':');
        if (colonIdx >= 0) {
            s = s.substring(0, colonIdx);
        }

        while (s.startsWith(".")) {
            s = s.substring(1);
        }
        while (s.endsWith(".")) {
            s = s.substring(0, s.length() - 1);
        }

        if (s.startsWith("www.")) {
            String withoutWww = s.substring(4);
            if (withoutWww.indexOf('.') > 0) {
                s = withoutWww;
            }
        }

        if (!isValidHostname(s)) {
            return null;
        }
        return s;
    }

    public static String normalizeKeyword(String raw) {
        if (raw == null) {
            return null;
        }
        String folded = normalizeSearchText(raw, false);
        if (folded.length() < 2) {
            return null;
        }
        return folded;
    }

    public static String normalizeSearchText(String raw, boolean expandUrlSeparators) {
        if (raw == null || raw.isEmpty()) {
            return "";
        }
        String s = raw.toLowerCase(Locale.ROOT);
        if (expandUrlSeparators) {
            s = s.replace("%20", " ")
                    .replace('+', ' ')
                    .replace('-', ' ')
                    .replace('_', ' ')
                    .replace('/', ' ')
                    .replace('?', ' ')
                    .replace('&', ' ')
                    .replace('=', ' ')
                    .replace('.', ' ');
        }

        StringBuilder sb = new StringBuilder(s.length());
        boolean lastWasSpace = true;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\u064A' || c == '\u0649') {
                c = '\u06CC';
            } else if (c == '\u0643') {
                c = '\u06A9';
            } else if (c == '\u200C' || c == '\u200F' || c == '\u200E') {
                c = ' ';
            }

            if (Character.isWhitespace(c)) {
                if (!lastWasSpace) {
                    sb.append(' ');
                    lastWasSpace = true;
                }
            } else {
                sb.append(c);
                lastWasSpace = false;
            }
        }
        int len = sb.length();
        if (len > 0 && sb.charAt(len - 1) == ' ') {
            sb.setLength(len - 1);
        }
        return sb.toString();
    }

    public static boolean isValidLockMode(String mode) {
        return mode != null && VALID_LOCK_MODES.contains(mode);
    }

    public static boolean isValidStealthAlias(String alias) {
        return alias != null && VALID_STEALTH_ALIASES.contains(alias);
    }

    private static String sanitizeLockMode(String mode) {
        if (mode != null && VALID_LOCK_MODES.contains(mode)) {
            return mode;
        }
        return LOCK_MODE_NONE;
    }

    private static String sanitizeStealthAlias(String alias) {
        if (alias != null && VALID_STEALTH_ALIASES.contains(alias)) {
            return alias;
        }
        return ALIAS_DEFAULT;
    }

    private static String sanitizePendingAction(String action) {
        if (action == null) {
            return null;
        }
        String trimmed = action.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static int clampRandomTextLength(int length) {
        if (length < MIN_RANDOM_TEXT_LENGTH) {
            return MIN_RANDOM_TEXT_LENGTH;
        }
        if (length > MAX_RANDOM_TEXT_LENGTH) {
            return MAX_RANDOM_TEXT_LENGTH;
        }
        return length;
    }

    private LocalDate today() {
        return LocalDate.now(clock);
    }

    private static boolean isValidScheme(String scheme) {
        if (scheme.isEmpty()) {
            return false;
        }
        for (int i = 0; i < scheme.length(); i++) {
            char c = scheme.charAt(i);
            boolean ok = (c >= 'a' && c <= 'z')
                    || (i > 0 && ((c >= '0' && c <= '9') || c == '+' || c == '-' || c == '.'));
            if (!ok) {
                return false;
            }
        }
        return true;
    }

    private static int firstDelimiterIndex(String s) {
        int cut = -1;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '/' || c == '?' || c == '#') {
                cut = i;
                break;
            }
        }
        return cut;
    }

    private static boolean isValidHostname(String host) {
        if (host.length() < 3 || host.length() > 253) {
            return false;
        }
        if (host.indexOf('.') <= 0) {
            return false;
        }
        String[] labels = host.split("\\.", -1);
        if (labels.length < 2) {
            return false;
        }
        for (String label : labels) {
            if (label.isEmpty() || label.length() > 63) {
                return false;
            }
            if (label.charAt(0) == '-' || label.charAt(label.length() - 1) == '-') {
                return false;
            }
            for (int i = 0; i < label.length(); i++) {
                char c = label.charAt(i);
                boolean ok = (c >= 'a' && c <= 'z')
                        || (c >= '0' && c <= '9')
                        || c == '-';
                if (!ok) {
                    return false;
                }
            }
        }
        String tld = labels[labels.length - 1];
        boolean hasLetter = false;
        for (int i = 0; i < tld.length(); i++) {
            char c = tld.charAt(i);
            if (c >= 'a' && c <= 'z') {
                hasLetter = true;
                break;
            }
        }
        return hasLetter;
    }

    private static void parseDailyCounts(String raw, Map<String, Integer> target) {
        if (raw == null || raw.isEmpty()) {
            return;
        }
        String[] lines = raw.split("\n");
        for (String line : lines) {
            int eq = line.indexOf('=');
            if (eq <= 0 || eq >= line.length() - 1) {
                continue;
            }
            String key = line.substring(0, eq).trim();
            String valStr = line.substring(eq + 1).trim();
            try {
                LocalDate.parse(key);
                int count = Integer.parseInt(valStr);
                if (count > 0) {
                    target.put(key, count);
                }
            } catch (DateTimeParseException | NumberFormatException ignored) {
                // Ignore corrupted entries gracefully.
            }
        }
    }

    private static String serializeDailyCounts(Map<String, Integer> map) {
        if (map.isEmpty()) {
            return "";
        }
        List<String> keys = new ArrayList<>(map.keySet());
        Collections.sort(keys);
        StringBuilder sb = new StringBuilder(keys.size() * 16);
        for (String key : keys) {
            Integer val = map.get(key);
            if (val != null && val > 0) {
                if (sb.length() > 0) {
                    sb.append('\n');
                }
                sb.append(key).append('=').append(val);
            }
        }
        return sb.toString();
    }
}
