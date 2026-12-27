package io.github.shieldstrike.app.service;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.net.VpnService;
import android.os.Build;
import android.os.ParcelFileDescriptor;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

import io.github.shieldstrike.app.MainActivity;
import io.github.shieldstrike.app.R;
import io.github.shieldstrike.app.core.BlockerStorage;

/**
 * Strictly opt-in (OFF by default) on-device Local DNS VPN Service in pure Java.
 *
 * <p>Routes ONLY DNS traffic ({@code 10.66.66.1/32}) through a local TUN interface so regular
 * network traffic never transits the TUN, keeping battery and throughput impact negligible:
 * <ul>
 *   <li>Blocked domains ({@link BlockerStorage#isBlockedHost(String)}) immediately receive
 *       {@code NXDOMAIN} and increment {@code blockedAttemptsCount} + today's 28-day bucket.</li>
 *   <li>When SafeSearch Enforcement is ON, Google, Bing, and YouTube DNS queries resolve directly
 *       to their official SafeSearch / Restricted Mode VIPs.</li>
 *   <li>Allowed DNS queries are forwarded directly upstream via {@link #protect(DatagramSocket)}
 *       — zero ShieldStrike proxy servers, zero browsing logs leaving the device.</li>
 *   <li>Gracefully handles {@link #onRevoke()} when the user activates another VPN app.</li>
 * </ul>
 */
public class OptionalLocalVpnService extends VpnService {

    public static final String ACTION_START = "io.github.shieldstrike.app.action.VPN_START";
    public static final String ACTION_STOP = "io.github.shieldstrike.app.action.VPN_STOP";

    public static final String CHANNEL_ID = "shieldstrike_local_vpn";
    private static final int NOTIFICATION_ID = 4103;

    private static final String TUN_ADDRESS = "10.66.66.2";
    private static final String VIRTUAL_DNS_SERVER = "10.66.66.1";
    private static final int TUN_MTU = 1500;
    private static final int MAX_PACKET_SIZE = 32767;
    private static final int UPSTREAM_TIMEOUT_MS = 2500;
    private static final String[] UPSTREAM_RESOLVERS = new String[]{"1.1.1.1", "8.8.8.8"};

    private static volatile boolean running = false;

    private final AtomicBoolean active = new AtomicBoolean(false);
    private final Object tunWriteLock = new Object();

    @Nullable
    private volatile ParcelFileDescriptor tunInterface;
    @Nullable
    private volatile FileOutputStream tunOutput;
    @Nullable
    private volatile Thread readerThread;
    @Nullable
    private volatile ExecutorService forwardPool;

    public static boolean isRunning() {
        return running;
    }

    public static boolean isVpnPermissionGranted(@NonNull Context context) {
        return VpnService.prepare(context.getApplicationContext()) == null;
    }

    public static void startService(@NonNull Context context) {
        Intent intent = new Intent(context, OptionalLocalVpnService.class);
        intent.setAction(ACTION_START);
        ContextCompat.startForegroundService(context, intent);
    }

    public static void stopService(@NonNull Context context) {
        if (!running) {
            return;
        }
        Intent intent = new Intent(context, OptionalLocalVpnService.class);
        intent.setAction(ACTION_STOP);
        try {
            context.startService(intent);
        } catch (RuntimeException ignored) {
            // Safe if system already stopped the service.
        }
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;
        if (ACTION_STOP.equals(action)) {
            stopVpnInternal(false);
            stopSelf();
            return START_NOT_STICKY;
        }

        BlockerStorage storage = BlockerStorage.getInstance(this);
        if (!storage.isLocalVpnEnabled() || VpnService.prepare(this) != null) {
            storage.setLocalVpnEnabled(false);
            stopVpnInternal(false);
            stopSelf();
            return START_NOT_STICKY;
        }

        startForegroundStealth();
        if (!startVpnTunnel(storage)) {
            storage.setLocalVpnEnabled(false);
            stopVpnInternal(false);
            stopSelf();
            return START_NOT_STICKY;
        }
        return START_STICKY;
    }

    @Override
    public void onRevoke() {
        // Triggered cleanly when the user activates another VPN app or revokes VPN consent.
        BlockerStorage.getInstance(this).setLocalVpnEnabled(false);
        stopVpnInternal(true);
        stopSelf();
        super.onRevoke();
    }

    @Override
    public void onDestroy() {
        stopVpnInternal(false);
        super.onDestroy();
    }

    private void startForegroundStealth() {
        ensureNotificationChannel(this);

        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
                this,
                NOTIFICATION_ID,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_shield)
                .setContentTitle(getString(R.string.vpn_notification_title))
                .setContentText(getString(R.string.vpn_notification_body))
                .setOngoing(true)
                .setSilent(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setContentIntent(contentIntent)
                .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            );
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private synchronized boolean startVpnTunnel(@NonNull BlockerStorage storage) {
        if (active.get() && tunInterface != null) {
            running = true;
            return true;
        }

        try {
            Builder builder = new Builder()
                    .setSession(getString(R.string.vpn_notification_channel_name))
                    .setMtu(TUN_MTU)
                    .addAddress(TUN_ADDRESS, 32)
                    .addDnsServer(VIRTUAL_DNS_SERVER)
                    // Route ONLY the virtual DNS IP into the TUN so non-DNS traffic stays native.
                    .addRoute(VIRTUAL_DNS_SERVER, 32)
                    .setBlocking(true);

            try {
                builder.addDisallowedApplication(getPackageName());
            } catch (PackageManager.NameNotFoundException ignored) {
                // Safe fallback: upstream DatagramSockets are still explicitly protected via protect().
            }

            ParcelFileDescriptor pfd = builder.establish();
            if (pfd == null) {
                return false;
            }

            this.tunInterface = pfd;
            this.tunOutput = new FileOutputStream(pfd.getFileDescriptor());
            this.forwardPool = Executors.newFixedThreadPool(4, runnable -> {
                Thread t = new Thread(runnable, "shieldstrike-dns-fwd");
                t.setDaemon(true);
                return t;
            });
            this.active.set(true);
            running = true;

            Thread worker = new Thread(() -> runTunLoop(pfd, storage), "shieldstrike-dns-tun");
            worker.setDaemon(true);
            this.readerThread = worker;
            worker.start();
            return true;
        } catch (RuntimeException ex) {
            stopVpnInternal(false);
            return false;
        }
    }

    private void runTunLoop(@NonNull ParcelFileDescriptor pfd, @NonNull BlockerStorage storage) {
        storage.awaitBaseLoaded(2000L);
        byte[] packetBuffer = new byte[MAX_PACKET_SIZE];
        try (FileInputStream input = new FileInputStream(pfd.getFileDescriptor())) {
            while (active.get()) {
                int length = input.read(packetBuffer);
                if (length <= 0) {
                    if (length < 0) {
                        break;
                    }
                    continue;
                }
                handleIncomingPacket(packetBuffer, length, storage);
            }
        } catch (IOException ignored) {
            // Expected when TUN descriptor is closed cleanly on stop or onRevoke().
        } finally {
            running = false;
        }
    }

    private void handleIncomingPacket(
            @NonNull byte[] packet,
            int length,
            @NonNull BlockerStorage storage
    ) {
        DnsPacketHandler.UdpPacket udp = DnsPacketHandler.parseIpv4UdpPacket(packet, length);
        if (udp == null || udp.dstPort != DnsPacketHandler.DNS_PORT) {
            return;
        }

        DnsPacketHandler.DnsQuery query = DnsPacketHandler.parseDnsQuery(udp.payload, udp.payload.length);
        if (query == null) {
            return;
        }

        // 1. Block domains matching baseDomains OR customDomains (subdomains included).
        if (storage.isBlockedHost(query.qname)) {
            storage.incrementBlockedAttempts();
            byte[] nxdomain = DnsPacketHandler.buildNxdomainResponse(udp.payload, query);
            if (nxdomain != null) {
                writeDnsResponseToTun(udp, nxdomain, nxdomain.length);
            }
            return;
        }

        // 2. Enforce SafeSearch / Restricted Mode VIPs when enabled.
        if (storage.isVpnSafeSearchEnabled()) {
            DnsPacketHandler.SafeSearchTarget target = DnsPacketHandler.matchSafeSearchTarget(query.qname);
            if (target != null) {
                byte[] safeResp = DnsPacketHandler.buildSafeSearchResponse(udp.payload, query, target);
                if (safeResp != null) {
                    writeDnsResponseToTun(udp, safeResp, safeResp.length);
                    return;
                }
            }
        }

        // 3. Forward allowed queries directly upstream via a protected DatagramSocket.
        ExecutorService pool = this.forwardPool;
        if (pool != null && !pool.isShutdown()) {
            pool.execute(() -> forwardUpstreamDns(udp));
        }
    }

    private void forwardUpstreamDns(@NonNull DnsPacketHandler.UdpPacket request) {
        if (!active.get()) {
            return;
        }
        for (String resolverIp : UPSTREAM_RESOLVERS) {
            if (!active.get()) {
                return;
            }
            try (DatagramSocket socket = new DatagramSocket()) {
                if (!protect(socket)) {
                    return;
                }
                socket.setSoTimeout(UPSTREAM_TIMEOUT_MS);
                InetAddress targetAddr = InetAddress.getByName(resolverIp);
                DatagramPacket outPacket = new DatagramPacket(
                        request.payload,
                        request.payload.length,
                        targetAddr,
                        DnsPacketHandler.DNS_PORT
                );
                socket.send(outPacket);

                byte[] respBuf = new byte[4096];
                DatagramPacket inPacket = new DatagramPacket(respBuf, respBuf.length);
                socket.receive(inPacket);

                int respLen = inPacket.getLength();
                if (respLen >= DnsPacketHandler.DNS_HEADER_LENGTH) {
                    writeDnsResponseToTun(request, respBuf, respLen);
                    return;
                }
            } catch (IOException ignored) {
                // Fall through to secondary upstream resolver.
            }
        }
    }

    private void writeDnsResponseToTun(
            @NonNull DnsPacketHandler.UdpPacket request,
            @NonNull byte[] dnsPayload,
            int dnsLength
    ) {
        byte[] responsePacket = DnsPacketHandler.buildIpv4UdpResponse(request, dnsPayload, dnsLength);
        if (responsePacket == null) {
            return;
        }
        synchronized (tunWriteLock) {
            FileOutputStream out = this.tunOutput;
            if (!active.get() || out == null) {
                return;
            }
            try {
                out.write(responsePacket);
            } catch (IOException ignored) {
                // TUN closed concurrently during shutdown.
            }
        }
    }

    private synchronized void stopVpnInternal(boolean revoked) {
        active.set(false);
        running = false;

        ExecutorService pool = this.forwardPool;
        this.forwardPool = null;
        if (pool != null) {
            pool.shutdownNow();
        }

        synchronized (tunWriteLock) {
            FileOutputStream out = this.tunOutput;
            this.tunOutput = null;
            if (out != null) {
                try {
                    out.close();
                } catch (IOException ignored) {
                    // Ignore close error.
                }
            }
        }

        ParcelFileDescriptor pfd = this.tunInterface;
        this.tunInterface = null;
        if (pfd != null) {
            try {
                pfd.close();
            } catch (IOException ignored) {
                // Ignore close error.
            }
        }

        Thread worker = this.readerThread;
        this.readerThread = null;
        if (worker != null && worker != Thread.currentThread()) {
            worker.interrupt();
        }

        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (RuntimeException ignored) {
            // Safe if service wasn't foregrounded yet (e.g. instant onRevoke).
        }
    }

    public static void ensureNotificationChannel(@NonNull Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm == null) {
            return;
        }
        if (nm.getNotificationChannel(CHANNEL_ID) != null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                context.getString(R.string.vpn_notification_channel_name),
                NotificationManager.IMPORTANCE_LOW
        );
        channel.setShowBadge(false);
        channel.setSound(null, null);
        channel.enableVibration(false);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(channel);
    }
}
