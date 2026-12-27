export const HALT_TRIGGERS = [
  'hungry',
  'angry',
  'lonely',
  'tired',
  'bored',
  'stressed',
] as const;

export type HaltTrigger = (typeof HALT_TRIGGERS)[number];

export type HaltEntryKind = 'urge' | 'relapse';

export interface HaltEntry {
  readonly id: string;
  readonly timestampMs: number;
  /** Local hour of day (0..23) recorded at log creation time. */
  readonly hour: number;
  readonly trigger: HaltTrigger;
  readonly kind: HaltEntryKind;
}

export interface RiskWindowBucket {
  readonly index: number;
  readonly startHour: number;
  readonly endHour: number;
  readonly label: string;
  readonly count: number;
  readonly urgeCount: number;
  readonly relapseCount: number;
}

export interface HighRiskSummary {
  readonly totalCount: number;
  readonly urgeCount: number;
  readonly relapseCount: number;
  readonly buckets: readonly RiskWindowBucket[];
  readonly peakBucket: RiskWindowBucket | null;
  readonly topTrigger: HaltTrigger | null;
}

const MAX_HALT_LOGS = 200;
const VALID_TRIGGER_SET: ReadonlySet<string> = new Set(HALT_TRIGGERS);

const BUCKET_WINDOWS = [
  { index: 0, startHour: 0, endHour: 4, label: '00–04' },
  { index: 1, startHour: 4, endHour: 8, label: '04–08' },
  { index: 2, startHour: 8, endHour: 12, label: '08–12' },
  { index: 3, startHour: 12, endHour: 16, label: '12–16' },
  { index: 4, startHour: 16, endHour: 20, label: '16–20' },
  { index: 5, startHour: 20, endHour: 24, label: '20–24' },
] as const;

export function createHaltEntry(
  trigger: HaltTrigger,
  kind: HaltEntryKind,
  nowMs: number = Date.now(),
): HaltEntry {
  const date = new Date(nowMs);
  return {
    id: `halt-${nowMs}-${Math.random().toString(36).slice(2, 8)}`,
    timestampMs: nowMs,
    hour: date.getHours(),
    trigger,
    kind,
  };
}

export function appendHaltEntry(
  existing: readonly HaltEntry[],
  entry: HaltEntry,
): HaltEntry[] {
  return [...existing, entry].slice(-MAX_HALT_LOGS);
}

export function sanitizeHaltLogs(raw: unknown): HaltEntry[] {
  if (!Array.isArray(raw)) return [];
  const clean: HaltEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : '';
    const timestampMs =
      typeof rec.timestampMs === 'number' && Number.isFinite(rec.timestampMs) && rec.timestampMs > 0
        ? Math.floor(rec.timestampMs)
        : 0;
    const hour =
      typeof rec.hour === 'number' && Number.isInteger(rec.hour) && rec.hour >= 0 && rec.hour <= 23
        ? rec.hour
        : -1;
    const trigger = typeof rec.trigger === 'string' && VALID_TRIGGER_SET.has(rec.trigger)
      ? (rec.trigger as HaltTrigger)
      : null;
    const kind: HaltEntryKind | null =
      rec.kind === 'urge' || rec.kind === 'relapse' ? rec.kind : null;

    if (id && timestampMs > 0 && hour >= 0 && trigger && kind) {
      clean.push({ id, timestampMs, hour, trigger, kind });
    }
  }
  return clean.slice(-MAX_HALT_LOGS);
}

export function aggregateHighRiskWindows(entries: readonly HaltEntry[]): HighRiskSummary {
  const counts = BUCKET_WINDOWS.map(() => ({ count: 0, urgeCount: 0, relapseCount: 0 }));
  const triggerCounts = new Map<HaltTrigger, number>();
  let urgeCount = 0;
  let relapseCount = 0;

  for (const entry of entries) {
    const bucketIndex = Math.max(0, Math.min(BUCKET_WINDOWS.length - 1, Math.floor(entry.hour / 4)));
    const bucket = counts[bucketIndex]!;
    bucket.count += 1;
    if (entry.kind === 'relapse') {
      bucket.relapseCount += 1;
      relapseCount += 1;
    } else {
      bucket.urgeCount += 1;
      urgeCount += 1;
    }
    triggerCounts.set(entry.trigger, (triggerCounts.get(entry.trigger) ?? 0) + 1);
  }

  const buckets: RiskWindowBucket[] = BUCKET_WINDOWS.map((win, idx) => ({
    ...win,
    ...counts[idx]!,
  }));

  let peakBucket: RiskWindowBucket | null = null;
  for (const bucket of buckets) {
    if (bucket.count > 0 && (!peakBucket || bucket.count > peakBucket.count)) {
      peakBucket = bucket;
    }
  }

  let topTrigger: HaltTrigger | null = null;
  let topTriggerCount = 0;
  for (const [trigger, count] of triggerCounts.entries()) {
    if (count > topTriggerCount) {
      topTrigger = trigger;
      topTriggerCount = count;
    }
  }

  return {
    totalCount: entries.length,
    urgeCount,
    relapseCount,
    buckets,
    peakBucket,
    topTrigger,
  };
}
