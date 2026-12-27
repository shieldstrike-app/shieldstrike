import { describe, expect, it } from 'vitest';
import {
  computeStreakParts,
  getMilestoneTrackNodes,
  getNewlyCrossedMilestone,
  getStreakWindow,
  getTrackFillRatio,
} from './streak';

describe('streak milestone window math', () => {
  it('starts at 0→7 on day 0 and progresses smoothly through days 1–6', () => {
    const day0 = getStreakWindow(0);
    expect(day0.windowStart).toBe(0);
    expect(day0.windowEnd).toBe(7);
    expect(day0.doneInWindow).toBe(0);
    expect(day0.remainingDays).toBe(7);
    expect(day0.progress).toBe(0);
    expect(day0.isMilestoneDay).toBe(false);
    expect(day0.reachedMilestone).toBeNull();

    const day4 = getStreakWindow(4);
    expect(day4.windowStart).toBe(0);
    expect(day4.windowEnd).toBe(7);
    expect(day4.doneInWindow).toBe(4);
    expect(day4.remainingDays).toBe(3);
    expect(day4.progress).toBeCloseTo(4 / 7, 5);
  });

  it('shows milestone day 7 full on 0→7 and starts 7→14 on day 8', () => {
    const day7 = getStreakWindow(7);
    expect(day7.windowStart).toBe(0);
    expect(day7.windowEnd).toBe(7);
    expect(day7.doneInWindow).toBe(7);
    expect(day7.remainingDays).toBe(0);
    expect(day7.progress).toBe(1);
    expect(day7.isMilestoneDay).toBe(true);
    expect(day7.reachedMilestone).toBe(7);

    const day8 = getStreakWindow(8);
    expect(day8.windowStart).toBe(7);
    expect(day8.windowEnd).toBe(14);
    expect(day8.doneInWindow).toBe(1);
    expect(day8.remainingDays).toBe(6);
    expect(day8.progress).toBeCloseTo(1 / 7, 5);
    expect(day8.isMilestoneDay).toBe(false);
    expect(day8.reachedMilestone).toBeNull();
  });

  it('transitions accurately across 14→30, 30→60, 60→90 and stays full past day 90', () => {
    expect(getStreakWindow(14)).toMatchObject({
      windowStart: 7,
      windowEnd: 14,
      doneInWindow: 7,
      progress: 1,
      isMilestoneDay: true,
      reachedMilestone: 14,
    });
    expect(getStreakWindow(15)).toMatchObject({
      windowStart: 14,
      windowEnd: 30,
      doneInWindow: 1,
      remainingDays: 15,
    });
    expect(getStreakWindow(30)).toMatchObject({
      windowStart: 14,
      windowEnd: 30,
      doneInWindow: 16,
      progress: 1,
      reachedMilestone: 30,
    });
    expect(getStreakWindow(31)).toMatchObject({
      windowStart: 30,
      windowEnd: 60,
      doneInWindow: 1,
      remainingDays: 29,
    });
    expect(getStreakWindow(60)).toMatchObject({
      windowStart: 30,
      windowEnd: 60,
      doneInWindow: 30,
      progress: 1,
      reachedMilestone: 60,
    });
    expect(getStreakWindow(61)).toMatchObject({
      windowStart: 60,
      windowEnd: 90,
      doneInWindow: 1,
      remainingDays: 29,
    });
    expect(getStreakWindow(90)).toMatchObject({
      windowStart: 60,
      windowEnd: 90,
      doneInWindow: 30,
      progress: 1,
      isMilestoneDay: true,
      beyondMaxMilestone: false,
      reachedMilestone: 90,
    });
    expect(getStreakWindow(125)).toMatchObject({
      windowStart: 60,
      windowEnd: 90,
      doneInWindow: 30,
      remainingDays: 0,
      progress: 1,
      isMilestoneDay: false,
      beyondMaxMilestone: true,
      reachedMilestone: 90,
    });
  });

  it('computes 90-day track fill ratios, node states, and one-time milestone triggers', () => {
    expect(getTrackFillRatio(0)).toBe(0);
    expect(getTrackFillRatio(7)).toBe(0);
    expect(getTrackFillRatio(14)).toBeCloseTo(0.25, 5);
    expect(getTrackFillRatio(30)).toBeCloseTo(0.5, 5);
    expect(getTrackFillRatio(60)).toBeCloseTo(0.75, 5);
    expect(getTrackFillRatio(90)).toBe(1);
    expect(getTrackFillRatio(150)).toBe(1);

    expect(getMilestoneTrackNodes(0).map((n) => n.state)).toEqual([
      'next',
      'later',
      'later',
      'later',
      'later',
    ]);
    expect(getMilestoneTrackNodes(14).map((n) => n.state)).toEqual([
      'done',
      'done',
      'next',
      'later',
      'later',
    ]);
    expect(getMilestoneTrackNodes(95).map((n) => n.state)).toEqual([
      'done',
      'done',
      'done',
      'done',
      'done',
    ]);

    expect(getNewlyCrossedMilestone(6, [])).toBeNull();
    expect(getNewlyCrossedMilestone(7, [])).toBe(7);
    expect(getNewlyCrossedMilestone(7, [7])).toBeNull();
    expect(getNewlyCrossedMilestone(15, [7])).toBe(14);
    expect(getNewlyCrossedMilestone(95, [7, 14, 30, 60])).toBe(90);
    expect(getNewlyCrossedMilestone(95, [7, 14, 30, 60, 90])).toBeNull();
  });

  it('breaks elapsed timestamps into days, hours, minutes, and seconds safely', () => {
    const start = 1_700_000_000_000;
    const elapsed = ((2 * 86_400) + (5 * 3600) + (17 * 60) + 9) * 1000;
    expect(computeStreakParts(start, start + elapsed)).toEqual({
      days: 2,
      hours: 5,
      minutes: 17,
      seconds: 9,
    });
    expect(computeStreakParts(start + 5000, start)).toEqual({
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
    });
  });
});
