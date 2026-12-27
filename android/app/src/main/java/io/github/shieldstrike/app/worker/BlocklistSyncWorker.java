package io.github.shieldstrike.app.worker;

import android.content.Context;

import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.zip.GZIPInputStream;

import io.github.shieldstrike.app.core.BlockerStorage;
import io.github.shieldstrike.app.core.EndpointDiscoveryValidator;

/**
 * Battery-conscious AndroidX WorkManager worker syncing:
 * <ol>
 *   <li>Authoritative server time ({@code GET /v1/time}) for anti-rollback monotonic anchor.</li>
 *   <li>Compiled gzipped base blocklist ({@code GET /v1/blocklist/latest}) with ETag/304 and
 *       strict SHA-256 verification before atomically replacing {@code baseDomains} (never
 *       touching user {@code customDomains}).</li>
 *   <li>Bilingual daily micro-lesson bundles ({@code GET /v1/content/bundle?lang=fa|en}).</li>
 *   <li>Automatic HTTPS endpoint failover discovery ({@code endpoints.json}) after 2 consecutive
 *       primary failures.</li>
 * </ol>
 */
public final class BlocklistSyncWorker extends Worker {

    public static final String UNIQUE_WORK_NAME = "shieldstrike_daily_sync";

    private static final String USER_AGENT = "ShieldStrike-Android/1.0";
    private static final int CONNECT_TIMEOUT_MS = 10_000;
    private static final int READ_TIMEOUT_MS = 20_000;
    private static final int MAX_BLOCKLIST_GZ_BYTES = 15 * 1024 * 1024; // 15 MiB cap
    private static final int MAX_JSON_BYTES = 2 * 1024 * 1024; // 2 MiB cap
    private static final int FAILOVER_FAILURE_THRESHOLD = 2;

    public static final class SyncOutcome {
        public final boolean ok;
        public final boolean updated;
        public final boolean notModified;
        public final boolean failoverUsed;
        public final int baseDomainCount;
        public final String version;
        public final long lastSyncEpochMs;
        public final String activeApiBaseUrl;
        public final String errorCode;

        public SyncOutcome(
                boolean ok,
                boolean updated,
                boolean notModified,
                boolean failoverUsed,
                int baseDomainCount,
                String version,
                long lastSyncEpochMs,
                String activeApiBaseUrl,
                String errorCode
        ) {
            this.ok = ok;
            this.updated = updated;
            this.notModified = notModified;
            this.failoverUsed = failoverUsed;
            this.baseDomainCount = baseDomainCount;
            this.version = version;
            this.lastSyncEpochMs = lastSyncEpochMs;
            this.activeApiBaseUrl = activeApiBaseUrl;
            this.errorCode = errorCode;
        }
    }

    public BlocklistSyncWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    public static void schedulePeriodic(Context context) {
        if (context == null) {
            return;
        }
        Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build();

        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
                BlocklistSyncWorker.class,
                24,
                TimeUnit.HOURS
        )
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.MINUTES)
                .build();

        WorkManager.getInstance(context.getApplicationContext())
                .enqueueUniquePeriodicWork(
                        UNIQUE_WORK_NAME,
                        ExistingPeriodicWorkPolicy.KEEP,
                        request
                );
    }

    @NonNull
    @Override
    public Result doWork() {
        SyncOutcome outcome = syncNowBlocking(getApplicationContext());
        if (outcome.ok) {
            return Result.success();
        }
        return Result.retry();
    }

    public static SyncOutcome syncNowBlocking(Context context) {
        BlockerStorage storage = BlockerStorage.getInstance(context.getApplicationContext());
        storage.awaitBaseLoaded(2500L);

        String primaryBase = storage.getActiveApiBaseUrl();
        PrimaryAttemptResult primary = attemptPrimarySync(storage, primaryBase);
        if (primary.ok) {
            return new SyncOutcome(
                    true,
                    primary.updated,
                    primary.notModified,
                    false,
                    storage.getBaseDomainCount(),
                    storage.getBaseBlocklistVersion(),
                    storage.getLastSyncEpochMs(),
                    storage.getActiveApiBaseUrl(),
                    null
            );
        }

        int failCount = storage.incrementPrimaryFailCount();
        boolean failoverUsed = false;
        String finalError = primary.errorCode;

        if (failCount >= FAILOVER_FAILURE_THRESHOLD) {
            EndpointDiscoveryValidator.DiscoveryEndpoints discovered =
                    fetchDiscoveryEndpoints(storage.getFallbackDiscoveryUrl());
            if (discovered != null) {
                storage.applyDiscoveryEndpoints(discovered);
                failoverUsed = true;

                // 1. Retry against newly discovered primary API if different.
                if (!discovered.primaryApiBaseUrl.equals(primaryBase)) {
                    PrimaryAttemptResult retryPrimary =
                            attemptPrimarySync(storage, discovered.primaryApiBaseUrl);
                    if (retryPrimary.ok) {
                        return new SyncOutcome(
                                true,
                                retryPrimary.updated,
                                retryPrimary.notModified,
                                true,
                                storage.getBaseDomainCount(),
                                storage.getBaseBlocklistVersion(),
                                storage.getLastSyncEpochMs(),
                                storage.getActiveApiBaseUrl(),
                                null
                        );
                    }
                    finalError = retryPrimary.errorCode;
                }

                // 2. Fall back to static HTTPS mirror URLs if primary API remains unreachable.
                PrimaryAttemptResult mirrorResult = attemptMirrorSync(
                        storage,
                        discovered.mirrorBlocklistUrl,
                        discovered.mirrorContentBaseUrl
                );
                if (mirrorResult.ok) {
                    return new SyncOutcome(
                            true,
                            mirrorResult.updated,
                            mirrorResult.notModified,
                            true,
                            storage.getBaseDomainCount(),
                            storage.getBaseBlocklistVersion(),
                            storage.getLastSyncEpochMs(),
                            storage.getActiveApiBaseUrl(),
                            null
                    );
                }
                finalError = mirrorResult.errorCode;
            }
        }

        return new SyncOutcome(
                false,
                false,
                false,
                failoverUsed,
                storage.getBaseDomainCount(),
                storage.getBaseBlocklistVersion(),
                storage.getLastSyncEpochMs(),
                storage.getActiveApiBaseUrl(),
                finalError != null ? finalError : "SYNC_FAILED"
        );
    }

    private static final class PrimaryAttemptResult {
        final boolean ok;
        final boolean updated;
        final boolean notModified;
        final String errorCode;

        PrimaryAttemptResult(boolean ok, boolean updated, boolean notModified, String errorCode) {
            this.ok = ok;
            this.updated = updated;
            this.notModified = notModified;
            this.errorCode = errorCode;
        }
    }

    private static PrimaryAttemptResult attemptPrimarySync(BlockerStorage storage, String apiBaseUrl) {
        if (apiBaseUrl == null || apiBaseUrl.trim().isEmpty()) {
            return new PrimaryAttemptResult(false, false, false, "NO_API_BASE_URL");
        }

        // 1. Authoritative server time (best-effort; anchors monotonic clock against rollback).
        syncServerTime(storage, apiBaseUrl + "/v1/time");

        // 2. Compiled gzipped blocklist with ETag + strict X-Blocklist-Sha256 verification.
        PrimaryAttemptResult blocklistResult = syncBlocklistUrl(
                storage,
                apiBaseUrl + "/v1/blocklist/latest",
                true
        );

        // 3. Bilingual micro-lesson bundles (best-effort alongside blocklist).
        boolean faContentOk = syncContentUrl(storage, "fa", apiBaseUrl + "/v1/content/bundle?lang=fa");
        boolean enContentOk = syncContentUrl(storage, "en", apiBaseUrl + "/v1/content/bundle?lang=en");

        if (blocklistResult.ok) {
            return blocklistResult;
        }
        // If backend has not compiled a blocklist yet (503) but responded cleanly to /v1/content,
        // treat network reachability as healthy rather than triggering false failover.
        if ("BLOCKLIST_UNAVAILABLE".equals(blocklistResult.errorCode) && (faContentOk || enContentOk)) {
            storage.resetPrimaryFailCount();
            return new PrimaryAttemptResult(true, false, true, null);
        }
        return blocklistResult;
    }

    private static PrimaryAttemptResult attemptMirrorSync(
            BlockerStorage storage,
            String mirrorBlocklistUrl,
            String mirrorContentBaseUrl
    ) {
        PrimaryAttemptResult blocklist = syncBlocklistUrl(storage, mirrorBlocklistUrl, false);
        if (mirrorContentBaseUrl != null && !mirrorContentBaseUrl.isEmpty()) {
            syncContentUrl(storage, "fa", mirrorContentBaseUrl + "/lessons.fa.json");
            syncContentUrl(storage, "en", mirrorContentBaseUrl + "/lessons.en.json");
        }
        return blocklist;
    }

    private static void syncServerTime(BlockerStorage storage, String timeUrl) {
        HttpURLConnection conn = null;
        try {
            conn = openGetConnection(timeUrl, null, false);
            if (conn.getResponseCode() != 200) {
                return;
            }
            byte[] body = readStreamBounded(conn.getInputStream(), 16_384);
            if (body == null) {
                return;
            }
            JSONObject obj = new JSONObject(new String(body, StandardCharsets.UTF_8));
            long utcEpochMs = obj.optLong("utcEpochMs", 0L);
            if (utcEpochMs > 1_700_000_000_000L) {
                storage.recordAuthoritativeTime(utcEpochMs);
            }
        } catch (IOException | JSONException ignored) {
            // Non-fatal: continue with blocklist sync.
        } finally {
            disconnectQuietly(conn);
        }
    }

    private static PrimaryAttemptResult syncBlocklistUrl(
            BlockerStorage storage,
            String targetUrl,
            boolean requireShaHeader
    ) {
        if (targetUrl == null || targetUrl.trim().isEmpty()) {
            return new PrimaryAttemptResult(false, false, false, "NO_BLOCKLIST_URL");
        }
        HttpURLConnection conn = null;
        try {
            conn = openGetConnection(targetUrl, storage.getBlocklistEtag(), true);
            int status = conn.getResponseCode();
            if (status == HttpURLConnection.HTTP_NOT_MODIFIED) {
                storage.markSyncNotModified(storage.getEffectiveNowEpochMs());
                return new PrimaryAttemptResult(true, false, true, null);
            }
            if (status == HttpURLConnection.HTTP_UNAVAILABLE) {
                return new PrimaryAttemptResult(false, false, false, "BLOCKLIST_UNAVAILABLE");
            }
            if (status != HttpURLConnection.HTTP_OK) {
                return new PrimaryAttemptResult(false, false, false, "HTTP_" + status);
            }

            String expectedSha = conn.getHeaderField("X-Blocklist-Sha256");
            String headerVersion = conn.getHeaderField("X-Blocklist-Version");
            String etag = conn.getHeaderField("ETag");

            byte[] gzBytes = readStreamBounded(conn.getInputStream(), MAX_BLOCKLIST_GZ_BYTES);
            if (gzBytes == null || gzBytes.length == 0) {
                return new PrimaryAttemptResult(false, false, false, "EMPTY_PAYLOAD");
            }

            String computedSha = sha256Hex(gzBytes);
            if (requireShaHeader) {
                if (expectedSha == null || !expectedSha.trim().equalsIgnoreCase(computedSha)) {
                    return new PrimaryAttemptResult(false, false, false, "SHA256_MISMATCH");
                }
            } else if (expectedSha != null && !expectedSha.trim().isEmpty()
                    && !expectedSha.trim().equalsIgnoreCase(computedSha)) {
                return new PrimaryAttemptResult(false, false, false, "SHA256_MISMATCH");
            }

            String jsonText = gunzipToUtf8(gzBytes);
            if (jsonText == null || jsonText.isEmpty()) {
                return new PrimaryAttemptResult(false, false, false, "INVALID_GZIP");
            }

            JSONObject payload = new JSONObject(jsonText);
            JSONArray domainsArr = payload.optJSONArray("domains");
            if (domainsArr == null || domainsArr.length() == 0) {
                return new PrimaryAttemptResult(false, false, false, "EMPTY_DOMAIN_LIST");
            }

            List<String> domains = new ArrayList<>(domainsArr.length());
            for (int i = 0; i < domainsArr.length(); i++) {
                String d = domainsArr.optString(i, null);
                if (d != null && !d.isEmpty()) {
                    domains.add(d);
                }
            }

            List<String> keywords = new ArrayList<>();
            JSONArray keywordsArr = payload.optJSONArray("keywords");
            if (keywordsArr != null) {
                for (int i = 0; i < keywordsArr.length(); i++) {
                    String k = keywordsArr.optString(i, null);
                    if (k != null && !k.isEmpty()) {
                        keywords.add(k);
                    }
                }
            }

            String version = payload.optString("version", "");
            if (version.trim().isEmpty() && headerVersion != null) {
                version = headerVersion.trim();
            }
            if (version.trim().isEmpty()) {
                version = "synced-" + computedSha.substring(0, 8);
            }

            storage.persistSyncedBaseBlocklist(
                    domains,
                    keywords,
                    version,
                    etag,
                    computedSha,
                    storage.getEffectiveNowEpochMs()
            );

            return new PrimaryAttemptResult(true, true, false, null);
        } catch (IOException ex) {
            return new PrimaryAttemptResult(false, false, false, "NETWORK_ERROR");
        } catch (JSONException ex) {
            return new PrimaryAttemptResult(false, false, false, "INVALID_JSON");
        } finally {
            disconnectQuietly(conn);
        }
    }

    private static boolean syncContentUrl(BlockerStorage storage, String lang, String targetUrl) {
        HttpURLConnection conn = null;
        try {
            conn = openGetConnection(targetUrl, storage.getContentEtag(lang), false);
            int status = conn.getResponseCode();
            if (status == HttpURLConnection.HTTP_NOT_MODIFIED) {
                return true;
            }
            if (status != HttpURLConnection.HTTP_OK) {
                return false;
            }
            byte[] bytes = readStreamBounded(conn.getInputStream(), MAX_JSON_BYTES);
            if (bytes == null || bytes.length == 0) {
                return false;
            }
            String rawJson = new String(bytes, StandardCharsets.UTF_8);
            JSONObject parsed = new JSONObject(rawJson);
            JSONArray lessons = parsed.optJSONArray("lessons");
            if (lessons == null || lessons.length() == 0) {
                return false;
            }
            storage.saveCachedContentBundle(lang, rawJson, conn.getHeaderField("ETag"));
            return true;
        } catch (IOException | JSONException ignored) {
            return false;
        } finally {
            disconnectQuietly(conn);
        }
    }

    private static EndpointDiscoveryValidator.DiscoveryEndpoints fetchDiscoveryEndpoints(
            String discoveryUrl
    ) {
        String validUrl = EndpointDiscoveryValidator.validateHttpsUrl(discoveryUrl, false);
        if (validUrl == null) {
            return null;
        }
        HttpURLConnection conn = null;
        try {
            conn = openGetConnection(validUrl, null, false);
            if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) {
                return null;
            }
            byte[] bytes = readStreamBounded(conn.getInputStream(), 32_768);
            if (bytes == null || bytes.length == 0) {
                return null;
            }
            return EndpointDiscoveryValidator.parseAndValidate(new String(bytes, StandardCharsets.UTF_8));
        } catch (IOException ignored) {
            return null;
        } finally {
            disconnectQuietly(conn);
        }
    }

    private static HttpURLConnection openGetConnection(
            String urlStr,
            String ifNoneMatch,
            boolean rawIdentityEncoding
    ) throws IOException {
        URL url = new URL(urlStr);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
        conn.setReadTimeout(READ_TIMEOUT_MS);
        conn.setUseCaches(false);
        conn.setInstanceFollowRedirects(true);
        conn.setRequestProperty("User-Agent", USER_AGENT);
        if (rawIdentityEncoding) {
            conn.setRequestProperty("Accept-Encoding", "identity");
        }
        if (ifNoneMatch != null && !ifNoneMatch.trim().isEmpty()) {
            conn.setRequestProperty("If-None-Match", ifNoneMatch.trim());
        }
        return conn;
    }

    private static byte[] readStreamBounded(InputStream input, int maxBytes) throws IOException {
        if (input == null) {
            return null;
        }
        try (InputStream in = input; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int total = 0;
            int n;
            while ((n = in.read(buf)) != -1) {
                total += n;
                if (total > maxBytes) {
                    throw new IOException("Response exceeds maximum allowed byte cap");
                }
                out.write(buf, 0, n);
            }
            return out.toByteArray();
        }
    }

    private static String gunzipToUtf8(byte[] gzBytes) throws IOException {
        try (GZIPInputStream gzip = new GZIPInputStream(new ByteArrayInputStream(gzBytes));
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int total = 0;
            int n;
            // Cap decompressed JSON to 32 MiB to prevent gzip bombs.
            int maxUncompressed = 32 * 1024 * 1024;
            while ((n = gzip.read(buf)) != -1) {
                total += n;
                if (total > maxUncompressed) {
                    throw new IOException("Decompressed payload exceeds cap");
                }
                out.write(buf, 0, n);
            }
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }

    private static String sha256Hex(byte[] data) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(data);
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                sb.append(String.format(Locale.ROOT, "%02x", b));
            }
            return sb.toString();
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    private static void disconnectQuietly(HttpURLConnection conn) {
        if (conn != null) {
            conn.disconnect();
        }
    }
}
