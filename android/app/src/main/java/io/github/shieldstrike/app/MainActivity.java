package io.github.shieldstrike.app;

import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;

import com.getcapacitor.BridgeActivity;

import io.github.shieldstrike.app.plugin.BlockerCorePlugin;
import io.github.shieldstrike.app.service.ShieldStrikeMessagingService;
import io.github.shieldstrike.app.worker.BlocklistSyncWorker;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(BlockerCorePlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            setRecentsScreenshotEnabled(false);
        }
        ShieldStrikeMessagingService.ensureNotificationChannel(this);
        BlocklistSyncWorker.schedulePeriodic(this);
    }
}
