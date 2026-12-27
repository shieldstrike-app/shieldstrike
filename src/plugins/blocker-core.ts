import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type LockMode = 'NONE' | 'RANDOM_TEXT' | 'TIME_LOCK' | 'PARTNER_OTP' | 'COOLDOWN';

export type StealthAlias = 'DEFAULT' | 'NOTES' | 'CALC';

export type PendingAction = 'PANIC';

export interface DailyBlockedCount {
  /** ISO calendar date (`YYYY-MM-DD`). */
  date: string;
  /** Number of blocked attempts recorded on this day. */
  count: number;
}

export interface ServiceStatus {
  accessibilityEnabled: boolean;
  deviceAdminEnabled: boolean;
  protectionActive: boolean;
  lockMode: LockMode;
  lockUntilEpochMs: number;
  randomTextLength: number;
  lockEngaged: boolean;
  blockIncognito: boolean;
  blockedAttemptsCount: number;
  lockBypassAttemptsCount: number;
  baseDomainCount: number;
  customDomainCount: number;
  dailyBlockedCounts: DailyBlockedCount[];
  stealthAlias: StealthAlias;
  biometricLockEnabled: boolean;
  baseBlocklistVersion: string;
  lastSyncEpochMs: number;
  activeApiBaseUrl: string;
  effectiveNowEpochMs: number;
  subscribedCohortTopic?: string | null;
}

export interface LockConfigInput {
  lockMode: LockMode;
  randomTextLength?: number;
  lockUntilEpochMs?: number;
}

export interface BlocklistPayload {
  domains: string[];
  keywords: string[];
  version?: string;
}

export interface PendingActionResult {
  action: PendingAction | null;
}

export interface BiometricAvailableResult {
  available: boolean;
}

export interface BiometricAuthResult {
  authenticated: boolean;
}

export interface ConfigureEndpointsResult {
  activeApiBaseUrl: string;
}

export interface SyncNowResult {
  ok: boolean;
  updated: boolean;
  notModified: boolean;
  failoverUsed: boolean;
  baseDomainCount: number;
  version: string;
  lastSyncEpochMs: number;
  activeApiBaseUrl: string;
  errorCode: string | null;
}

export interface CachedContentResult {
  rawJson: string | null;
}

export interface AuthoritativeTimeResult {
  effectiveNowEpochMs: number;
}

export interface CohortTopicSyncResult {
  ok: boolean;
  configured: boolean;
  subscribed: boolean;
  activeTopic: string | null;
}

export interface SocialAndVpnConfig {
  igBlockReels: boolean;
  igBlockExplore: boolean;
  igKeywordGuard: boolean;
  igDoomscrollEnabled: boolean;
  igDoomscrollMinutes: number;
  tgKeywordGuard: boolean;
  localVpnEnabled: boolean;
  localVpnRunning: boolean;
  vpnSafeSearchEnabled: boolean;
  vpnPermissionGranted: boolean;
}

export interface SocialGuardConfigInput {
  igBlockReels?: boolean;
  igBlockExplore?: boolean;
  igKeywordGuard?: boolean;
  igDoomscrollEnabled?: boolean;
  igDoomscrollMinutes?: number;
  tgKeywordGuard?: boolean;
}

export interface VpnPermissionResult {
  granted: boolean;
}

export interface LocalVpnActionResult {
  ok: boolean;
  permissionRequired: boolean;
  config: SocialAndVpnConfig;
}

export interface BlockerCorePlugin {
  getServiceStatus(): Promise<ServiceStatus>;
  openAccessibilitySettings(): Promise<void>;
  requestDeviceAdmin(): Promise<void>;
  setProtectionActive(options: { active: boolean }): Promise<void>;
  setBlockIncognito(options: { enabled: boolean }): Promise<void>;
  updateBlocklist(payload: BlocklistPayload): Promise<{ domainCount: number; keywordCount: number }>;
  setLockConfig(config: LockConfigInput): Promise<void>;
  requestCooldownUnlock(options: { unlockAtEpochMs: number }): Promise<void>;
  cancelCooldownUnlock(): Promise<void>;
  clearLock(): Promise<void>;
  setStealthAlias(options: { alias: StealthAlias }): Promise<void>;
  setBiometricLockEnabled(options: { enabled: boolean }): Promise<void>;
  isBiometricAvailable(): Promise<BiometricAvailableResult>;
  authenticateBiometric(options?: { title?: string; subtitle?: string }): Promise<BiometricAuthResult>;
  configureEndpoints(options: {
    apiBaseUrl?: string;
    fallbackDiscoveryUrl?: string;
  }): Promise<ConfigureEndpointsResult>;
  syncNow(): Promise<SyncNowResult>;
  getCachedContentBundle(options: { lang: 'fa' | 'en' }): Promise<CachedContentResult>;
  recordAuthoritativeTime(options: { utcEpochMs: number }): Promise<AuthoritativeTimeResult>;
  syncCohortTopicSubscription(options: {
    enabled: boolean;
    topic?: string;
  }): Promise<CohortTopicSyncResult>;
  getSocialAndVpnConfig(): Promise<SocialAndVpnConfig>;
  setSocialGuardConfig(config: SocialGuardConfigInput): Promise<SocialAndVpnConfig>;
  requestVpnPermission(): Promise<VpnPermissionResult>;
  setLocalVpnEnabled(options: {
    enabled: boolean;
    safeSearchEnabled?: boolean;
  }): Promise<LocalVpnActionResult>;
  consumePendingAction(): Promise<PendingActionResult>;
  addListener?(
    eventName: 'pendingAction',
    listenerFunc: (event: { action: PendingAction }) => void,
  ): Promise<PluginListenerHandle>;
}

const DAILY_WINDOW_DAYS = 28;
const MIN_RANDOM_TEXT_LENGTH = 100;
const MAX_RANDOM_TEXT_LENGTH = 500;
const DEFAULT_RANDOM_TEXT_LENGTH = 150;
const MIN_DOOMSCROLL_MINUTES = 5;
const MAX_DOOMSCROLL_MINUTES = 15;
const DEFAULT_DOOMSCROLL_MINUTES = 10;
const DEFAULT_API_BASE_URL = 'https://shieldstrike.is-a.dev';

function formatLocalDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function buildEmptyDailyCounts(referenceDate: Date = new Date()): DailyBlockedCount[] {
  const result: DailyBlockedCount[] = [];
  for (let offset = DAILY_WINDOW_DAYS - 1; offset >= 0; offset -= 1) {
    const day = new Date(referenceDate);
    day.setDate(referenceDate.getDate() - offset);
    result.push({ date: formatLocalDate(day), count: 0 });
  }
  return result;
}

function clampRandomTextLength(value: number): number {
  if (value < MIN_RANDOM_TEXT_LENGTH) return MIN_RANDOM_TEXT_LENGTH;
  if (value > MAX_RANDOM_TEXT_LENGTH) return MAX_RANDOM_TEXT_LENGTH;
  return Math.trunc(value);
}

function clampDoomscrollMinutes(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_DOOMSCROLL_MINUTES;
  if (value < MIN_DOOMSCROLL_MINUTES) return MIN_DOOMSCROLL_MINUTES;
  if (value > MAX_DOOMSCROLL_MINUTES) return MAX_DOOMSCROLL_MINUTES;
  return Math.trunc(value);
}

function computeLockEngaged(lockMode: LockMode, lockUntilEpochMs: number, nowEpochMs: number): boolean {
  if (lockMode === 'TIME_LOCK') {
    return lockUntilEpochMs > 0 && nowEpochMs < lockUntilEpochMs;
  }
  if (lockMode === 'COOLDOWN') {
    return lockUntilEpochMs <= 0 || nowEpochMs < lockUntilEpochMs;
  }
  if (lockMode !== 'NONE') {
    return true;
  }
  return lockUntilEpochMs > 0 && nowEpochMs < lockUntilEpochMs;
}

export function createWebBlockerCoreMock(): BlockerCorePlugin {
  let protectionActive = false;
  let lockMode: LockMode = 'NONE';
  let lockUntilEpochMs = 0;
  let randomTextLength = DEFAULT_RANDOM_TEXT_LENGTH;
  let blockIncognito = true;
  let stealthAlias: StealthAlias = 'DEFAULT';
  let biometricLockEnabled = false;
  let pendingAction: PendingAction | null = null;
  const blockedAttemptsCount = 0;
  const lockBypassAttemptsCount = 0;
  const baseDomainCount = 0;
  let customDomainCount = 0;
  const baseBlocklistVersion = 'bundled-seed-v1';
  let lastSyncEpochMs = 0;
  let activeApiBaseUrl = DEFAULT_API_BASE_URL;
  let anchorUtcMs = 0;
  let anchorPerfMs = 0;
  let subscribedCohortTopic: string | null = null;
  let igBlockReels = false;
  let igBlockExplore = false;
  let igKeywordGuard = true;
  let igDoomscrollEnabled = false;
  let igDoomscrollMinutes = DEFAULT_DOOMSCROLL_MINUTES;
  let tgKeywordGuard = true;
  let localVpnEnabled = false;
  let vpnSafeSearchEnabled = true;
  let vpnPermissionGranted = false;

  function socialAndVpnSnapshot(): SocialAndVpnConfig {
    return {
      igBlockReels,
      igBlockExplore,
      igKeywordGuard,
      igDoomscrollEnabled,
      igDoomscrollMinutes,
      tgKeywordGuard,
      localVpnEnabled,
      localVpnRunning: localVpnEnabled,
      vpnSafeSearchEnabled,
      vpnPermissionGranted,
    };
  }

  function effectiveNowMs(): number {
    if (anchorUtcMs <= 0) {
      return Date.now();
    }
    const elapsed = Math.max(0, Math.floor(performance.now() - anchorPerfMs));
    return anchorUtcMs + elapsed;
  }

  return {
    async getServiceStatus() {
      const now = effectiveNowMs();
      return {
        accessibilityEnabled: false,
        deviceAdminEnabled: false,
        protectionActive,
        lockMode,
        lockUntilEpochMs,
        randomTextLength,
        lockEngaged: computeLockEngaged(lockMode, lockUntilEpochMs, now),
        blockIncognito,
        blockedAttemptsCount,
        lockBypassAttemptsCount,
        baseDomainCount,
        customDomainCount,
        dailyBlockedCounts: buildEmptyDailyCounts(),
        stealthAlias,
        biometricLockEnabled,
        baseBlocklistVersion,
        lastSyncEpochMs,
        activeApiBaseUrl,
        effectiveNowEpochMs: now,
        subscribedCohortTopic,
      };
    },
    async openAccessibilitySettings() {},
    async requestDeviceAdmin() {},
    async setProtectionActive({ active }) {
      protectionActive = Boolean(active);
    },
    async setBlockIncognito({ enabled }) {
      blockIncognito = Boolean(enabled);
    },
    async updateBlocklist(payload) {
      const domains = new Set(
        payload.domains.map((d) => d.trim().toLowerCase()).filter((d) => d.length > 0),
      );
      const keywords = new Set(
        payload.keywords.map((k) => k.trim().toLowerCase()).filter((k) => k.length >= 2),
      );
      customDomainCount = domains.size;
      return { domainCount: domains.size, keywordCount: keywords.size };
    },
    async setLockConfig(config) {
      lockMode = config.lockMode;
      if (config.randomTextLength !== undefined) {
        randomTextLength = clampRandomTextLength(config.randomTextLength);
      }
      if (config.lockUntilEpochMs !== undefined) {
        lockUntilEpochMs = Math.max(0, config.lockUntilEpochMs);
      } else if (lockMode !== 'TIME_LOCK') {
        lockUntilEpochMs = 0;
      }
    },
    async requestCooldownUnlock({ unlockAtEpochMs }) {
      if (lockMode === 'COOLDOWN') {
        lockUntilEpochMs = Math.max(0, unlockAtEpochMs);
      }
    },
    async cancelCooldownUnlock() {
      if (lockMode === 'COOLDOWN') {
        lockUntilEpochMs = 0;
      }
    },
    async clearLock() {
      lockMode = 'NONE';
      lockUntilEpochMs = 0;
    },
    async setStealthAlias({ alias }) {
      stealthAlias = alias;
    },
    async setBiometricLockEnabled({ enabled }) {
      biometricLockEnabled = Boolean(enabled);
    },
    async isBiometricAvailable() {
      return { available: false };
    },
    async authenticateBiometric() {
      return { authenticated: true };
    },
    async configureEndpoints({ apiBaseUrl }) {
      if (apiBaseUrl && apiBaseUrl.trim().length > 0) {
        activeApiBaseUrl = apiBaseUrl.trim().replace(/\/+$/, '');
      }
      return { activeApiBaseUrl };
    },
    async syncNow() {
      lastSyncEpochMs = effectiveNowMs();
      return {
        ok: true,
        updated: false,
        notModified: true,
        failoverUsed: false,
        baseDomainCount,
        version: baseBlocklistVersion,
        lastSyncEpochMs,
        activeApiBaseUrl,
        errorCode: null,
      };
    },
    async getCachedContentBundle() {
      return { rawJson: null };
    },
    async recordAuthoritativeTime({ utcEpochMs }) {
      if (utcEpochMs > 0) {
        anchorUtcMs = utcEpochMs;
        anchorPerfMs = performance.now();
      }
      return { effectiveNowEpochMs: effectiveNowMs() };
    },
    async syncCohortTopicSubscription({ enabled, topic }) {
      if (!enabled) {
        subscribedCohortTopic = null;
        return { ok: true, configured: true, subscribed: false, activeTopic: null };
      }
      subscribedCohortTopic = topic ?? null;
      return {
        ok: Boolean(subscribedCohortTopic),
        configured: true,
        subscribed: Boolean(subscribedCohortTopic),
        activeTopic: subscribedCohortTopic,
      };
    },
    async getSocialAndVpnConfig() {
      return socialAndVpnSnapshot();
    },
    async setSocialGuardConfig(config) {
      if (config.igBlockReels !== undefined) igBlockReels = Boolean(config.igBlockReels);
      if (config.igBlockExplore !== undefined) igBlockExplore = Boolean(config.igBlockExplore);
      if (config.igKeywordGuard !== undefined) igKeywordGuard = Boolean(config.igKeywordGuard);
      if (config.igDoomscrollEnabled !== undefined) {
        igDoomscrollEnabled = Boolean(config.igDoomscrollEnabled);
      }
      if (config.igDoomscrollMinutes !== undefined) {
        igDoomscrollMinutes = clampDoomscrollMinutes(config.igDoomscrollMinutes);
      }
      if (config.tgKeywordGuard !== undefined) tgKeywordGuard = Boolean(config.tgKeywordGuard);
      return socialAndVpnSnapshot();
    },
    async requestVpnPermission() {
      vpnPermissionGranted = true;
      return { granted: true };
    },
    async setLocalVpnEnabled({ enabled, safeSearchEnabled }) {
      if (safeSearchEnabled !== undefined) {
        vpnSafeSearchEnabled = Boolean(safeSearchEnabled);
      }
      if (!enabled) {
        localVpnEnabled = false;
        return { ok: true, permissionRequired: false, config: socialAndVpnSnapshot() };
      }
      if (!vpnPermissionGranted) {
        localVpnEnabled = false;
        return { ok: false, permissionRequired: true, config: socialAndVpnSnapshot() };
      }
      localVpnEnabled = true;
      return { ok: true, permissionRequired: false, config: socialAndVpnSnapshot() };
    },
    async consumePendingAction() {
      const current = pendingAction;
      pendingAction = null;
      return { action: current };
    },
  };
}

const webMock: BlockerCorePlugin = createWebBlockerCoreMock();

export const BlockerCore = registerPlugin<BlockerCorePlugin>('BlockerCore', {
  web: () => Promise.resolve(webMock),
});
