import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Hardened production Capacitor configuration aligned with WIE v1.1.1 (`capacitor-mobile`).
 * - Bundled static assets only (`webDir: 'dist'`).
 * - Production forbids cleartext HTTP traffic, mixed WebView content, and dev server URLs.
 * - Uses permanent FOSS reverse-domain ID (`io.github.shieldstrike.app`).
 */
const config: CapacitorConfig = {
  appId: 'io.github.shieldstrike.app',
  appName: 'ShieldStrike',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    captureInput: false,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_shield',
      iconColor: '#0f172a',
    },
  },
};

export default config;
