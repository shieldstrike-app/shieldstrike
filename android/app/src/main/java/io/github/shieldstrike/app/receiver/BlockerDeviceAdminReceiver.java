package io.github.shieldstrike.app.receiver;

import android.app.admin.DeviceAdminReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import io.github.shieldstrike.app.R;
import io.github.shieldstrike.app.core.BlockerStorage;

/**
 * Device Administrator receiver preventing unauthorized direct uninstallation while active.
 *
 * <p>Uses a minimal policy footprint (no wipe-data or invasive device-control policies) and
 * returns a firm, discreet bilingual notice when deactivation is attempted.
 */
public class BlockerDeviceAdminReceiver extends DeviceAdminReceiver {

    public static ComponentName getComponentName(@NonNull Context context) {
        return new ComponentName(context.getApplicationContext(), BlockerDeviceAdminReceiver.class);
    }

    @Override
    public void onEnabled(@NonNull Context context, @NonNull Intent intent) {
        super.onEnabled(context, intent);
    }

    @Nullable
    @Override
    public CharSequence onDisableRequested(@NonNull Context context, @NonNull Intent intent) {
        BlockerStorage storage = BlockerStorage.getInstance(context);
        if (storage.isAntiTamperActive()) {
            storage.incrementLockBypassAttempts();
        }
        return context.getString(R.string.device_admin_disable_warning);
    }

    @Override
    public void onDisabled(@NonNull Context context, @NonNull Intent intent) {
        super.onDisabled(context, intent);
    }
}
