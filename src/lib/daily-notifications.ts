import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { AppLocale } from '@/i18n/locales';
import { selectLessonForStreakDay, type MicroLesson } from './offline-lessons';

export const DAILY_NOTIFICATION_ID = 1001;
export const FOCUS_NOTES_CHANNEL_ID = 'shieldstrike_focus_notes';

export async function ensureNotificationPermission(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) {
    return true;
  }
  try {
    let perms = await LocalNotifications.checkPermissions();
    if (perms.display !== 'granted') {
      perms = await LocalNotifications.requestPermissions();
    }
    return perms.display === 'granted';
  } catch {
    return false;
  }
}

export interface ParsedReminderTime {
  readonly hour: number;
  readonly minute: number;
}

/**
 * Parses `HH:MM` (24h) strictly; defaults to `09:00` on invalid input.
 */
export function parseReminderTime(raw: string): ParsedReminderTime {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw.trim());
  if (!match) {
    return { hour: 9, minute: 0 };
  }
  return {
    hour: Number(match[1]),
    minute: Number(match[2]),
  };
}

/**
 * Strictly discreet lock-screen copy (zero recovery/addiction words on lock screen).
 */
export function buildNeutralNotificationPayload(
  locale: AppLocale,
  lesson: MicroLesson,
): { title: string; body: string; extra: { lessonId: string } } {
  if (locale === 'fa') {
    return {
      title: 'یادداشت روزانه شما آماده است',
      body: 'برای مطالعه نکته کوتاه امروز لمس کنید.',
      extra: { lessonId: lesson.id },
    };
  }
  return {
    title: 'Your daily note is ready',
    body: "Tap to read today's focus note.",
    extra: { lessonId: lesson.id },
  };
}

export async function syncDailyFocusNotification(options: {
  enabled: boolean;
  timeHHMM: string;
  locale: AppLocale;
  streakDays: number;
  lessons: readonly MicroLesson[];
}): Promise<{ scheduled: boolean; permissionDenied: boolean }> {
  if (!Capacitor.isNativePlatform()) {
    return { scheduled: options.enabled, permissionDenied: false };
  }

  try {
    await LocalNotifications.cancel({ notifications: [{ id: DAILY_NOTIFICATION_ID }] });
  } catch {
    // Ignore cancel errors when no notification was previously scheduled.
  }

  if (!options.enabled || options.lessons.length === 0) {
    return { scheduled: false, permissionDenied: false };
  }

  try {
    let perms = await LocalNotifications.checkPermissions();
    if (perms.display !== 'granted') {
      perms = await LocalNotifications.requestPermissions();
    }
    if (perms.display !== 'granted') {
      return { scheduled: false, permissionDenied: true };
    }

    const { hour, minute } = parseReminderTime(options.timeHHMM);
    const lesson = selectLessonForStreakDay(options.lessons, options.streakDays);
    const payload = buildNeutralNotificationPayload(options.locale, lesson);

    await LocalNotifications.schedule({
      notifications: [
        {
          id: DAILY_NOTIFICATION_ID,
          channelId: FOCUS_NOTES_CHANNEL_ID,
          title: payload.title,
          body: payload.body,
          extra: payload.extra,
          schedule: {
            on: { hour, minute },
            repeats: true,
            allowWhileIdle: true,
          },
        },
      ],
    });
    return { scheduled: true, permissionDenied: false };
  } catch {
    return { scheduled: false, permissionDenied: false };
  }
}

export function registerNotificationTapListener(
  onLessonOpen: (lessonId: string | null) => void,
): () => void {
  if (!Capacitor.isNativePlatform()) {
    return () => {};
  }

  let disposed = false;
  let handle: PluginListenerHandle | null = null;

  void LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
    const extra = event.notification?.extra as Record<string, unknown> | undefined;
    const lessonId = typeof extra?.lessonId === 'string' ? extra.lessonId : null;
    onLessonOpen(lessonId);
  }).then((h) => {
    if (disposed) {
      void h.remove();
    } else {
      handle = h;
    }
  });

  return () => {
    disposed = true;
    if (handle) {
      void handle.remove();
    }
  };
}
