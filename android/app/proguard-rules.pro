# ShieldStrike Android R8 / ProGuard Rules (Release Build Hardening)

# Preserve annotations needed by Capacitor runtime reflection (@CapacitorPlugin, @PluginMethod, @ActivityCallback)
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,SourceFile,LineNumberTable

# Keep Capacitor bridge, plugins, and JavaScript interfaces intact
-keep @com.getcapacitor.annotation.CapacitorPlugin class * {
    <init>(...);
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
}
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
}
-keep class com.getcapacitor.** { *; }
-keep class com.capacitorjs.** { *; }

# Keep ShieldStrike native plugin, services, receivers, workers, activities, and core reflection targets
-keep class io.github.shieldstrike.app.MainActivity { *; }
-keep class io.github.shieldstrike.app.plugin.BlockerCorePlugin { *; }
-keep class io.github.shieldstrike.app.ui.BlockOverlayActivity { *; }
-keep class io.github.shieldstrike.app.service.BlockerAccessibilityService { *; }
-keep class io.github.shieldstrike.app.service.OptionalLocalVpnService { *; }
-keep class io.github.shieldstrike.app.service.ShieldStrikeMessagingService { *; }
-keep class io.github.shieldstrike.app.service.SocialMediaGuard { *; }
-keep class io.github.shieldstrike.app.service.SocialMediaGuard$* { *; }
-keep class io.github.shieldstrike.app.service.DnsPacketHandler { *; }
-keep class io.github.shieldstrike.app.service.DnsPacketHandler$* { *; }
-keep class io.github.shieldstrike.app.receiver.BlockerDeviceAdminReceiver { *; }
-keep class io.github.shieldstrike.app.receiver.BootCompletedReceiver { *; }
-keep class io.github.shieldstrike.app.worker.BlocklistSyncWorker { *; }
-keep class io.github.shieldstrike.app.worker.BlocklistSyncWorker$* { *; }
-keep class io.github.shieldstrike.app.core.BlockerStorage { *; }
-keep class io.github.shieldstrike.app.core.BlockerStorage$* { *; }
-keep class io.github.shieldstrike.app.core.EndpointDiscoveryValidator { *; }
-keep class io.github.shieldstrike.app.core.EndpointDiscoveryValidator$* { *; }

# Keep AndroidX WorkManager Worker reflection constructors
-keep public class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}

# Keep WebView @JavascriptInterface callbacks
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
