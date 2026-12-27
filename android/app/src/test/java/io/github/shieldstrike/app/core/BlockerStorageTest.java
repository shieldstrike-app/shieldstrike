package io.github.shieldstrike.app.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.SharedPreferences;

import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicLong;
import java.util.zip.GZIPOutputStream;

import io.github.shieldstrike.app.service.BlockerAccessibilityService;

/**
 * Pure-JVM unit tests for {@link BlockerStorage} covering domain/subdomain/keyword normalization,
 * async bundled gzip seed loading, strict base vs custom isolation, 28-day rolling counters &amp;
 * 35-day pruning, lock-active state logic, pendingAction lifecycle, persistence reloads, and
 * multi-threaded concurrency safety.
 */
public class BlockerStorageTest {

    private static final Instant FIXED_INSTANT = Instant.parse("2026-12-26T12:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_INSTANT, ZoneOffset.UTC);
    private static final LocalDate FIXED_TODAY = LocalDate.of(2026, 12, 26);

    @Test
    public void domainNormalizationHandlesUrlsSubdomainsAndInvalidInputs() {
        assertEquals("example.com", BlockerStorage.normalizeDomain("https://WWW.Example.COM:8443/path?x=1#top"));
        assertEquals("example.com", BlockerStorage.normalizeDomain("http://user:pass@www.example.com./video"));
        assertEquals("sub.example.com", BlockerStorage.normalizeDomain("  SUB.Example.Com/watch  "));
        assertEquals("m.example.co.uk", BlockerStorage.normalizeDomain("//m.example.co.uk/home"));
        assertEquals("www.com", BlockerStorage.normalizeDomain("https://www.com/"));

        assertNull(BlockerStorage.normalizeDomain(null));
        assertNull(BlockerStorage.normalizeDomain(""));
        assertNull(BlockerStorage.normalizeDomain("   "));
        assertNull(BlockerStorage.normalizeDomain("how to meditate today"));
        assertNull(BlockerStorage.normalizeDomain("localhost"));
        assertNull(BlockerStorage.normalizeDomain("127.0.0.1"));
        assertNull(BlockerStorage.normalizeDomain("https://[2001:db8::1]/"));
        assertNull(BlockerStorage.normalizeDomain("bad..example.com"));
        assertNull(BlockerStorage.normalizeDomain("-bad.example.com"));
    }

    @Test
    public void domainAndSubdomainMatchingAvoidsFalsePositives() {
        InMemorySharedPreferences prefs = new InMemorySharedPreferences();
        BlockerStorage storage = new BlockerStorage(prefs, FIXED_CLOCK);

        BlockerStorage.BlocklistStats stats = storage.updateBlocklist(
                Arrays.asList("https://www.BlockedSite.com/foo", "sub.only.org", "blockedsite.com", "invalid host"),
                Collections.emptyList(),
                "v2"
        );
        assertEquals(2, stats.domainCount);
        assertEquals(2, storage.getCustomDomainCount());
        assertEquals("v2", storage.getBlocklistVersion());

        // Exact and subdomain matches
        assertTrue(storage.isDomainBlocked("blockedsite.com"));
        assertTrue(storage.isDomainBlocked("https://www.blockedsite.com/watch?v=1"));
        assertTrue(storage.isDomainBlocked("m.blockedsite.com"));
        assertTrue(storage.isDomainBlocked("cdn.deep.blockedsite.com:443/a"));
        assertTrue(storage.isDomainBlocked("sub.only.org"));
        assertTrue(storage.isDomainBlocked("deep.sub.only.org"));

        // Non-matching lookalikes and parent domains
        assertFalse(storage.isDomainBlocked("notblockedsite.com"));
        assertFalse(storage.isDomainBlocked("only.org"));
        assertFalse(storage.isDomainBlocked("other.only.org"));
        assertFalse(storage.isDomainBlocked("com"));
        assertFalse(storage.isDomainBlocked("search query with spaces"));
    }

    @Test
    public void keywordNormalizationSupportsBilingualAndUrlSeparators() {
        InMemorySharedPreferences prefs = new InMemorySharedPreferences();
        BlockerStorage storage = new BlockerStorage(prefs, FIXED_CLOCK);

        BlockerStorage.BlocklistStats stats = storage.updateBlocklist(
                Collections.emptyList(),
                Arrays.asList("  Explicit Term  ", "x", "سکسی", "فیلم\u200Cسوپر"),
                "v3"
        );
        assertEquals(3, stats.keywordCount);

        assertTrue(storage.isKeywordBlocked("https://www.google.com/search?q=explicit+term"));
        assertTrue(storage.isKeywordBlocked("https://duckduckgo.com/?q=explicit%20term"));
        assertTrue(storage.isKeywordBlocked("https://example.org/explicit_term-guide"));
        assertTrue(storage.isKeywordBlocked("جستجوی سکسي"));
        assertTrue(storage.isKeywordBlocked("فیلم سوپر"));
        assertTrue(storage.isKeywordBlocked("فیلم\u200Cسوپر"));
        assertFalse(storage.isKeywordBlocked("clean mindfulness article"));
    }

    @Test
    public void customUpdateBlocklistNeverWipesBaseDomainsOrKeywords() throws Exception {
        byte[] gzippedBase = gzip("# Base test list\nbase-blocked.org\nsecond-base.net\n");
        byte[] keywordBytes = "# Base keywords\nbasekeyword\n".getBytes(StandardCharsets.UTF_8);

        BlockerStorage.SeedSource seedSource = new BlockerStorage.SeedSource() {
            @Override
            public InputStream openGzipDomains() {
                return new ByteArrayInputStream(gzippedBase);
            }

            @Override
            public InputStream openKeywords() {
                return new ByteArrayInputStream(keywordBytes);
            }
        };

        InMemorySharedPreferences prefs = new InMemorySharedPreferences();
        BlockerStorage storage = new BlockerStorage(prefs, FIXED_CLOCK, seedSource);
        assertTrue("Async seed load should complete promptly", storage.awaitBaseLoaded(5000L));

        assertEquals(2, storage.getBaseDomainCount());
        assertEquals(0, storage.getCustomDomainCount());
        assertTrue(storage.isDomainBlocked("https://m.base-blocked.org/path"));
        assertTrue(storage.isKeywordBlocked("searching basekeyword online"));

        // Adding custom domains MUST NOT wipe baseDomains or baseKeywords
        storage.updateBlocklist(
                Collections.singletonList("custom-blocked.test"),
                Collections.singletonList("customterm"),
                "custom-v1"
        );
        assertEquals(2, storage.getBaseDomainCount());
        assertEquals(1, storage.getCustomDomainCount());
        assertTrue("Base domain must remain blocked after custom update", storage.isDomainBlocked("sub.base-blocked.org"));
        assertTrue("Base keyword must remain blocked after custom update", storage.isKeywordBlocked("basekeyword"));
        assertTrue("Custom domain must be blocked", storage.isDomainBlocked("m.custom-blocked.test"));
        assertTrue("Custom keyword must be blocked", storage.isKeywordBlocked("customterm"));

        // Clearing all custom rules MUST STILL keep baseDomains intact
        storage.updateBlocklist(Collections.emptyList(), Collections.emptyList(), "custom-v2");
        assertEquals(2, storage.getBaseDomainCount());
        assertEquals(0, storage.getCustomDomainCount());
        assertTrue(storage.isDomainBlocked("second-base.net"));
        assertFalse(storage.isDomainBlocked("custom-blocked.test"));

        // Reloading from SharedPreferences restores custom rules independently of base seed
        storage.updateBlocklist(Collections.singletonList("persisted-custom.test"), Collections.emptyList(), "custom-v3");
        BlockerStorage reloaded = new BlockerStorage(prefs, FIXED_CLOCK, seedSource);
        assertTrue(reloaded.awaitBaseLoaded(5000L));
        assertEquals(2, reloaded.getBaseDomainCount());
        assertEquals(1, reloaded.getCustomDomainCount());
        assertTrue(reloaded.isDomainBlocked("deep.base-blocked.org"));
        assertTrue(reloaded.isDomainBlocked("www.persisted-custom.test"));
    }

    @Test
    public void bundledSeedDomainsGzipLoadsThousandsOfDomainsAndMatchesSubdomains() {
        File domainsGz = resolveAssetFile("seed_domains.txt.gz");
        File keywordsTxt = resolveAssetFile("seed_keywords.txt");
        assertTrue("Expected bundled seed_domains.txt.gz asset at " + domainsGz.getAbsolutePath(), domainsGz.isFile());
        assertTrue("Expected bundled seed_keywords.txt asset at " + keywordsTxt.getAbsolutePath(), keywordsTxt.isFile());

        BlockerStorage.SeedSource assetSource = new BlockerStorage.SeedSource() {
            @Override
            public InputStream openGzipDomains() throws IOException {
                return new FileInputStream(domainsGz);
            }

            @Override
            public InputStream openKeywords() throws IOException {
                return new FileInputStream(keywordsTxt);
            }
        };

        InMemorySharedPreferences prefs = new InMemorySharedPreferences();
        BlockerStorage storage = new BlockerStorage(prefs, FIXED_CLOCK, assetSource);
        assertTrue("Bundled seed asset should load cleanly within 5s", storage.awaitBaseLoaded(5000L));

        assertTrue("Bundled seed should contain >= 10,000 root domains (actual: " + storage.getBaseDomainCount() + ")",
                storage.getBaseDomainCount() >= 10_000);
        assertTrue("Bundled seed should contain >= 10 keywords", storage.getBaseKeywordCount() >= 10);

        // Subdomain matching against real bundled baseDomains
        assertTrue(storage.isDomainBlocked("pornhub.com"));
        assertTrue(storage.isDomainBlocked("https://www.pornhub.com/"));
        assertTrue(storage.isDomainBlocked("https://rt.m.pornhub.com/watch"));
        assertTrue(storage.isDomainBlocked("https://m.xvideos.com/video"));

        // Benign sites must NOT match
        assertFalse(storage.isDomainBlocked("https://www.google.com/"));
        assertFalse(storage.isDomainBlocked("https://github.com/"));
        assertFalse(storage.isDomainBlocked("https://wikipedia.org/"));
        assertFalse(storage.matchesBlocklist("https://teamoverse.com/fa"));
        assertFalse(storage.matchesBlocklist("teamoverse.com"));
        assertFalse(storage.matchesBlocklist("https://example.com/item?token=abxxxcd"));
        assertTrue(storage.matchesBlocklist("https://www.google.com/search?q=xxx+videos"));

        // Custom updates leave all bundled base domains untouched
        int beforeBaseCount = storage.getBaseDomainCount();
        storage.updateBlocklist(Collections.singletonList("my-custom-rule.example"), Collections.emptyList(), "c1");
        assertEquals(beforeBaseCount, storage.getBaseDomainCount());
        assertEquals(1, storage.getCustomDomainCount());
        assertTrue(storage.isDomainBlocked("m.pornhub.com"));
        assertTrue(storage.isDomainBlocked("sub.my-custom-rule.example"));
    }

    @Test
    public void plainUnwrappedSeedStreamAlsoLoadsCleanlyForAapt2Apks() {
        byte[] plainDomains = "# Unwrapped by AAPT2\nunwrapped-adult.example\n".getBytes(StandardCharsets.UTF_8);
        BlockerStorage.SeedSource plainSource = new BlockerStorage.SeedSource() {
            @Override
            public InputStream openGzipDomains() {
                return new ByteArrayInputStream(plainDomains);
            }

            @Override
            public InputStream openKeywords() {
                return new ByteArrayInputStream(new byte[0]);
            }
        };

        BlockerStorage storage = new BlockerStorage(new InMemorySharedPreferences(), FIXED_CLOCK, plainSource);
        assertTrue(storage.awaitBaseLoaded(5000L));
        assertEquals(1, storage.getBaseDomainCount());
        assertTrue(storage.isDomainBlocked("m.unwrapped-adult.example"));
    }

    @Test
    public void rolling28DayCountsAnd35DayPruningWorkDeterministically() {
        InMemorySharedPreferences prefs = new InMemorySharedPreferences();
        BlockerStorage storage = new BlockerStorage(prefs, FIXED_CLOCK);

        LocalDate dayMinus36 = FIXED_TODAY.minusDays(36);
        LocalDate dayMinus35 = FIXED_TODAY.minusDays(35);
        LocalDate dayMinus27 = FIXED_TODAY.minusDays(27);
        LocalDate yesterday = FIXED_TODAY.minusDays(1);

        storage.incrementBlockedAttemptsOn(dayMinus36);
        storage.incrementBlockedAttemptsOn(dayMinus35);
        storage.incrementBlockedAttemptsOn(dayMinus27);
        storage.incrementBlockedAttemptsOn(yesterday);
        storage.incrementBlockedAttemptsOn(yesterday);
        storage.incrementBlockedAttemptsOn(FIXED_TODAY);
        storage.incrementBlockedAttemptsOn(FIXED_TODAY);
        storage.incrementBlockedAttemptsOn(FIXED_TODAY);

        assertEquals(8, storage.getBlockedAttemptsCount());

        Map<String, Integer> retained = storage.getRetainedDailyCountsSnapshot();
        assertFalse("Day -36 must be pruned beyond 35-day retention", retained.containsKey(dayMinus36.toString()));
        assertEquals(Integer.valueOf(1), retained.get(dayMinus35.toString()));

        List<BlockerStorage.DailyBlockedCount> window = storage.getDailyBlockedCounts(FIXED_TODAY);
        assertEquals(28, window.size());
        assertEquals(dayMinus27.toString(), window.get(0).date);
        assertEquals(1, window.get(0).count);
        assertEquals(0, window.get(1).count);
        assertEquals(yesterday.toString(), window.get(26).date);
        assertEquals(2, window.get(26).count);
        assertEquals(FIXED_TODAY.toString(), window.get(27).date);
        assertEquals(3, window.get(27).count);

        BlockerStorage reloaded = new BlockerStorage(prefs, FIXED_CLOCK);
        List<BlockerStorage.DailyBlockedCount> reloadedWindow = reloaded.getDailyBlockedCounts(FIXED_TODAY);
        assertEquals(28, reloadedWindow.size());
        assertEquals(3, reloadedWindow.get(27).count);
        assertEquals(2, reloadedWindow.get(26).count);
        assertFalse(reloaded.getRetainedDailyCountsSnapshot().containsKey(dayMinus36.toString()));
    }

    @Test
    public void lockActiveAndAntiTamperStateLogicEnforcesSafetyBoundaries() {
        InMemorySharedPreferences prefs = new InMemorySharedPreferences();
        BlockerStorage storage = new BlockerStorage(prefs, FIXED_CLOCK);

        long now = FIXED_INSTANT.toEpochMilli();
        long future = now + 3_600_000L;
        long past = now - 1_000L;

        assertFalse(storage.isProtectionActive());
        assertFalse(storage.isLockEngaged(now));
        assertFalse(storage.isAntiTamperActive(now));

        storage.setProtectionActive(true);
        assertFalse(storage.isLockEngaged(now));
        assertFalse(storage.isAntiTamperActive(now));

        storage.setLockConfig(BlockerStorage.LOCK_MODE_RANDOM_TEXT, 40, null);
        assertEquals(BlockerStorage.MIN_RANDOM_TEXT_LENGTH, storage.getRandomTextLength());
        assertTrue(storage.isLockEngaged(now));
        assertTrue(storage.isAntiTamperActive(now));

        storage.setProtectionActive(false);
        assertTrue(storage.isLockEngaged(now));
        assertFalse(storage.isAntiTamperActive(now));

        storage.setProtectionActive(true);
        storage.setLockConfig(BlockerStorage.LOCK_MODE_TIME_LOCK, 600, future);
        assertEquals(BlockerStorage.MAX_RANDOM_TEXT_LENGTH, storage.getRandomTextLength());
        assertTrue(storage.isLockEngaged(now));
        assertTrue(storage.isAntiTamperActive(now));
        assertFalse(storage.isLockEngaged(future));
        assertFalse(storage.isAntiTamperActive(future));
        assertFalse(storage.isAntiTamperActive(future + 10_000L));

        storage.setLockConfig(BlockerStorage.LOCK_MODE_TIME_LOCK, null, past);
        assertFalse(storage.isLockEngaged(now));
        assertFalse(storage.isAntiTamperActive(now));

        storage.setLockConfig(BlockerStorage.LOCK_MODE_PARTNER_OTP, null, null);
        assertTrue(storage.isAntiTamperActive(now));
        storage.setLockConfig(BlockerStorage.LOCK_MODE_COOLDOWN, null, future);
        assertTrue(storage.isAntiTamperActive(now));

        storage.setLockConfig(BlockerStorage.LOCK_MODE_NONE, null, future);
        assertTrue(storage.isLockEngaged(now));
        assertTrue(storage.isAntiTamperActive(now));

        storage.clearLock();
        assertEquals(BlockerStorage.LOCK_MODE_NONE, storage.getLockMode());
        assertEquals(0L, storage.getLockUntilEpochMs());
        assertFalse(storage.isLockEngaged(now));
        assertFalse(storage.isAntiTamperActive(now));
    }

    @Test
    public void pendingActionIsConsumedAtomicallyAndPersistsAcrossReloads() {
        InMemorySharedPreferences prefs = new InMemorySharedPreferences();
        BlockerStorage storage = new BlockerStorage(prefs, FIXED_CLOCK);

        assertNull(storage.consumePendingAction());

        storage.setPendingAction(BlockerStorage.PENDING_ACTION_PANIC);
        assertEquals(BlockerStorage.PENDING_ACTION_PANIC, storage.peekPendingAction());

        BlockerStorage coldStarted = new BlockerStorage(prefs, FIXED_CLOCK);
        assertEquals(BlockerStorage.PENDING_ACTION_PANIC, coldStarted.consumePendingAction());
        assertNull("Second consume must return null", coldStarted.consumePendingAction());
    }

    @Test
    public void concurrentReadsAndWritesRemainThreadSafe() throws Exception {
        InMemorySharedPreferences prefs = new InMemorySharedPreferences();
        BlockerStorage storage = new BlockerStorage(prefs, FIXED_CLOCK);
        storage.updateBaseBlocklist(Collections.singletonList("base-shared.example.com"), Collections.singletonList("baseterm"), "b1");
        storage.setProtectionActive(true);

        ExecutorService pool = Executors.newFixedThreadPool(4);
        try {
            Callable<Boolean> writer = () -> {
                for (int i = 0; i < 100; i++) {
                    storage.updateBlocklist(
                            Arrays.asList("site" + i + ".example.com", "shared.example.com"),
                            Arrays.asList("term" + i, "sharedterm"),
                            "v" + i
                    );
                    storage.incrementBlockedAttemptsOn(FIXED_TODAY);
                }
                return true;
            };
            Callable<Boolean> reader = () -> {
                for (int i = 0; i < 200; i++) {
                    storage.isDomainBlocked("sub.shared.example.com");
                    assertTrue(storage.isDomainBlocked("m.base-shared.example.com"));
                    storage.isKeywordBlocked("query sharedterm");
                    List<BlockerStorage.DailyBlockedCount> days = storage.getDailyBlockedCounts(FIXED_TODAY);
                    assertNotNull(days);
                    assertEquals(28, days.size());
                }
                return true;
            };

            Future<Boolean> f1 = pool.submit(writer);
            Future<Boolean> f2 = pool.submit(reader);
            Future<Boolean> f3 = pool.submit(reader);
            Future<Boolean> f4 = pool.submit(writer);

            assertTrue(f1.get());
            assertTrue(f2.get());
            assertTrue(f3.get());
            assertTrue(f4.get());
            assertEquals(200, storage.getBlockedAttemptsCount());
            assertEquals(1, storage.getBaseDomainCount());
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    public void monotonicTimeAntiRollbackDefeatsOfflineClockTampering() {
        InMemorySharedPreferences prefs = new InMemorySharedPreferences();
        AtomicLong wallNow = new AtomicLong(FIXED_INSTANT.toEpochMilli());
        AtomicLong elapsedNow = new AtomicLong(10_000L);

        Clock mutableClock = new Clock() {
            @Override
            public java.time.ZoneId getZone() {
                return ZoneOffset.UTC;
            }

            @Override
            public Clock withZone(java.time.ZoneId zone) {
                return this;
            }

            @Override
            public Instant instant() {
                return Instant.ofEpochMilli(wallNow.get());
            }
        };

        BlockerStorage storage = new BlockerStorage(prefs, mutableClock, elapsedNow::get, null, null);
        long t0 = wallNow.get();
        long lockUntil = t0 + 86_400_000L; // +24h

        storage.recordAuthoritativeTime(t0, elapsedNow.get());
        storage.setProtectionActive(true);
        storage.setLockConfig(BlockerStorage.LOCK_MODE_TIME_LOCK, null, lockUntil);
        assertTrue(storage.isLockEngaged());

        // Advance real monotonic elapsed time by 1 hour, but jump wall clock forward +30 days
        elapsedNow.set(10_000L + 3_600_000L);
        wallNow.set(t0 + 30L * 86_400_000L);
        assertEquals(t0 + 3_600_000L, storage.getEffectiveNowEpochMs());
        assertTrue("Forward wall-clock jump must NOT unlock Strict Time Lock", storage.isLockEngaged());
        assertTrue(storage.isAntiTamperActive());

        // Roll wall clock backward -7 days: monotonic anchor still tracks real elapsed time
        wallNow.set(t0 - 7L * 86_400_000L);
        assertEquals(t0 + 3_600_000L, storage.getEffectiveNowEpochMs());
        assertTrue(storage.isLockEngaged());

        // Across a simulated reboot (elapsed restarts to 500ms) with rolled-back wall clock:
        // effectiveNow never drops below last authoritative server timestamp t0
        elapsedNow.set(500L);
        wallNow.set(t0 - 5L * 86_400_000L);
        assertEquals(t0, storage.getEffectiveNowEpochMs());
        assertTrue(storage.isLockEngaged());

        // After 24 real monotonic hours pass in same boot, Strict Time Lock releases cleanly
        elapsedNow.set(10_000L + 86_400_000L);
        assertEquals(lockUntil, storage.getEffectiveNowEpochMs());
        assertFalse(storage.isLockEngaged());
        assertFalse(storage.isAntiTamperActive());
    }

    @Test
    public void cooldownLockLifecycleRequestCancelAndExpiry() {
        InMemorySharedPreferences prefs = new InMemorySharedPreferences();
        BlockerStorage storage = new BlockerStorage(prefs, FIXED_CLOCK);
        long now = FIXED_INSTANT.toEpochMilli();
        long unlockAt = now + 86_400_000L;

        storage.setProtectionActive(true);
        storage.setLockConfig(BlockerStorage.LOCK_MODE_COOLDOWN, null, null);
        assertEquals(0L, storage.getLockUntilEpochMs());
        assertTrue("Armed cooldown must be engaged", storage.isLockEngaged(now));
        assertTrue(storage.isAntiTamperActive(now));

        // Request 24h unlock
        assertTrue(storage.requestCooldownUnlock(unlockAt));
        assertEquals(unlockAt, storage.getLockUntilEpochMs());
        assertTrue("Cooldown must stay engaged during 24h wait", storage.isLockEngaged(now + 1000L));

        // Cancel unlock request -> stays armed & engaged
        assertTrue(storage.cancelCooldownUnlock());
        assertEquals(0L, storage.getLockUntilEpochMs());
        assertTrue("Cancelled cooldown must stay engaged", storage.isLockEngaged(unlockAt + 10_000L));

        // Re-request and let 24h elapse -> unlocks cleanly
        assertTrue(storage.requestCooldownUnlock(unlockAt));
        assertFalse("Expired cooldown must disengage", storage.isLockEngaged(unlockAt));
        assertFalse(storage.isAntiTamperActive(unlockAt));
    }

    @Test
    public void biometricLockStealthAliasAndDynamicAntiTamperTokensPersist() {
        InMemorySharedPreferences prefs = new InMemorySharedPreferences();
        BlockerStorage storage = new BlockerStorage(prefs, FIXED_CLOCK);

        assertFalse(storage.isBiometricLockEnabled());
        assertEquals(BlockerStorage.ALIAS_DEFAULT, storage.getStealthAlias());

        storage.setBiometricLockEnabled(true);
        storage.setStealthAlias(BlockerStorage.ALIAS_NOTES);

        BlockerStorage reloaded = new BlockerStorage(prefs, FIXED_CLOCK);
        assertTrue(reloaded.isBiometricLockEnabled());
        assertEquals(BlockerStorage.ALIAS_NOTES, reloaded.getStealthAlias());

        List<String> notesTokens = BlockerAccessibilityService.buildAppIdentityTokens(
                BlockerStorage.ALIAS_NOTES,
                "io.github.shieldstrike.app"
        );
        assertTrue(notesTokens.contains("quicknotes"));
        assertTrue(notesTokens.contains(BlockerStorage.normalizeSearchText("یادداشت‌یار", false)));

        List<String> calcTokens = BlockerAccessibilityService.buildAppIdentityTokens(
                BlockerStorage.ALIAS_CALC,
                "io.github.shieldstrike.app"
        );
        assertTrue(calcTokens.contains("simplecalc"));
        assertTrue(calcTokens.contains(BlockerStorage.normalizeSearchText("ماشین‌حساب ساده", false)));
    }

    @Test
    public void syncedBaseBlocklistPersistsToCacheDirWithoutTouchingCustomRules() throws Exception {
        File tempDir = Files.createTempDirectory("shieldstrike-sync-test").toFile();
        try {
            InMemorySharedPreferences prefs = new InMemorySharedPreferences();
            BlockerStorage storage = new BlockerStorage(prefs, FIXED_CLOCK, () -> 0L, null, tempDir);

            storage.updateBlocklist(
                    Collections.singletonList("my-custom-keep.example"),
                    Collections.singletonList("customphrase"),
                    "custom-v1"
            );

            storage.persistSyncedBaseBlocklist(
                    Arrays.asList("synced-adult.example", "second-synced.org"),
                    Collections.singletonList("syncedkw"),
                    "1.20261226.1500",
                    "\"etag-1\"",
                    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                    FIXED_INSTANT.toEpochMilli()
            );

            assertEquals(2, storage.getBaseDomainCount());
            assertEquals(1, storage.getCustomDomainCount());
            assertEquals("1.20261226.1500", storage.getBaseBlocklistVersion());
            assertTrue(storage.isDomainBlocked("m.synced-adult.example"));
            assertTrue(storage.isDomainBlocked("sub.my-custom-keep.example"));

            // Cold reload from cacheDir + SharedPreferences restores synced base & custom independently
            BlockerStorage reloaded = new BlockerStorage(prefs, FIXED_CLOCK, () -> 0L, null, tempDir);
            assertTrue(reloaded.awaitBaseLoaded(5000L));
            assertEquals(2, reloaded.getBaseDomainCount());
            assertEquals(1, reloaded.getCustomDomainCount());
            assertTrue(reloaded.isDomainBlocked("deep.second-synced.org"));
            assertTrue(reloaded.isDomainBlocked("my-custom-keep.example"));
            assertEquals("1.20261226.1500", reloaded.getBaseBlocklistVersion());
        } finally {
            File[] files = tempDir.listFiles();
            if (files != null) {
                for (File f : files) {
                    f.delete();
                }
            }
            tempDir.delete();
        }
    }

    @Test
    public void endpointDiscoveryValidatorValidatesHttpsManifestAndRejectsUnsafeInputs() {
        String validJson = "{\n"
                + "  \"schemaVersion\": 1,\n"
                + "  \"primaryApiBaseUrl\": \"https://shieldstrike.is-a.dev/\",\n"
                + "  \"mirrorBlocklistUrl\": \"https://shieldstrike-app.github.io/blocklists/blocklist_latest.json.gz\",\n"
                + "  \"mirrorContentBaseUrl\": \"https://shieldstrike-app.github.io/content/\"\n"
                + "}";
        EndpointDiscoveryValidator.DiscoveryEndpoints parsed =
                EndpointDiscoveryValidator.parseAndValidate(validJson);
        assertNotNull(parsed);
        assertEquals("https://shieldstrike.is-a.dev", parsed.primaryApiBaseUrl);
        assertEquals(
                "https://shieldstrike-app.github.io/blocklists/blocklist_latest.json.gz",
                parsed.mirrorBlocklistUrl
        );
        assertEquals("https://shieldstrike-app.github.io/content", parsed.mirrorContentBaseUrl);

        // Cleartext HTTP MUST be rejected in discovery manifests
        String httpJson = "{"
                + "\"primaryApiBaseUrl\":\"http://shieldstrike.is-a.dev\","
                + "\"mirrorBlocklistUrl\":\"https://shieldstrike-app.github.io/a.gz\","
                + "\"mirrorContentBaseUrl\":\"https://shieldstrike-app.github.io/content\""
                + "}";
        assertNull(EndpointDiscoveryValidator.parseAndValidate(httpJson));

        // Missing required fields MUST be rejected
        assertNull(EndpointDiscoveryValidator.parseAndValidate("{\"primaryApiBaseUrl\":\"https://a.example\"}"));

        // Prototype pollution keys MUST be rejected
        String protoJson = "{"
                + "\"__proto__\":\"polluted\","
                + "\"primaryApiBaseUrl\":\"https://a.example\","
                + "\"mirrorBlocklistUrl\":\"https://a.example/b.gz\","
                + "\"mirrorContentBaseUrl\":\"https://a.example/c\""
                + "}";
        assertNull(EndpointDiscoveryValidator.parseAndValidate(protoJson));

        // Debug local API config allowed ONLY when allowDebugCleartextLocal=true
        assertEquals(
                "http://192.168.66.100:4000",
                EndpointDiscoveryValidator.validateConfiguredApiBaseUrl("http://192.168.66.100:4000/", true)
        );
        assertNull(
                EndpointDiscoveryValidator.validateConfiguredApiBaseUrl("http://192.168.66.100:4000/", false)
        );
    }

    private static File resolveAssetFile(String name) {
        File direct = new File("src/main/assets/" + name);
        if (direct.isFile()) {
            return direct;
        }
        return new File("android/app/src/main/assets/" + name);
    }

    private static byte[] gzip(String content) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (GZIPOutputStream gz = new GZIPOutputStream(out)) {
            gz.write(content.getBytes(StandardCharsets.UTF_8));
        }
        return out.toByteArray();
    }

    /**
     * Thread-safe in-memory {@link SharedPreferences} implementation for pure JVM JUnit tests.
     */
    private static final class InMemorySharedPreferences implements SharedPreferences {
        private final Map<String, Object> store = new HashMap<>();

        @Override
        public synchronized Map<String, ?> getAll() {
            return new HashMap<>(store);
        }

        @Override
        public synchronized String getString(String key, String defValue) {
            Object val = store.get(key);
            return val instanceof String ? (String) val : defValue;
        }

        @Override
        @SuppressWarnings("unchecked")
        public synchronized Set<String> getStringSet(String key, Set<String> defValues) {
            Object val = store.get(key);
            return val instanceof Set ? new HashSet<>((Set<String>) val) : defValues;
        }

        @Override
        public synchronized int getInt(String key, int defValue) {
            Object val = store.get(key);
            return val instanceof Integer ? (Integer) val : defValue;
        }

        @Override
        public synchronized long getLong(String key, long defValue) {
            Object val = store.get(key);
            return val instanceof Long ? (Long) val : defValue;
        }

        @Override
        public synchronized float getFloat(String key, float defValue) {
            Object val = store.get(key);
            return val instanceof Float ? (Float) val : defValue;
        }

        @Override
        public synchronized boolean getBoolean(String key, boolean defValue) {
            Object val = store.get(key);
            return val instanceof Boolean ? (Boolean) val : defValue;
        }

        @Override
        public synchronized boolean contains(String key) {
            return store.containsKey(key);
        }

        @Override
        public Editor edit() {
            return new InMemoryEditor();
        }

        @Override
        public void registerOnSharedPreferenceChangeListener(OnSharedPreferenceChangeListener listener) {
        }

        @Override
        public void unregisterOnSharedPreferenceChangeListener(OnSharedPreferenceChangeListener listener) {
        }

        private final class InMemoryEditor implements Editor {
            private final Map<String, Object> pending = new HashMap<>();
            private final Set<String> removals = new HashSet<>();
            private boolean clearAll = false;

            @Override
            public Editor putString(String key, String value) {
                pending.put(key, value);
                return this;
            }

            @Override
            public Editor putStringSet(String key, Set<String> values) {
                pending.put(key, values == null ? null : new HashSet<>(values));
                return this;
            }

            @Override
            public Editor putInt(String key, int value) {
                pending.put(key, value);
                return this;
            }

            @Override
            public Editor putLong(String key, long value) {
                pending.put(key, value);
                return this;
            }

            @Override
            public Editor putFloat(String key, float value) {
                pending.put(key, value);
                return this;
            }

            @Override
            public Editor putBoolean(String key, boolean value) {
                pending.put(key, value);
                return this;
            }

            @Override
            public Editor remove(String key) {
                removals.add(key);
                pending.remove(key);
                return this;
            }

            @Override
            public Editor clear() {
                clearAll = true;
                pending.clear();
                removals.clear();
                return this;
            }

            @Override
            public boolean commit() {
                apply();
                return true;
            }

            @Override
            public void apply() {
                synchronized (InMemorySharedPreferences.this) {
                    if (clearAll) {
                        store.clear();
                    }
                    for (String key : removals) {
                        store.remove(key);
                    }
                    for (Map.Entry<String, Object> entry : pending.entrySet()) {
                        if (entry.getValue() == null) {
                            store.remove(entry.getKey());
                        } else {
                            store.put(entry.getKey(), entry.getValue());
                        }
                    }
                }
            }
        }
    }
}
