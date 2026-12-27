import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { DEFAULT_LOCALE, type AppLocale } from '@/i18n/locales';
import { generateAnonUuid, type OtpChannel } from './api-client';
import { sanitizeHaltLogs, type HaltEntry } from './halt';

export interface StabilityEntry {
  /** Local ISO calendar date (`YYYY-MM-DD`). */
  readonly date: string;
  /** User-reported urge/steadiness score from 1 to 10. */
  readonly score: number;
}

export interface PartnerConfig {
  readonly channel: OtpChannel;
  /** Stored on-device ONLY; never persisted by backend. */
  readonly destination: string;
}

export interface PersistedAppState {
  readonly locale: AppLocale;
  readonly streakStartedAtMs: number;
  readonly bestStreakDays: number;
  readonly seenMilestones: number[];
  readonly manifesto: string;
  readonly stabilityLog: StabilityEntry[];
  readonly customDomains: string[];
  readonly customKeywords: string[];
  readonly onboardingDismissed: boolean;
  readonly partnerConfig: PartnerConfig | null;
  readonly haltLogs: HaltEntry[];
  readonly dailyReminderEnabled: boolean;
  readonly dailyReminderTime: string;
  readonly cohortAnnouncementsEnabled: boolean;
  readonly telemetryOptIn: boolean;
  readonly anonId: string;
  readonly lastTelemetrySentDate: string | null;
  readonly lastTelemetryUrgesBaseline: number;
  readonly lastTelemetryBypassBaseline: number;
  readonly activeApiBaseUrlOverride: string | null;
  readonly mirrorContentBaseUrl: string | null;
}

const STORAGE_KEY = 'shieldstrike_app_state_v1';
const MAX_STABILITY_DAYS = 35;
const REMINDER_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createInitialAppState(nowMs: number = Date.now()): PersistedAppState {
  return {
    locale: DEFAULT_LOCALE,
    streakStartedAtMs: nowMs,
    bestStreakDays: 0,
    seenMilestones: [],
    manifesto: '',
    stabilityLog: [],
    customDomains: [],
    customKeywords: [],
    onboardingDismissed: false,
    partnerConfig: null,
    haltLogs: [],
    dailyReminderEnabled: false,
    dailyReminderTime: '09:00',
    cohortAnnouncementsEnabled: false,
    telemetryOptIn: false,
    anonId: generateAnonUuid(),
    lastTelemetrySentDate: null,
    lastTelemetryUrgesBaseline: 0,
    lastTelemetryBypassBaseline: 0,
    activeApiBaseUrlOverride: null,
    mirrorContentBaseUrl: null,
  };
}

function sanitizeStabilityLog(raw: unknown): StabilityEntry[] {
  if (!Array.isArray(raw)) return [];
  const byDate = new Map<string, number>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const date = typeof record.date === 'string' ? record.date.trim() : '';
    const score = typeof record.score === 'number' ? Math.round(record.score) : NaN;
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && score >= 1 && score <= 10) {
      byDate.set(date, score);
    }
  }
  return Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-MAX_STABILITY_DAYS)
    .map(([date, score]) => ({ date, score }));
}

function sanitizeStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  );
}

function sanitizeMilestones(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw.filter((item): item is number => typeof item === 'number' && Number.isFinite(item) && item > 0),
    ),
  ).sort((a, b) => a - b);
}

function sanitizePartnerConfig(raw: unknown): PartnerConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const channel: OtpChannel | null =
    rec.channel === 'telegram' || rec.channel === 'email' ? rec.channel : null;
  const destination = typeof rec.destination === 'string' ? rec.destination.trim() : '';
  if (!channel || destination.length < 3 || destination.length > 255) {
    return null;
  }
  return { channel, destination };
}

function sanitizeNonNegativeInt(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return 0;
  return Math.floor(raw);
}

function sanitizeNullableString(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function parsePersistedAppState(
  rawJson: string | null,
  fallbackNowMs: number = Date.now(),
): PersistedAppState {
  const defaults = createInitialAppState(fallbackNowMs);
  if (!rawJson) return defaults;

  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return defaults;

    const locale: AppLocale = parsed.locale === 'en' ? 'en' : 'fa';
    const streakStartedAtMs =
      typeof parsed.streakStartedAtMs === 'number' && parsed.streakStartedAtMs > 0
        ? parsed.streakStartedAtMs
        : defaults.streakStartedAtMs;
    const bestStreakDays = sanitizeNonNegativeInt(parsed.bestStreakDays);
    const dailyReminderTime =
      typeof parsed.dailyReminderTime === 'string' && REMINDER_TIME_RE.test(parsed.dailyReminderTime)
        ? parsed.dailyReminderTime
        : defaults.dailyReminderTime;
    const anonId =
      typeof parsed.anonId === 'string' && UUID_RE.test(parsed.anonId)
        ? parsed.anonId
        : defaults.anonId;

    return {
      locale,
      streakStartedAtMs,
      bestStreakDays,
      seenMilestones: sanitizeMilestones(parsed.seenMilestones),
      manifesto: typeof parsed.manifesto === 'string' ? parsed.manifesto : '',
      stabilityLog: sanitizeStabilityLog(parsed.stabilityLog),
      customDomains: sanitizeStringList(parsed.customDomains),
      customKeywords: sanitizeStringList(parsed.customKeywords),
      onboardingDismissed: Boolean(parsed.onboardingDismissed),
      partnerConfig: sanitizePartnerConfig(parsed.partnerConfig),
      haltLogs: sanitizeHaltLogs(parsed.haltLogs),
      dailyReminderEnabled: Boolean(parsed.dailyReminderEnabled),
      dailyReminderTime,
      cohortAnnouncementsEnabled: Boolean(parsed.cohortAnnouncementsEnabled),
      telemetryOptIn: Boolean(parsed.telemetryOptIn),
      anonId,
      lastTelemetrySentDate: sanitizeNullableString(parsed.lastTelemetrySentDate),
      lastTelemetryUrgesBaseline: sanitizeNonNegativeInt(parsed.lastTelemetryUrgesBaseline),
      lastTelemetryBypassBaseline: sanitizeNonNegativeInt(parsed.lastTelemetryBypassBaseline),
      activeApiBaseUrlOverride: sanitizeNullableString(parsed.activeApiBaseUrlOverride),
      mirrorContentBaseUrl: sanitizeNullableString(parsed.mirrorContentBaseUrl),
    };
  } catch {
    return defaults;
  }
}

export function upsertStabilityEntry(
  log: readonly StabilityEntry[],
  date: string,
  score: number,
): StabilityEntry[] {
  const clamped = Math.max(1, Math.min(10, Math.round(score)));
  const filtered = log.filter((entry) => entry.date !== date);
  return [...filtered, { date, score: clamped }]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-MAX_STABILITY_DAYS);
}

async function readRaw(): Promise<string | null> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { value } = await Preferences.get({ key: STORAGE_KEY });
      return value;
    } catch {
      // Fall through to localStorage
    }
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      return window.localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  }
  return null;
}

async function writeRaw(value: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      await Preferences.set({ key: STORAGE_KEY, value });
      return;
    } catch {
      // Fall through to localStorage
    }
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // Ignore storage quota errors gracefully
    }
  }
}

export async function loadAppState(): Promise<PersistedAppState> {
  const raw = await readRaw();
  const state = parsePersistedAppState(raw);
  if (!raw) {
    await writeRaw(JSON.stringify(state));
  }
  return state;
}

export async function saveAppState(state: PersistedAppState): Promise<void> {
  await writeRaw(JSON.stringify(state));
}
