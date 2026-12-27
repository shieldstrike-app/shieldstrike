import { fn, raw, UniqueViolationError } from 'objection';
import { z } from 'zod';
import DefaultModel, { db } from '../db/models/core/DefaultModel.js';
import DailyCohortStat, {
  ALLOWED_STREAK_BUCKETS,
  type StreakBucket,
  type TelemetryLocale,
} from '../db/models/DailyCohortStat.js';

export const ALLOWED_LOCK_MODES = [
  'NONE',
  'RANDOM_TEXT',
  'TIME_LOCK',
  'PARTNER_OTP',
  'COOLDOWN',
] as const;

/**
 * Exact Zero-PII anonymous cohort heartbeat schema from docs/PRIVACY-ARCHITECTURE.md.
 * Strict mode rejects any extra or identifying fields.
 */
export const CohortTelemetrySchema = z
  .object({
    anon_id: z.string().uuid(),
    locale: z.enum(['fa', 'en']),
    streak_bucket: z.enum(ALLOWED_STREAK_BUCKETS),
    urges_blocked_delta: z.number().int().min(0).max(5000),
    lock_bypass_attempts_delta: z.number().int().min(0).max(5000),
    active_lock_modes: z.array(z.enum(ALLOWED_LOCK_MODES)).max(5),
    app_version: z.string().regex(/^[0-9A-Za-z._-]{1,32}$/),
  })
  .strict();

export type CohortTelemetryInput = z.infer<typeof CohortTelemetrySchema>;

export interface CohortBucketAggregate {
  readonly streak_bucket: StreakBucket;
  readonly locale: TelemetryLocale;
  readonly active_heartbeats: number;
  readonly urges_blocked_total: string;
  readonly lock_bypass_attempts_total: string;
}

export interface PublicCohortStats {
  readonly generatedAtUtc: string;
  readonly totals: {
    readonly active_heartbeats: number;
    readonly urges_blocked_total: string;
    readonly lock_bypass_attempts_total: string;
  };
  readonly byBucket: readonly CohortBucketAggregate[];
}

export interface TelemetryStore {
  recordHeartbeat(input: {
    statDateUtc: string;
    streakBucket: StreakBucket;
    locale: TelemetryLocale;
    urgesBlockedDelta: number;
    lockBypassAttemptsDelta: number;
  }): Promise<void>;
  getPublicStats(): Promise<PublicCohortStats>;
}

/**
 * Default Objection.js persistence store aggregating coarse cohort totals inside
 * DefaultModel.transaction(). Never stores anon_id or any per-user row.
 */
export const objectionTelemetryStore: TelemetryStore = {
  async recordHeartbeat(input): Promise<void> {
    db();
    const runTx = async (): Promise<void> =>
      await DefaultModel.transaction(async (trx) => {
        const existing = await DailyCohortStat.query(trx)
          .where({
            stat_date_utc: input.statDateUtc,
            streak_bucket: input.streakBucket,
            locale: input.locale,
          })
          .forUpdate()
          .first();

        if (existing) {
          await DailyCohortStat.query(trx)
            .where({
              stat_date_utc: input.statDateUtc,
              streak_bucket: input.streakBucket,
              locale: input.locale,
            })
            .patch({
              active_heartbeats: raw('?? + 1', ['active_heartbeats']),
              urges_blocked_total: raw('?? + ?', ['urges_blocked_total', input.urgesBlockedDelta]),
              lock_bypass_attempts_total: raw('?? + ?', [
                'lock_bypass_attempts_total',
                input.lockBypassAttemptsDelta,
              ]),
              updated_at: fn.now(),
            });
          return;
        }

        await DailyCohortStat.query(trx).insert({
          stat_date_utc: input.statDateUtc,
          streak_bucket: input.streakBucket,
          locale: input.locale,
          active_heartbeats: 1,
          urges_blocked_total: String(input.urgesBlockedDelta),
          lock_bypass_attempts_total: String(input.lockBypassAttemptsDelta),
        });
      });

    try {
      await runTx();
    } catch (err) {
      if (err instanceof UniqueViolationError) {
        await runTx();
        return;
      }
      throw err;
    }
  },

  async getPublicStats(): Promise<PublicCohortStats> {
    db();
    const rows = (await DailyCohortStat.query()
      .select('streak_bucket', 'locale')
      .sum({ active_heartbeats: 'active_heartbeats' })
      .sum({ urges_blocked_total: 'urges_blocked_total' })
      .sum({ lock_bypass_attempts_total: 'lock_bypass_attempts_total' })
      .groupBy('streak_bucket', 'locale')
      .orderBy('streak_bucket', 'asc')
      .orderBy('locale', 'asc')) as unknown as Array<{
      streak_bucket: StreakBucket;
      locale: TelemetryLocale;
      active_heartbeats: string | number | null;
      urges_blocked_total: string | number | null;
      lock_bypass_attempts_total: string | number | null;
    }>;

    let totalHeartbeats = 0;
    let totalUrges = 0n;
    let totalBypass = 0n;

    const byBucket: CohortBucketAggregate[] = rows.map((row) => {
      const heartbeats = Number(row.active_heartbeats ?? 0);
      const urges = BigInt(row.urges_blocked_total ?? '0');
      const bypass = BigInt(row.lock_bypass_attempts_total ?? '0');
      totalHeartbeats += heartbeats;
      totalUrges += urges;
      totalBypass += bypass;
      return {
        streak_bucket: row.streak_bucket,
        locale: row.locale,
        active_heartbeats: heartbeats,
        urges_blocked_total: urges.toString(),
        lock_bypass_attempts_total: bypass.toString(),
      };
    });

    return {
      generatedAtUtc: new Date().toISOString(),
      totals: {
        active_heartbeats: totalHeartbeats,
        urges_blocked_total: totalUrges.toString(),
        lock_bypass_attempts_total: totalBypass.toString(),
      },
      byBucket,
    };
  },
};

export function currentUtcDateString(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export async function recordCohortHeartbeat(
  input: CohortTelemetryInput,
  store: TelemetryStore = objectionTelemetryStore,
  now: Date = new Date(),
): Promise<{ accepted: true; stat_date_utc: string }> {
  const statDateUtc = currentUtcDateString(now);
  // Zero-PII: anon_id is validated strictly on ingress and never written to MySQL.
  await store.recordHeartbeat({
    statDateUtc,
    streakBucket: input.streak_bucket,
    locale: input.locale,
    urgesBlockedDelta: input.urges_blocked_delta,
    lockBypassAttemptsDelta: input.lock_bypass_attempts_delta,
  });
  return { accepted: true, stat_date_utc: statDateUtc };
}
