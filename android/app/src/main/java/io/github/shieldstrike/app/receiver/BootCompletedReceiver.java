package io.github.shieldstrike.app.receiver;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import io.github.shieldstrike.app.core.BlockerStorage;
import io.github.shieldstrike.app.service.OptionalLocalVpnService;
import io.github.shieldstrike.app.worker.BlocklistSyncWorker;

/**
 * Re-warms native storage caches, prunes expired daily counter buckets, and re-verifies
 * periodic WorkManager blocklist sync scheduling on device boot or app package update.
 */
public class BootCompletedReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) {
            return;
        }
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            BlockerStorage storage = BlockerStorage.getInstance(context);
            BlocklistSyncWorker.schedulePeriodic(context);
            if (storage.isLocalVpnEnabled()) {
                if (OptionalLocalVpnService.isVpnPermissionGranted(context)) {
                    try {
                        OptionalLocalVpnService.startService(context);
                    } catch (RuntimeException ignored) {
                        // Android OEM background restrictions may defer foreground VPN start until app open.
                    }
                } else {
                    storage.setLocalVpnEnabled(false);
                }
            }
        }
    }
}
