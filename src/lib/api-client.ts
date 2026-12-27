import type { AppLocale } from '@/i18n/locales';
import type { LockMode } from '@/plugins/blocker-core';
import {
  computeStreakBucket,
  parseContentBundleJson,
  type ContentBundle,
  type StreakBucket,
} from './offline-lessons';

export const DEFAULT_API_BASE_URL = 'https://shieldstrike.is-a.dev';
export const DEFAULT_FALLBACK_DISCOVERY_URL =
  'https://shieldstrike-app.github.io/endpoints.json';
export const APP_VERSION = '0.1.0';

export type OtpChannel = 'telegram' | 'email';
export type ReportCategory = 'adult' | 'gambling' | 'social_trigger' | 'other';

export interface DiscoveryEndpoints {
  readonly primaryApiBaseUrl: string;
  readonly mirrorBlocklistUrl: string;
  readonly mirrorContentBaseUrl: string;
  readonly donateUrl?: string;
}

export interface ServerTimeResponse {
  readonly utcEpochMs: number;
  readonly iso: string;
}

export interface SendOtpResult {
  readonly ok: boolean;
  readonly requestId?: string;
  readonly expiresInSec?: number;
  readonly channel?: OtpChannel;
  readonly errorCode?: string;
}

export interface VerifyOtpResult {
  readonly ok: boolean;
  readonly verified: boolean;
  readonly attemptsRemaining: number;
  readonly errorCode?: string;
}

export interface CohortTelemetryPayload {
  readonly anon_id: string;
  readonly locale: AppLocale;
  readonly streak_bucket: StreakBucket;
  readonly urges_blocked_delta: number;
  readonly lock_bypass_attempts_delta: number;
  readonly active_lock_modes: readonly LockMode[];
  readonly app_version: string;
}

export interface ReportWebsiteResult {
  readonly ok: boolean;
  readonly deduplicated?: boolean;
  readonly errorCode?: string;
}

const FAILOVER_THRESHOLD = 2;

export function getConfiguredApiBaseUrl(): string {
  const raw = (import.meta.env?.VITE_API_BASE_URL as string | undefined)?.trim();
  if (!raw) return DEFAULT_API_BASE_URL;
  return raw.replace(/\/+$/, '');
}

export function getConfiguredFallbackDiscoveryUrl(): string {
  const raw = (import.meta.env?.VITE_FALLBACK_DISCOVERY_URL as string | undefined)?.trim();
  return raw || DEFAULT_FALLBACK_DISCOVERY_URL;
}

function validateStrictHttpsUrl(raw: unknown, stripTrailingSlash: boolean): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || !host.includes('.')) {
      return null;
    }
    return stripTrailingSlash ? trimmed.replace(/\/+$/, '') : trimmed;
  } catch {
    return null;
  }
}

export function validateEndpointsManifest(raw: unknown): DiscoveryEndpoints | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const primaryApiBaseUrl = validateStrictHttpsUrl(rec.primaryApiBaseUrl, true);
  const mirrorBlocklistUrl = validateStrictHttpsUrl(rec.mirrorBlocklistUrl, false);
  const mirrorContentBaseUrl = validateStrictHttpsUrl(rec.mirrorContentBaseUrl, true);
  if (!primaryApiBaseUrl || !mirrorBlocklistUrl || !mirrorContentBaseUrl) {
    return null;
  }
  let donateUrl: string | undefined;
  if (rec.donateUrl !== undefined && rec.donateUrl !== null && rec.donateUrl !== '') {
    const validated = validateStrictHttpsUrl(rec.donateUrl, true);
    if (!validated) return null;
    donateUrl = validated;
  }
  return {
    primaryApiBaseUrl,
    mirrorBlocklistUrl,
    mirrorContentBaseUrl,
    ...(donateUrl ? { donateUrl } : {}),
  };
}

export function generateAnonUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function buildCohortTelemetryPayload(input: {
  anonId: string;
  locale: AppLocale;
  streakDays: number;
  urgesBlockedDelta: number;
  lockBypassAttemptsDelta: number;
  activeLockMode: LockMode;
  lockEngaged: boolean;
  appVersion?: string;
}): CohortTelemetryPayload {
  const clampDelta = (n: number) => Math.max(0, Math.min(5000, Math.floor(Number.isFinite(n) ? n : 0)));
  return {
    anon_id: input.anonId,
    locale: input.locale,
    streak_bucket: computeStreakBucket(input.streakDays),
    urges_blocked_delta: clampDelta(input.urgesBlockedDelta),
    lock_bypass_attempts_delta: clampDelta(input.lockBypassAttemptsDelta),
    active_lock_modes:
      input.lockEngaged && input.activeLockMode !== 'NONE' ? [input.activeLockMode] : [],
    app_version: input.appVersion ?? APP_VERSION,
  };
}

export interface ApiClientOptions {
  readonly apiBaseUrl?: string;
  readonly fallbackDiscoveryUrl?: string;
  readonly mirrorContentBaseUrl?: string | null;
  readonly fetchFn?: typeof fetch;
  readonly onEndpointsUpdated?: (endpoints: DiscoveryEndpoints) => void;
}

export interface ShieldStrikeApiClient {
  getActiveApiBaseUrl(): string;
  setActiveApiBaseUrl(url: string): void;
  fetchServerTime(): Promise<ServerTimeResponse | null>;
  sendPartnerOtp(params: {
    channel: OtpChannel;
    destination: string;
    locale: AppLocale;
  }): Promise<SendOtpResult>;
  verifyPartnerOtp(params: { requestId: string; code: string }): Promise<VerifyOtpResult>;
  sendCohortTelemetry(payload: CohortTelemetryPayload): Promise<{ ok: boolean; errorCode?: string }>;
  reportMissedWebsite(params: { domain: string; category: ReportCategory }): Promise<ReportWebsiteResult>;
  fetchContentBundle(locale: AppLocale): Promise<ContentBundle | null>;
}

export function createApiClient(options: ApiClientOptions = {}): ShieldStrikeApiClient {
  const fetchFn = options.fetchFn ?? fetch;
  let activeBaseUrl = (options.apiBaseUrl ?? getConfiguredApiBaseUrl()).replace(/\/+$/, '');
  const discoveryUrl = options.fallbackDiscoveryUrl ?? getConfiguredFallbackDiscoveryUrl();
  let mirrorContentBaseUrl = options.mirrorContentBaseUrl ?? null;
  let consecutiveFailures = 0;

  async function tryDiscoverFailover(): Promise<DiscoveryEndpoints | null> {
    const validDiscovery = validateStrictHttpsUrl(discoveryUrl, false);
    if (!validDiscovery) return null;
    try {
      const res = await fetchFn(validDiscovery, {
        method: 'GET',
        cache: 'no-store',
      });
      if (!res.ok) return null;
      const json: unknown = await res.json();
      const validated = validateEndpointsManifest(json);
      if (!validated) return null;
      activeBaseUrl = validated.primaryApiBaseUrl;
      mirrorContentBaseUrl = validated.mirrorContentBaseUrl;
      consecutiveFailures = 0;
      options.onEndpointsUpdated?.(validated);
      return validated;
    } catch {
      return null;
    }
  }

  async function requestWithFailover(path: string, init?: RequestInit): Promise<Response> {
    const attempt = async (base: string) =>
      fetchFn(`${base}${path}`, {
        cache: 'no-store',
        ...init,
      });

    try {
      const res = await attempt(activeBaseUrl);
      if (res.status >= 500) {
        throw new Error(`HTTP_${res.status}`);
      }
      consecutiveFailures = 0;
      return res;
    } catch (err) {
      consecutiveFailures += 1;
      if (consecutiveFailures >= FAILOVER_THRESHOLD) {
        const previousBase = activeBaseUrl;
        const discovered = await tryDiscoverFailover();
        if (discovered && discovered.primaryApiBaseUrl !== previousBase) {
          return attempt(discovered.primaryApiBaseUrl);
        }
      }
      throw err;
    }
  }

  return {
    getActiveApiBaseUrl: () => activeBaseUrl,
    setActiveApiBaseUrl(url: string) {
      const cleaned = url.trim().replace(/\/+$/, '');
      if (cleaned) {
        activeBaseUrl = cleaned;
      }
    },

    async fetchServerTime() {
      try {
        const res = await requestWithFailover('/v1/time', { method: 'GET' });
        if (!res.ok) return null;
        const body = (await res.json()) as { utcEpochMs?: unknown; iso?: unknown };
        if (typeof body.utcEpochMs === 'number' && body.utcEpochMs > 1_700_000_000_000) {
          return {
            utcEpochMs: body.utcEpochMs,
            iso: typeof body.iso === 'string' ? body.iso : new Date(body.utcEpochMs).toISOString(),
          };
        }
        return null;
      } catch {
        return null;
      }
    },

    async sendPartnerOtp(params) {
      try {
        const res = await requestWithFailover('/v1/otp/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            channel: params.channel,
            destination: params.destination.trim(),
            locale: params.locale,
          }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          code?: string;
          data?: { requestId?: string; expiresInSec?: number; channel?: OtpChannel };
        };
        if (res.ok && body.data?.requestId) {
          return {
            ok: true,
            requestId: body.data.requestId,
            expiresInSec: body.data.expiresInSec ?? 600,
            channel: body.data.channel ?? params.channel,
          };
        }
        return { ok: false, errorCode: body.code ?? `HTTP_${res.status}` };
      } catch (err) {
        return {
          ok: false,
          errorCode: err instanceof Error && err.message.startsWith('HTTP_') ? err.message : 'NETWORK_ERROR',
        };
      }
    },

    async verifyPartnerOtp(params) {
      try {
        const res = await requestWithFailover('/v1/otp/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requestId: params.requestId,
            code: params.code.trim(),
          }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          code?: string;
          data?: { verified?: boolean; attemptsRemaining?: number };
        };
        if (res.ok && body.data?.verified === true) {
          return {
            ok: true,
            verified: true,
            attemptsRemaining: body.data.attemptsRemaining ?? 0,
          };
        }
        return {
          ok: false,
          verified: false,
          attemptsRemaining: body.data?.attemptsRemaining ?? 0,
          errorCode: body.code ?? `HTTP_${res.status}`,
        };
      } catch {
        return {
          ok: false,
          verified: false,
          attemptsRemaining: 0,
          errorCode: 'NETWORK_ERROR',
        };
      }
    },

    async sendCohortTelemetry(payload) {
      try {
        const res = await requestWithFailover('/v1/telemetry/cohort', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (res.status === 202 || res.ok) {
          return { ok: true };
        }
        const body = (await res.json().catch(() => ({}))) as { code?: string };
        return { ok: false, errorCode: body.code ?? `HTTP_${res.status}` };
      } catch {
        return { ok: false, errorCode: 'NETWORK_ERROR' };
      }
    },

    async reportMissedWebsite(params) {
      try {
        const res = await requestWithFailover('/v1/blocklist/report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            domain: params.domain.trim(),
            category: params.category,
          }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          code?: string;
          data?: { deduplicated?: boolean };
        };
        if (res.ok) {
          return { ok: true, deduplicated: Boolean(body.data?.deduplicated) };
        }
        return { ok: false, errorCode: body.code ?? `HTTP_${res.status}` };
      } catch {
        return { ok: false, errorCode: 'NETWORK_ERROR' };
      }
    },

    async fetchContentBundle(locale) {
      try {
        const res = await requestWithFailover(`/v1/content/bundle?lang=${locale}`, { method: 'GET' });
        if (res.ok) {
          const text = await res.text();
          const parsed = parseContentBundleJson(text, locale);
          if (parsed) return parsed;
        }
      } catch {
        // Fall through to mirror if configured.
      }
      if (mirrorContentBaseUrl) {
        try {
          const mirrorRes = await fetchFn(`${mirrorContentBaseUrl}/lessons.${locale}.json`, {
            method: 'GET',
            cache: 'no-store',
          });
          if (mirrorRes.ok) {
            return parseContentBundleJson(await mirrorRes.text(), locale);
          }
        } catch {
          return null;
        }
      }
      return null;
    },
  };
}
