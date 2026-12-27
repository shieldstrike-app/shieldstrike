package io.github.shieldstrike.app.service;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Locale;
import java.util.Map;

import io.github.shieldstrike.app.MainActivity;
import io.github.shieldstrike.app.R;

/**
 * Zero-PII Firebase Cloud Messaging receiver for anonymous cohort topic announcements.
 *
 * <p>Individual device FCM tokens are NEVER transmitted to any backend server.
 * Incoming topic notifications are displayed on a private-visibility channel with
 * discreet neutral lock-screen copy.
 */
public final class ShieldStrikeMessagingService extends FirebaseMessagingService {

    public static final String CHANNEL_ID = "shieldstrike_focus_notes";
    private static final int TOPIC_NOTIFICATION_ID = 2001;

    public static void ensureNotificationChannel(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) {
            return;
        }
        boolean isFa = "fa".equalsIgnoreCase(Locale.getDefault().getLanguage());
        String name = isFa ? "یادداشت‌های روزانه تمرکز" : "Daily Focus Notes";
        String description = isFa
                ? "یادآوری‌های کوتاه و محرمانه روزانه"
                : "Discreet daily focus notes and anonymous cohort updates";

        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                name,
                NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.setDescription(description);
        channel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(channel);
    }

    @Override
    public void onNewToken(@NonNull String token) {
        // Zero-PII invariant: individual device registration tokens are never uploaded.
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        Context appContext = getApplicationContext();
        ensureNotificationChannel(appContext);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ContextCompat.checkSelfPermission(appContext, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return;
        }

        boolean isFa = "fa".equalsIgnoreCase(Locale.getDefault().getLanguage());
        String defaultTitle = isFa ? "یادداشت روزانه شما آماده است" : "Your daily note is ready";
        String defaultBody = isFa
                ? "برای مطالعه نکته کوتاه امروز لمس کنید."
                : "Tap to open today's focus note.";

        String title = defaultTitle;
        String body = defaultBody;

        RemoteMessage.Notification notif = remoteMessage.getNotification();
        if (notif != null) {
            if (notif.getTitle() != null && !notif.getTitle().trim().isEmpty()) {
                title = notif.getTitle().trim();
            }
            if (notif.getBody() != null && !notif.getBody().trim().isEmpty()) {
                body = notif.getBody().trim();
            }
        } else {
            Map<String, String> data = remoteMessage.getData();
            String dataTitle = data.get("title");
            String dataBody = data.get("body");
            if (dataTitle != null && !dataTitle.trim().isEmpty()) {
                title = dataTitle.trim();
            }
            if (dataBody != null && !dataBody.trim().isEmpty()) {
                body = dataBody.trim();
            }
        }

        Intent openIntent = new Intent(appContext, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent contentIntent = PendingIntent.getActivity(appContext, TOPIC_NOTIFICATION_ID, openIntent, flags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(appContext, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_shield)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setAutoCancel(true)
                .setContentIntent(contentIntent);

        NotificationManagerCompat.from(appContext).notify(TOPIC_NOTIFICATION_ID, builder.build());
    }
}
