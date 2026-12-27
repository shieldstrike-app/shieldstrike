import { describe, expect, it } from 'vitest';
import { buildNeutralNotificationPayload, parseReminderTime } from './daily-notifications';
import {
  OFFLINE_FALLBACK_LESSONS,
  computeCohortTopic,
  computeStreakBucket,
  selectLessonForStreakDay,
} from './offline-lessons';

describe('offline lessons & confidential daily notifications', () => {
  it('maps streak days cleanly to cohort buckets and backend-compatible FCM topics', () => {
    expect(computeStreakBucket(0)).toBe('0d');
    expect(computeStreakBucket(2)).toBe('1-3d');
    expect(computeStreakBucket(7)).toBe('4-7d');
    expect(computeStreakBucket(10)).toBe('8-14d');
    expect(computeStreakBucket(25)).toBe('15-30d');
    expect(computeStreakBucket(45)).toBe('31-60d');
    expect(computeStreakBucket(75)).toBe('61-90d');
    expect(computeStreakBucket(120)).toBe('90d+');

    const topicRe = /^cohort_[a-z0-9_]{2,48}$/;
    expect(computeCohortTopic(10, 'fa')).toBe('cohort_d08_14_fa');
    expect(computeCohortTopic(95, 'en')).toBe('cohort_d90p_en');
    for (const day of [0, 2, 5, 10, 20, 40, 75, 100]) {
      expect(topicRe.test(computeCohortTopic(day, 'fa'))).toBe(true);
      expect(topicRe.test(computeCohortTopic(day, 'en'))).toBe(true);
    }
  });

  it('selects streak-appropriate lessons and emits strictly discreet neutral lock-screen copy', () => {
    const day0Fa = selectLessonForStreakDay(OFFLINE_FALLBACK_LESSONS.fa, 0);
    const day12Fa = selectLessonForStreakDay(OFFLINE_FALLBACK_LESSONS.fa, 12);
    const day95En = selectLessonForStreakDay(OFFLINE_FALLBACK_LESSONS.en, 95);

    expect(day0Fa.cohort).toBe('0d');
    expect(day12Fa.cohort).toBe('8-14d');
    expect(day95En.cohort).toBe('90d+');

    const faPayload = buildNeutralNotificationPayload('fa', day12Fa);
    expect(faPayload.title).toBe('یادداشت روزانه شما آماده است');
    expect(faPayload.extra.lessonId).toBe(day12Fa.id);

    const enPayload = buildNeutralNotificationPayload('en', day95En);
    expect(enPayload.title).toBe('Your daily note is ready');
    expect(enPayload.extra.lessonId).toBe(day95En.id);
  });

  it('parses valid HH:MM reminder times and falls back cleanly on invalid strings', () => {
    expect(parseReminderTime('08:30')).toEqual({ hour: 8, minute: 30 });
    expect(parseReminderTime('22:05')).toEqual({ hour: 22, minute: 5 });
    expect(parseReminderTime('invalid')).toEqual({ hour: 9, minute: 0 });
    expect(parseReminderTime('25:99')).toEqual({ hour: 9, minute: 0 });
  });
});
