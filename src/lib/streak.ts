export const MILESTONES = [7, 14, 30, 60, 90] as const;

export type MilestoneDay = (typeof MILESTONES)[number];

export interface StreakWindow {
  readonly windowStart: number;
  readonly windowEnd: MilestoneDay;
  readonly legSpan: number;
  readonly doneInWindow: number;
  readonly remainingDays: number;
  /** Ratio in [0, 1] along the current 240° arc window. */
  readonly progress: number;
  /** True on exact milestone days (7, 14, 30, 60, 90). */
  readonly isMilestoneDay: boolean;
  /** True strictly after day 90 when the arc stays full and count continues. */
  readonly beyondMaxMilestone: boolean;
  /** The milestone reached when the window is full (e.g. 7 on day 7, 90 on day 90+), else null. */
  readonly reachedMilestone: MilestoneDay | null;
}

export interface StreakDurationParts {
  readonly days: number;
  readonly hours: number;
  readonly minutes: number;
  readonly seconds: number;
}

export type MilestoneNodeState = 'done' | 'next' | 'later';

export interface MilestoneTrackNode {
  readonly day: MilestoneDay;
  readonly state: MilestoneNodeState;
}

/**
 * Computes the active milestone window according to docs/DESIGN-DIRECTION.md:
 * - Windows: 0→7, 7→14, 14→30, 30→60, 60→90.
 * - A milestone day shows its own window full (e.g. day 7 → 0→7 full).
 * - The next window starts the day after (e.g. day 8 → 7→14 with 1/7 done).
 * - Past day 90, the arc stays full on 60→90 while the center day count continues.
 */
export function getStreakWindow(rawDays: number): StreakWindow {
  const days = Math.max(0, Math.floor(Number.isFinite(rawDays) ? rawDays : 0));

  let windowStart = 0;
  let windowEnd: MilestoneDay = 90;

  for (let i = 0; i < MILESTONES.length; i += 1) {
    const end = MILESTONES[i]!;
    const start = i === 0 ? 0 : MILESTONES[i - 1]!;
    if (days <= end) {
      windowStart = start;
      windowEnd = end;
      break;
    }
    windowStart = start;
    windowEnd = end;
  }

  const legSpan = windowEnd - windowStart;
  const beyondMaxMilestone = days > 90;
  const doneInWindow = beyondMaxMilestone ? legSpan : Math.max(0, Math.min(legSpan, days - windowStart));
  const remainingDays = Math.max(0, legSpan - doneInWindow);
  const progress = legSpan > 0 ? doneInWindow / legSpan : 1;
  const isMilestoneDay = (MILESTONES as readonly number[]).includes(days);
  const reachedMilestone: MilestoneDay | null =
    beyondMaxMilestone ? 90 : isMilestoneDay ? (days as MilestoneDay) : null;

  return {
    windowStart,
    windowEnd,
    legSpan,
    doneInWindow,
    remainingDays,
    progress,
    isMilestoneDay,
    beyondMaxMilestone,
    reachedMilestone,
  };
}

/**
 * Computes the 90-day horizontal track fill ratio in [0, 1] spanning the 5 milestone nodes
 * (7, 14, 30, 60, 90) so the line aligns cleanly with each node dot.
 */
export function getTrackFillRatio(rawDays: number): number {
  const days = Math.max(0, Number.isFinite(rawDays) ? rawDays : 0);
  const segments = MILESTONES.length - 1;
  if (days <= MILESTONES[0]) {
    return 0;
  }
  if (days >= MILESTONES[MILESTONES.length - 1]!) {
    return 1;
  }

  for (let i = 1; i < MILESTONES.length; i += 1) {
    const prev = MILESTONES[i - 1]!;
    const next = MILESTONES[i]!;
    if (days <= next) {
      const fraction = (days - prev) / (next - prev);
      return (i - 1 + fraction) / segments;
    }
  }
  return 1;
}

export function getMilestoneTrackNodes(rawDays: number): MilestoneTrackNode[] {
  const days = Math.max(0, Math.floor(Number.isFinite(rawDays) ? rawDays : 0));
  const nextIndex = MILESTONES.findIndex((m) => m > days);

  return MILESTONES.map((day, index) => ({
    day,
    state: day <= days ? 'done' : index === nextIndex ? 'next' : 'later',
  }));
}

/**
 * Returns the highest crossed milestone not yet acknowledged in `seenMilestones`, or null.
 * Guarantees the 1.6s arc glow plays at most once per milestone.
 */
export function getNewlyCrossedMilestone(
  rawDays: number,
  seenMilestones: readonly number[],
): MilestoneDay | null {
  const days = Math.max(0, Math.floor(Number.isFinite(rawDays) ? rawDays : 0));
  let newest: MilestoneDay | null = null;
  for (const milestone of MILESTONES) {
    if (days >= milestone && !seenMilestones.includes(milestone)) {
      newest = milestone;
    }
  }
  return newest;
}

export function computeStreakParts(startedAtMs: number, nowMs: number): StreakDurationParts {
  const elapsedSeconds = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  return {
    days: Math.floor(elapsedSeconds / 86_400),
    hours: Math.floor((elapsedSeconds % 86_400) / 3600),
    minutes: Math.floor((elapsedSeconds % 3600) / 60),
    seconds: elapsedSeconds % 60,
  };
}

export function formatIsoLocalDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
