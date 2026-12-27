import { describe, expect, it } from 'vitest';
import {
  aggregateHighRiskWindows,
  appendHaltEntry,
  sanitizeHaltLogs,
  type HaltEntry,
} from './halt';

describe('HALT trigger & high-risk window aggregation', () => {
  it('returns an honest zero-state summary when no logs exist', () => {
    const summary = aggregateHighRiskWindows([]);
    expect(summary.totalCount).toBe(0);
    expect(summary.urgeCount).toBe(0);
    expect(summary.relapseCount).toBe(0);
    expect(summary.peakBucket).toBeNull();
    expect(summary.topTrigger).toBeNull();
    expect(summary.buckets).toHaveLength(6);
    expect(summary.buckets.every((b) => b.count === 0)).toBe(true);
  });

  it('buckets entries into 4-hour time-of-day windows and identifies peak risk & top trigger', () => {
    const entries: HaltEntry[] = [
      { id: '1', timestampMs: 1000, hour: 23, trigger: 'lonely', kind: 'urge' },
      { id: '2', timestampMs: 2000, hour: 22, trigger: 'lonely', kind: 'relapse' },
      { id: '3', timestampMs: 3000, hour: 21, trigger: 'tired', kind: 'urge' },
      { id: '4', timestampMs: 4000, hour: 14, trigger: 'stressed', kind: 'urge' },
    ];

    const summary = aggregateHighRiskWindows(entries);
    expect(summary.totalCount).toBe(4);
    expect(summary.urgeCount).toBe(3);
    expect(summary.relapseCount).toBe(1);
    expect(summary.peakBucket?.label).toBe('20–24');
    expect(summary.peakBucket?.count).toBe(3);
    expect(summary.peakBucket?.urgeCount).toBe(2);
    expect(summary.peakBucket?.relapseCount).toBe(1);
    expect(summary.topTrigger).toBe('lonely');
    expect(summary.buckets[3]?.label).toBe('12–16');
    expect(summary.buckets[3]?.count).toBe(1);
  });

  it('sanitizes malformed entries and caps history cleanly', () => {
    const cleaned = sanitizeHaltLogs([
      { id: 'ok', timestampMs: 1700000000000, hour: 9, trigger: 'bored', kind: 'urge' },
      { id: 'bad-hour', timestampMs: 1700000000000, hour: 25, trigger: 'bored', kind: 'urge' },
      { id: 'bad-trigger', timestampMs: 1700000000000, hour: 9, trigger: 'unknown', kind: 'urge' },
      null,
    ]);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0]?.id).toBe('ok');

    const appended = appendHaltEntry(cleaned, {
      id: 'ok-2',
      timestampMs: 1700000005000,
      hour: 10,
      trigger: 'hungry',
      kind: 'relapse',
    });
    expect(appended).toHaveLength(2);
  });
});
