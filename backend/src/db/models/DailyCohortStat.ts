import DefaultModel from './core/DefaultModel.js';

export const ALLOWED_STREAK_BUCKETS = [
  '0d',
  '1-3d',
  '4-7d',
  '8-14d',
  '15-30d',
  '31-60d',
  '61-90d',
  '90d+',
] as const;

export type StreakBucket = (typeof ALLOWED_STREAK_BUCKETS)[number];
export type TelemetryLocale = 'fa' | 'en';

export class DailyCohortStat extends DefaultModel {
  static override get tableName(): string {
    return 'daily_cohort_stats';
  }

  static override get idColumn(): string[] {
    return ['stat_date_utc', 'streak_bucket', 'locale'];
  }

  stat_date_utc!: string;
  streak_bucket!: StreakBucket;
  locale!: TelemetryLocale;
  active_heartbeats!: number;
  urges_blocked_total!: string;
  lock_bypass_attempts_total!: string;
  updated_at?: string;
}

export default DailyCohortStat;
