package io.github.shieldstrike.app.plugin;

import android.app.Activity;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.net.VpnService;
import android.os.Build;
import android.provider.Settings;
import android.text.TextUtils;

import androidx.activity.result.ActivityResult;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

import io.github.shieldstrike.app.R;
import io.github.shieldstrike.app.core.BlockerStorage;
import io.github.shieldstrike.app.receiver.BlockerDeviceAdminReceiver;
import io.github.shieldstrike.app.service.BlockerAccessibilityService;
import io.github.shieldstrike.app.service.OptionalLocalVpnService;
import io.github.shieldstrike.app.service.ShieldStrikeMessagingService;
import io.github.shieldstrike.app.ui.BlockOverlayActivity;
import io.github.shieldstrike.app.worker.BlocklistSyncWorker;

/**
 * Capacitor 7 native bridge exposing ShieldStrike's Java protection core, biometric gate,
 * authoritative time anti-rollback anchor, and WorkManager sync engine to the static WebView UI.
 */
@CapacitorPlugin(name = "BlockerCore")
public class BlockerCorePlugin extends Plugin {

    private static final String ALIAS_CLASS_DEFAULT = "io.github.shieldstrike.app.alias.DefaultLauncher";
    private static final String ALIAS_CLASS_NOTES = "io.github.shieldstrike.app.alias.NotesLauncher";
    private static final String ALIAS_CLASS_CALC = "io.github.shieldstrike.app.alias.CalcLauncher";

    private static final ExecutorService SYNC_EXECUTOR = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "shieldstrike-manual-sync");
        thread.setDaemon(true);
        return thread;
    });

    private BlockerStorage getStorage() {
        return BlockerStorage.getInstance(getContext());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent == null) {
            return;
        }
        String pendingAction = intent.getStringExtra(BlockOverlayActivity.EXTRA_PENDING_ACTION);
        if (pendingAction != null && !pendingAction.trim().isEmpty()) {
            JSObject payload = new JSObject();
            payload.put("action", pendingAction.trim());
            notifyListeners("pendingAction", payload);
        }
    }

    @PluginMethod
    public void getServiceStatus(PluginCall call) {
        Context context = getContext();
        BlockerStorage storage = getStorage();
        // Runs on Capacitor's plugin worker thread; waits briefly for async seed load so
        // the UI immediately displays the real bundled baseDomainCount on first launch.
        storage.awaitBaseLoaded(1500L);

        JSObject result = new JSObject();
        result.put("accessibilityEnabled", isAccessibilityServiceEnabled(context));
        result.put("deviceAdminEnabled", isDeviceAdminEnabled(context));
        result.put("protectionActive", storage.isProtectionActive());
        result.put("lockMode", storage.getLockMode());
        result.put("lockUntilEpochMs", storage.getLockUntilEpochMs());
        result.put("randomTextLength", storage.getRandomTextLength());
        result.put("lockEngaged", storage.isLockEngaged());
        result.put("blockIncognito", storage.isBlockIncognito());
        result.put("blockedAttemptsCount", storage.getBlockedAttemptsCount());
        result.put("lockBypassAttemptsCount", storage.getLockBypassAttemptsCount());
        result.put("baseDomainCount", storage.getBaseDomainCount());
        result.put("customDomainCount", storage.getCustomDomainCount());
        result.put("stealthAlias", storage.getStealthAlias());
        result.put("biometricLockEnabled", storage.isBiometricLockEnabled());
        result.put("baseBlocklistVersion", storage.getBaseBlocklistVersion());
        result.put("lastSyncEpochMs", storage.getLastSyncEpochMs());
        result.put("activeApiBaseUrl", storage.getActiveApiBaseUrl());
        result.put("effectiveNowEpochMs", storage.getEffectiveNowEpochMs());
        String topic = storage.getSubscribedCohortTopic();
        result.put("subscribedCohortTopic", topic != null ? topic : JSONObject.NULL);

        JSArray dailyArray = new JSArray();
        List<BlockerStorage.DailyBlockedCount> days = storage.getDailyBlockedCounts();
        for (BlockerStorage.DailyBlockedCount item : days) {
            JSObject entry = new JSObject();
            entry.put("date", item.date);
            entry.put("count", item.count);
            dailyArray.put(entry);
        }
        result.put("dailyBlockedCounts", dailyArray);

        call.resolve(result);
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        Context context = getContext();
        Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            context.startActivity(intent);
        } catch (RuntimeException ex) {
            Intent fallback = new Intent(Settings.ACTION_SETTINGS);
            fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(fallback);
        }
        call.resolve();
    }

    @PluginMethod
    public void requestDeviceAdmin(PluginCall call) {
        Context context = getContext();
        Intent intent = new Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN);
        intent.putExtra(
                DevicePolicyManager.EXTRA_DEVICE_ADMIN,
                BlockerDeviceAdminReceiver.getComponentName(context)
        );
        intent.putExtra(
                DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                context.getString(R.string.device_admin_add_explanation)
        );

        Activity activity = getActivity();
        if (activity != null) {
            activity.startActivity(intent);
        } else {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
        }
        call.resolve();
    }

    @PluginMethod
    public void setProtectionActive(PluginCall call) {
        Boolean active = call.getBoolean("active");
        if (active == null) {
            call.reject("Missing required boolean parameter: active");
            return;
        }
        getStorage().setProtectionActive(active);
        call.resolve();
    }

    @PluginMethod
    public void setBlockIncognito(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("Missing required boolean parameter: enabled");
            return;
        }
        getStorage().setBlockIncognito(enabled);
        call.resolve();
    }

    @PluginMethod
    public void updateBlocklist(PluginCall call) {
        JSArray domainsArray = call.getArray("domains");
        JSArray keywordsArray = call.getArray("keywords");
        if (domainsArray == null || keywordsArray == null) {
            call.reject("Both 'domains' and 'keywords' string arrays are required");
            return;
        }

        List<String> domains = toStringList(domainsArray);
        List<String> keywords = toStringList(keywordsArray);
        String version = call.getString("version");

        BlockerStorage.BlocklistStats stats = getStorage().updateBlocklist(domains, keywords, version);

        JSObject result = new JSObject();
        result.put("domainCount", stats.domainCount);
        result.put("keywordCount", stats.keywordCount);
        call.resolve(result);
    }

    @PluginMethod
    public void setLockConfig(PluginCall call) {
        String lockMode = call.getString("lockMode");
        if (!BlockerStorage.isValidLockMode(lockMode)) {
            call.reject("Invalid lockMode. Expected one of: NONE, RANDOM_TEXT, TIME_LOCK, PARTNER_OTP, COOLDOWN");
            return;
        }

        Integer randomTextLength = readOptionalInt(call, "randomTextLength");
        Long lockUntilEpochMs = readOptionalLong(call, "lockUntilEpochMs");

        getStorage().setLockConfig(lockMode, randomTextLength, lockUntilEpochMs);
        call.resolve();
    }

    @PluginMethod
    public void requestCooldownUnlock(PluginCall call) {
        Long unlockAtEpochMs = readOptionalLong(call, "unlockAtEpochMs");
        if (unlockAtEpochMs == null || unlockAtEpochMs <= 0L) {
            call.reject("Missing required positive number parameter: unlockAtEpochMs");
            return;
        }
        boolean scheduled = getStorage().requestCooldownUnlock(unlockAtEpochMs);
        if (!scheduled) {
            call.reject("Cooldown lock is not active");
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void cancelCooldownUnlock(PluginCall call) {
        getStorage().cancelCooldownUnlock();
        call.resolve();
    }

    @PluginMethod
    public void clearLock(PluginCall call) {
        getStorage().clearLock();
        call.resolve();
    }

    @PluginMethod
    public void setStealthAlias(PluginCall call) {
        String alias = call.getString("alias");
        if (!BlockerStorage.isValidStealthAlias(alias)) {
            call.reject("Invalid alias. Expected one of: DEFAULT, NOTES, CALC");
            return;
        }

        Context context = getContext().getApplicationContext();
        PackageManager pm = context.getPackageManager();
        String pkg = context.getPackageName();

        ComponentName defaultAlias = new ComponentName(pkg, ALIAS_CLASS_DEFAULT);
        ComponentName notesAlias = new ComponentName(pkg, ALIAS_CLASS_NOTES);
        ComponentName calcAlias = new ComponentName(pkg, ALIAS_CLASS_CALC);

        ComponentName target;
        if (BlockerStorage.ALIAS_NOTES.equals(alias)) {
            target = notesAlias;
        } else if (BlockerStorage.ALIAS_CALC.equals(alias)) {
            target = calcAlias;
        } else {
            target = defaultAlias;
        }

        // Enable target launcher alias first so the app always keeps a valid launcher entry.
        pm.setComponentEnabledSetting(
                target,
                PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                PackageManager.DONT_KILL_APP
        );

        ComponentName[] allAliases = new ComponentName[]{defaultAlias, notesAlias, calcAlias};
        for (ComponentName candidate : allAliases) {
            if (!candidate.equals(target)) {
                pm.setComponentEnabledSetting(
                        candidate,
                        PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                        PackageManager.DONT_KILL_APP
                );
            }
        }

        getStorage().setStealthAlias(alias);
        call.resolve();
    }

    @PluginMethod
    public void setBiometricLockEnabled(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("Missing required boolean parameter: enabled");
            return;
        }
        getStorage().setBiometricLockEnabled(enabled);
        call.resolve();
    }

    @PluginMethod
    public void isBiometricAvailable(PluginCall call) {
        BiometricManager biometricManager = BiometricManager.from(getContext());
        int status = biometricManager.canAuthenticate(getAllowedBiometricAuthenticators());
        JSObject result = new JSObject();
        result.put("available", status == BiometricManager.BIOMETRIC_SUCCESS);
        call.resolve(result);
    }

    @PluginMethod
    public void authenticateBiometric(PluginCall call) {
        Activity rawActivity = getActivity();
        if (!(rawActivity instanceof FragmentActivity)) {
            JSObject result = new JSObject();
            result.put("authenticated", false);
            call.resolve(result);
            return;
        }

        FragmentActivity activity = (FragmentActivity) rawActivity;
        String title = call.getString("title");
        if (title == null || title.trim().isEmpty()) {
            title = "Unlock";
        }
        String subtitle = call.getString("subtitle");

        final String finalTitle = title.trim();
        final String finalSubtitle = (subtitle != null && !subtitle.trim().isEmpty()) ? subtitle.trim() : null;
        final AtomicBoolean settled = new AtomicBoolean(false);

        activity.runOnUiThread(() -> {
            try {
                BiometricPrompt.AuthenticationCallback callback =
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override
                            public void onAuthenticationSucceeded(
                                    @NonNull BiometricPrompt.AuthenticationResult result
                            ) {
                                if (settled.compareAndSet(false, true)) {
                                    JSObject out = new JSObject();
                                    out.put("authenticated", true);
                                    call.resolve(out);
                                }
                            }

                            @Override
                            public void onAuthenticationError(
                                    int errorCode,
                                    @NonNull CharSequence errString
                            ) {
                                if (settled.compareAndSet(false, true)) {
                                    JSObject out = new JSObject();
                                    out.put("authenticated", false);
                                    call.resolve(out);
                                }
                            }
                        };

                BiometricPrompt prompt = new BiometricPrompt(
                        activity,
                        ContextCompat.getMainExecutor(activity),
                        callback
                );

                BiometricPrompt.PromptInfo.Builder builder = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(finalTitle)
                        .setAllowedAuthenticators(getAllowedBiometricAuthenticators());
                if (finalSubtitle != null) {
                    builder.setSubtitle(finalSubtitle);
                }

                prompt.authenticate(builder.build());
            } catch (RuntimeException ex) {
                if (settled.compareAndSet(false, true)) {
                    JSObject out = new JSObject();
                    out.put("authenticated", false);
                    call.resolve(out);
                }
            }
        });
    }

    @PluginMethod
    public void configureEndpoints(PluginCall call) {
        String apiBaseUrl = call.getString("apiBaseUrl");
        String fallbackDiscoveryUrl = call.getString("fallbackDiscoveryUrl");
        boolean isDebugBuild = (getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        getStorage().configureEndpoints(apiBaseUrl, fallbackDiscoveryUrl, isDebugBuild);
        JSObject result = new JSObject();
        result.put("activeApiBaseUrl", getStorage().getActiveApiBaseUrl());
        call.resolve(result);
    }

    @PluginMethod
    public void syncNow(PluginCall call) {
        Context appContext = getContext().getApplicationContext();
        SYNC_EXECUTOR.execute(() -> {
            BlocklistSyncWorker.SyncOutcome outcome = BlocklistSyncWorker.syncNowBlocking(appContext);
            JSObject result = new JSObject();
            result.put("ok", outcome.ok);
            result.put("updated", outcome.updated);
            result.put("notModified", outcome.notModified);
            result.put("failoverUsed", outcome.failoverUsed);
            result.put("baseDomainCount", outcome.baseDomainCount);
            result.put("version", outcome.version);
            result.put("lastSyncEpochMs", outcome.lastSyncEpochMs);
            result.put("activeApiBaseUrl", outcome.activeApiBaseUrl);
            result.put("errorCode", outcome.errorCode != null ? outcome.errorCode : JSONObject.NULL);
            call.resolve(result);
        });
    }

    @PluginMethod
    public void getCachedContentBundle(PluginCall call) {
        String lang = call.getString("lang", "fa");
        String rawJson = getStorage().getCachedContentBundle(lang);
        JSObject result = new JSObject();
        result.put("rawJson", rawJson != null ? rawJson : JSONObject.NULL);
        call.resolve(result);
    }

    @PluginMethod
    public void recordAuthoritativeTime(PluginCall call) {
        Long utcEpochMs = readOptionalLong(call, "utcEpochMs");
        if (utcEpochMs == null || utcEpochMs <= 0L) {
            call.reject("Missing required positive number parameter: utcEpochMs");
            return;
        }
        BlockerStorage storage = getStorage();
        storage.recordAuthoritativeTime(utcEpochMs);
        JSObject result = new JSObject();
        result.put("effectiveNowEpochMs", storage.getEffectiveNowEpochMs());
        call.resolve(result);
    }

    @PluginMethod
    public void syncCohortTopicSubscription(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("Missing required boolean parameter: enabled");
            return;
        }
        String requestedTopic = call.getString("topic");
        Context appContext = getContext().getApplicationContext();
        ShieldStrikeMessagingService.ensureNotificationChannel(appContext);

        // Gracefully handle FOSS builds without google-services.json present.
        boolean firebaseReady = !FirebaseApp.getApps(appContext).isEmpty();
        if (!firebaseReady) {
            try {
                firebaseReady = FirebaseApp.initializeApp(appContext) != null;
            } catch (RuntimeException ignored) {
                firebaseReady = false;
            }
        }
        if (!firebaseReady) {
            JSObject out = new JSObject();
            out.put("ok", false);
            out.put("configured", false);
            out.put("subscribed", false);
            out.put("activeTopic", JSONObject.NULL);
            call.resolve(out);
            return;
        }

        BlockerStorage storage = getStorage();
        String previousTopic = storage.getSubscribedCohortTopic();
        FirebaseMessaging messaging = FirebaseMessaging.getInstance();

        if (!enabled) {
            if (previousTopic == null) {
                JSObject out = new JSObject();
                out.put("ok", true);
                out.put("configured", true);
                out.put("subscribed", false);
                out.put("activeTopic", JSONObject.NULL);
                call.resolve(out);
                return;
            }
            messaging.unsubscribeFromTopic(previousTopic).addOnCompleteListener(task -> {
                if (task.isSuccessful()) {
                    storage.setSubscribedCohortTopic(null);
                }
                JSObject out = new JSObject();
                out.put("ok", task.isSuccessful());
                out.put("configured", true);
                out.put("subscribed", !task.isSuccessful());
                String current = storage.getSubscribedCohortTopic();
                out.put("activeTopic", current != null ? current : JSONObject.NULL);
                call.resolve(out);
            });
            return;
        }

        if (!BlockerStorage.isValidCohortTopic(requestedTopic)) {
            call.reject("Invalid cohort topic name");
            return;
        }

        if (previousTopic != null && !previousTopic.equals(requestedTopic)) {
            messaging.unsubscribeFromTopic(previousTopic);
        }

        messaging.subscribeToTopic(requestedTopic).addOnCompleteListener(task -> {
            if (task.isSuccessful()) {
                storage.setSubscribedCohortTopic(requestedTopic);
            }
            JSObject out = new JSObject();
            out.put("ok", task.isSuccessful());
            out.put("configured", true);
            out.put("subscribed", task.isSuccessful());
            String current = storage.getSubscribedCohortTopic();
            out.put("activeTopic", current != null ? current : JSONObject.NULL);
            call.resolve(out);
        });
    }

    @PluginMethod
    public void consumePendingAction(PluginCall call) {
        String action = getStorage().consumePendingAction();
        JSObject result = new JSObject();
        result.put("action", action != null ? action : JSONObject.NULL);
        call.resolve(result);
    }

    // -------------------------------------------------------------------------
    // Phase 3: Social Media Guard & Opt-In Local DNS VPN
    // -------------------------------------------------------------------------

    @PluginMethod
    public void getSocialAndVpnConfig(PluginCall call) {
        Context context = getContext();
        BlockerStorage storage = getStorage();
        boolean vpnPermissionGranted = OptionalLocalVpnService.isVpnPermissionGranted(context);
        if (storage.isLocalVpnEnabled() && !vpnPermissionGranted) {
            storage.setLocalVpnEnabled(false);
        }
        call.resolve(buildSocialAndVpnJson(
                storage.getSocialAndVpnConfig(),
                OptionalLocalVpnService.isRunning(),
                vpnPermissionGranted
        ));
    }

    @PluginMethod
    public void setSocialGuardConfig(PluginCall call) {
        BlockerStorage storage = getStorage();
        Boolean igBlockReels = readOptionalBoolean(call, "igBlockReels");
        Boolean igBlockExplore = readOptionalBoolean(call, "igBlockExplore");
        Boolean igKeywordGuard = readOptionalBoolean(call, "igKeywordGuard");
        Boolean igDoomscrollEnabled = readOptionalBoolean(call, "igDoomscrollEnabled");
        Integer igDoomscrollMinutes = readOptionalInt(call, "igDoomscrollMinutes");
        Boolean tgKeywordGuard = readOptionalBoolean(call, "tgKeywordGuard");

        BlockerStorage.SocialAndVpnConfig updated = storage.setSocialGuardConfig(
                igBlockReels,
                igBlockExplore,
                igKeywordGuard,
                igDoomscrollEnabled,
                igDoomscrollMinutes,
                tgKeywordGuard
        );

        call.resolve(buildSocialAndVpnJson(
                updated,
                OptionalLocalVpnService.isRunning(),
                OptionalLocalVpnService.isVpnPermissionGranted(getContext())
        ));
    }

    @PluginMethod
    public void requestVpnPermission(PluginCall call) {
        Context context = getContext();
        Intent prepareIntent = VpnService.prepare(context);
        if (prepareIntent == null) {
            JSObject out = new JSObject();
            out.put("granted", true);
            call.resolve(out);
            return;
        }
        startActivityForResult(call, prepareIntent, "handleVpnPermissionResult");
    }

    @ActivityCallback
    private void handleVpnPermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        boolean granted = (result != null && result.getResultCode() == Activity.RESULT_OK)
                || OptionalLocalVpnService.isVpnPermissionGranted(getContext());
        JSObject out = new JSObject();
        out.put("granted", granted);
        call.resolve(out);
    }

    @PluginMethod
    public void setLocalVpnEnabled(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("Missing required boolean parameter: enabled");
            return;
        }
        Boolean safeSearchEnabled = readOptionalBoolean(call, "safeSearchEnabled");
        Context context = getContext();
        BlockerStorage storage = getStorage();

        if (safeSearchEnabled != null) {
            storage.setVpnSafeSearchEnabled(safeSearchEnabled);
        }

        if (!enabled) {
            storage.setLocalVpnEnabled(false);
            OptionalLocalVpnService.stopService(context);
            JSObject out = new JSObject();
            out.put("ok", true);
            out.put("permissionRequired", false);
            out.put("config", buildSocialAndVpnJson(
                    storage.getSocialAndVpnConfig(),
                    false,
                    OptionalLocalVpnService.isVpnPermissionGranted(context)
            ));
            call.resolve(out);
            return;
        }

        boolean permissionGranted = OptionalLocalVpnService.isVpnPermissionGranted(context);
        if (!permissionGranted) {
            storage.setLocalVpnEnabled(false);
            JSObject out = new JSObject();
            out.put("ok", false);
            out.put("permissionRequired", true);
            out.put("config", buildSocialAndVpnJson(
                    storage.getSocialAndVpnConfig(),
                    OptionalLocalVpnService.isRunning(),
                    false
            ));
            call.resolve(out);
            return;
        }

        storage.setLocalVpnEnabled(true);
        boolean started;
        try {
            OptionalLocalVpnService.startService(context);
            started = true;
        } catch (RuntimeException ex) {
            storage.setLocalVpnEnabled(false);
            started = false;
        }

        JSObject out = new JSObject();
        out.put("ok", started);
        out.put("permissionRequired", false);
        out.put("config", buildSocialAndVpnJson(
                storage.getSocialAndVpnConfig(),
                started,
                true
        ));
        call.resolve(out);
    }

    private static JSObject buildSocialAndVpnJson(
            BlockerStorage.SocialAndVpnConfig config,
            boolean localVpnRunning,
            boolean vpnPermissionGranted
    ) {
        JSObject obj = new JSObject();
        obj.put("igBlockReels", config.igBlockReels);
        obj.put("igBlockExplore", config.igBlockExplore);
        obj.put("igKeywordGuard", config.igKeywordGuard);
        obj.put("igDoomscrollEnabled", config.igDoomscrollEnabled);
        obj.put("igDoomscrollMinutes", config.igDoomscrollMinutes);
        obj.put("tgKeywordGuard", config.tgKeywordGuard);
        obj.put("localVpnEnabled", config.localVpnEnabled);
        obj.put("localVpnRunning", localVpnRunning);
        obj.put("vpnSafeSearchEnabled", config.vpnSafeSearchEnabled);
        obj.put("vpnPermissionGranted", vpnPermissionGranted);
        return obj;
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    private static int getAllowedBiometricAuthenticators() {
        // AndroidX Biometric 1.1.0 only supports BIOMETRIC_STRONG | DEVICE_CREDENTIAL on API 30+.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return BiometricManager.Authenticators.BIOMETRIC_STRONG
                    | BiometricManager.Authenticators.BIOMETRIC_WEAK
                    | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
        }
        return BiometricManager.Authenticators.BIOMETRIC_WEAK
                | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
    }

    private static boolean isAccessibilityServiceEnabled(Context context) {
        try {
            int enabledFlag = Settings.Secure.getInt(
                    context.getContentResolver(),
                    Settings.Secure.ACCESSIBILITY_ENABLED,
                    0
            );
            if (enabledFlag != 1) {
                return false;
            }
            String enabledServices = Settings.Secure.getString(
                    context.getContentResolver(),
                    Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            );
            if (enabledServices == null || enabledServices.isEmpty()) {
                return false;
            }

            ComponentName expected = new ComponentName(context, BlockerAccessibilityService.class);
            String fullFlat = expected.flattenToString();
            String shortFlat = expected.flattenToShortString();

            TextUtils.SimpleStringSplitter splitter = new TextUtils.SimpleStringSplitter(':');
            splitter.setString(enabledServices);
            while (splitter.hasNext()) {
                String entry = splitter.next();
                if (entry.equalsIgnoreCase(fullFlat) || entry.equalsIgnoreCase(shortFlat)) {
                    return true;
                }
            }
            return false;
        } catch (SecurityException ex) {
            return BlockerAccessibilityService.isServiceRunning();
        }
    }

    private static boolean isDeviceAdminEnabled(Context context) {
        DevicePolicyManager dpm = (DevicePolicyManager) context.getSystemService(Context.DEVICE_POLICY_SERVICE);
        if (dpm == null) {
            return false;
        }
        return dpm.isAdminActive(BlockerDeviceAdminReceiver.getComponentName(context));
    }

    private static List<String> toStringList(JSArray array) {
        int len = array.length();
        List<String> list = new ArrayList<>(len);
        for (int i = 0; i < len; i++) {
            Object item = array.opt(i);
            if (item instanceof String) {
                list.add((String) item);
            }
        }
        return list;
    }

    private static Boolean readOptionalBoolean(PluginCall call, String key) {
        Object raw = call.getData().opt(key);
        if (raw instanceof Boolean) {
            return (Boolean) raw;
        }
        return null;
    }

    private static Integer readOptionalInt(PluginCall call, String key) {
        Object raw = call.getData().opt(key);
        if (raw instanceof Number) {
            return ((Number) raw).intValue();
        }
        return null;
    }

    private static Long readOptionalLong(PluginCall call, String key) {
        Object raw = call.getData().opt(key);
        if (raw instanceof Number) {
            return ((Number) raw).longValue();
        }
        return null;
    }
}
