package io.github.shieldstrike.app.debug;

import android.app.admin.DevicePolicyManager;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.util.Log;

import io.github.shieldstrike.app.core.BlockerStorage;
import io.github.shieldstrike.app.receiver.BlockerDeviceAdminReceiver;

/**
 * Strictly debug-only ADB escape hatch for physical-device testing.
 *
 * <p>Lives exclusively in the {@code src/debug} source set so it is never compiled into
 * or declared in release builds. Trigger via:
 * <pre>
 * adb shell am broadcast \
 *   -a io.github.shieldstrike.DEBUG_ESCAPE \
 *   -n io.github.shieldstrike.app/io.github.shieldstrike.app.debug.DebugEscapeReceiver
 * </pre>
 */
public final class DebugEscapeReceiver extends BroadcastReceiver {

    public static final String ACTION_DEBUG_ESCAPE = "io.github.shieldstrike.DEBUG_ESCAPE";
    private static final String TAG = "ShieldStrikeDebug";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null || !ACTION_DEBUG_ESCAPE.equals(intent.getAction())) {
            return;
        }

        boolean isDebuggable = (context.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        if (!isDebuggable) {
            return;
        }

        BlockerStorage storage = BlockerStorage.getInstance(context);
        storage.clearLock();
        storage.setProtectionActive(false);

        boolean removedAdmin = false;
        DevicePolicyManager dpm = (DevicePolicyManager) context.getSystemService(Context.DEVICE_POLICY_SERVICE);
        ComponentName adminComponent = BlockerDeviceAdminReceiver.getComponentName(context);
        if (dpm != null && dpm.isAdminActive(adminComponent)) {
            dpm.removeActiveAdmin(adminComponent);
            removedAdmin = true;
        }

        Log.i(
                TAG,
                "DEBUG_ESCAPE executed: lock cleared, protectionActive=false, deviceAdminRemoved=" + removedAdmin
        );
    }
}
