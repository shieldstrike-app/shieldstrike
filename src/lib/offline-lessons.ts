import type { AppLocale } from '@/i18n/locales';

export const STREAK_BUCKETS = [
  '0d',
  '1-3d',
  '4-7d',
  '8-14d',
  '15-30d',
  '31-60d',
  '61-90d',
  '90d+',
] as const;

export type StreakBucket = (typeof STREAK_BUCKETS)[number];

export interface MicroLesson {
  readonly id: string;
  readonly day: number;
  readonly cohort: StreakBucket;
  readonly topic: string;
  readonly notificationTitle: string;
  readonly title: string;
  readonly body: string;
  readonly action: string;
}

export interface ContentBundle {
  readonly version: string;
  readonly locale: AppLocale;
  readonly lessons: readonly MicroLesson[];
}

export function computeStreakBucket(rawDays: number): StreakBucket {
  const days = Math.max(0, Math.floor(Number.isFinite(rawDays) ? rawDays : 0));
  if (days <= 0) return '0d';
  if (days <= 3) return '1-3d';
  if (days <= 7) return '4-7d';
  if (days <= 14) return '8-14d';
  if (days <= 30) return '15-30d';
  if (days <= 60) return '31-60d';
  if (days <= 90) return '61-90d';
  return '90d+';
}

const COHORT_TOPIC_SEGMENTS: Record<StreakBucket, string> = {
  '0d': 'd00',
  '1-3d': 'd01_03',
  '4-7d': 'd04_07',
  '8-14d': 'd08_14',
  '15-30d': 'd15_30',
  '31-60d': 'd31_60',
  '61-90d': 'd61_90',
  '90d+': 'd90p',
};

/**
 * Computes the anonymous FCM topic name matching backend `VALID_TOPIC_RE`
 * (e.g., `cohort_d08_14_fa`).
 */
export function computeCohortTopic(streakDays: number, locale: AppLocale): string {
  const bucket = computeStreakBucket(streakDays);
  return `cohort_${COHORT_TOPIC_SEGMENTS[bucket]}_${locale}`;
}

/**
 * Built-in offline-first fallback slice covering every recovery cohort so daily notifications
 * and in-app lessons work cleanly even before the first backend sync completes.
 */
export const OFFLINE_FALLBACK_LESSONS: Record<AppLocale, readonly MicroLesson[]> = {
  fa: [
    {
      id: 'fa-offline-01',
      day: 1,
      cohort: '0d',
      topic: 'environmental-friction',
      notificationTitle: 'یادداشت روزانه شما آماده است',
      title: 'طراحی محیط، نه تکیه بر اراده لحظه‌ای',
      body: 'وقتی خستگی بالا می‌رود، تصمیم‌گیری لحظه‌ای ضعیف می‌شود. قرار دادن موانع فنی ساده باعث می‌شود در لحظه فشار، به اراده لحظه‌ای وابسته نباشید.',
      action: 'امشب پیش از خواب گوشی را در فاصله‌ای دورتر از تخت قرار دهید.',
    },
    {
      id: 'fa-offline-02',
      day: 2,
      cohort: '1-3d',
      topic: 'urge-surfing',
      notificationTitle: 'یادداشت روزانه شما آماده است',
      title: 'موج وسوسه اوج می‌گیرد و فرو می‌نشیند',
      body: 'پژوهش‌های رفتاری نشان می‌دهد شدت یک موج وسوسه معمولاً طی ۱۰ تا ۲۰ دقیقه به اوج می‌رسد و سپس آرام می‌شود. لازم نیست بجنگید؛ کافی است مشاهده کنید و عبور دهید.',
      action: 'هنگام بالا رفتن تنش، ۳ دقیقه فقط روی دم و بازدم ۴ ثانیه‌ای تمرکز کنید.',
    },
    {
      id: 'fa-offline-03',
      day: 5,
      cohort: '4-7d',
      topic: 'dopamine',
      notificationTitle: 'یادداشت روزانه شما آماده است',
      title: 'تنظیم دوباره مدار پاداش',
      body: 'محرک‌های شدید دیجیتال باعث می‌شوند فعالیت‌های آرام و واقعی موقتاً کسل‌کننده به نظر برسند. با کاهش تحریک مصنوعی، حساسیت طبیعی مغز به آرامش و انگیزه برمی‌گردد.',
      action: 'امروز ۲۰ دقیقه پیاده‌روی بدون گوشی یا مطالعه آرام انجام دهید.',
    },
    {
      id: 'fa-offline-04',
      day: 10,
      cohort: '8-14d',
      topic: 'cue-awareness',
      notificationTitle: 'یادداشت روزانه شما آماده است',
      title: 'شناسایی زنجیره پیش از وسوسه',
      body: 'عادت‌های ناخواسته ناگهانی شروع نمی‌شوند؛ معمولاً با اسکرول بی‌هدف، تنهایی شبانه یا خستگی آغاز می‌شوند. قطع کردن حلقه اول بسیار ساده‌تر از ایستادن در اوج است.',
      action: 'یک بازه پرخطر روز خود را در بخش آمار ثبت کنید و جایگزین ساده بسازید.',
    },
    {
      id: 'fa-offline-05',
      day: 21,
      cohort: '15-30d',
      topic: 'neuroplasticity',
      notificationTitle: 'یادداشت روزانه شما آماده است',
      title: 'شکل‌گیری مسیرهای عصبی آرام‌تر',
      body: 'پس از چند هفته انتخاب‌های آگاهانه، فاصله بین دیدن یک نشانه و واکنش خودکار بیشتر می‌شود و ذهن راحت‌تر به تعادل برمی‌گردد.',
      action: 'امروز ۳۰ دقیقه برای یک مهارت یا فعالیت سازنده زمان بگذارید.',
    },
    {
      id: 'fa-offline-06',
      day: 45,
      cohort: '31-60d',
      topic: 'sleep-hygiene',
      notificationTitle: 'یادداشت روزانه شما آماده است',
      title: 'ثبات خواب، سپر بلندمدت تمرکز',
      body: 'قشر پیش‌پیشانی مغز مسئول خویشتن‌داری است و به کم‌خوابی بسیار حساس است. حفظ برنامه خواب منظم از عودهای غافلگیرکننده جلوگیری می‌کند.',
      action: 'ساعت مشخصی برای کنار گذاشتن صفحه نمایش پیش از خواب تعیین کنید.',
    },
    {
      id: 'fa-offline-07',
      day: 75,
      cohort: '61-90d',
      topic: 'values',
      notificationTitle: 'یادداشت روزانه شما آماده است',
      title: 'بازگشت انرژی به زندگی واقعی',
      body: 'در این مرحله تمرکز از «پرهیز» به سمت «ساختن» منتقل می‌شود؛ روابط، کار عمیق و آرامش روزمره جایگزین چرخه‌های فرساینده می‌شوند.',
      action: 'یادداشت «دلیل شروع من» را مرور و در صورت نیاز به‌روزرسانی کنید.',
    },
    {
      id: 'fa-offline-08',
      day: 91,
      cohort: '90d+',
      topic: 'maintenance',
      notificationTitle: 'یادداشت روزانه شما آماده است',
      title: 'نگهداری آرام و بدون غفلت',
      body: 'ثبات بلندمدت به معنای بی‌نیازی از مرزهای سالم نیست؛ همان ساختار ساده‌ای که مسیر را ساخت، آن را بدون فشار نگه می‌دارد.',
      action: 'تنظیمات محافظت خود را مرور کنید و به روتین سالم روزانه ادامه دهید.',
    },
  ],
  en: [
    {
      id: 'en-offline-01',
      day: 1,
      cohort: '0d',
      topic: 'environmental-friction',
      notificationTitle: 'Your daily note is ready',
      title: 'Design your environment, not just willpower',
      body: 'When fatigue rises, split-second willpower drops sharply. Reliable technical friction keeps your decisions aligned with your values even on low-energy days.',
      action: "Charge your phone outside arm's reach of your bed tonight.",
    },
    {
      id: 'en-offline-02',
      day: 2,
      cohort: '1-3d',
      topic: 'urge-surfing',
      notificationTitle: 'Your daily note is ready',
      title: 'An urge rises, peaks, and subsides',
      body: 'Behavioral research shows an urge wave typically crests within 10 to 20 minutes and fades when not fed. You do not need to fight it—only observe and outlast it.',
      action: 'When tension rises, spend 3 minutes on slow 4-second box breathing.',
    },
    {
      id: 'en-offline-03',
      day: 5,
      cohort: '4-7d',
      topic: 'dopamine',
      notificationTitle: 'Your daily note is ready',
      title: 'Recalibrating your reward baseline',
      body: 'Supernormal digital stimuli temporarily flatten everyday motivation. Stepping back lets your dopamine sensitivity recover so ordinary life feels engaging again.',
      action: 'Take a 20-minute phone-free walk or read calmly today.',
    },
    {
      id: 'en-offline-04',
      day: 10,
      cohort: '8-14d',
      topic: 'cue-awareness',
      notificationTitle: 'Your daily note is ready',
      title: 'Interrupt the chain early',
      body: 'Unwanted habits rarely begin out of nowhere; they follow predictable cues like late-night scrolling or fatigue. Stepping out at step one is far easier than resisting at step five.',
      action: 'Log one trigger window in Stats and prepare a simple default routine.',
    },
    {
      id: 'en-offline-05',
      day: 21,
      cohort: '15-30d',
      topic: 'neuroplasticity',
      notificationTitle: 'Your daily note is ready',
      title: 'Steadier neural pathways take hold',
      body: 'After several steady weeks away from high-intensity triggers, the space between noticing a cue and choosing your response grows noticeably wider.',
      action: 'Dedicate 30 uninterrupted minutes today to a skill or craft you care about.',
    },
    {
      id: 'en-offline-06',
      day: 45,
      cohort: '31-60d',
      topic: 'sleep-hygiene',
      notificationTitle: 'Your daily note is ready',
      title: 'Consistent sleep protects long-term steadiness',
      body: 'Your prefrontal cortex governs deliberate self-regulation and is the first system impaired by sleep debt. Protecting your sleep protects your clarity.',
      action: 'Set a firm screen-off time at least 30 minutes before bed.',
    },
    {
      id: 'en-offline-07',
      day: 75,
      cohort: '61-90d',
      topic: 'values',
      notificationTitle: 'Your daily note is ready',
      title: 'Energy returns to real life',
      body: 'At this stage focus shifts from avoidance to building—deeper work, calmer presence, and meaningful routines naturally replace draining loops.',
      action: "Re-read your 'Why I Started' note and refine it if your clarity has deepened.",
    },
    {
      id: 'en-offline-08',
      day: 91,
      cohort: '90d+',
      topic: 'maintenance',
      notificationTitle: 'Your daily note is ready',
      title: 'Quiet maintenance without complacency',
      body: 'Long-term freedom does not mean dropping healthy boundaries; the same light guardrails that built your steadiness keep it effortless.',
      action: 'Review your protection settings and stay consistent with your core habits.',
    },
  ],
};

export function parseContentBundleJson(rawJson: string | null, locale: AppLocale): ContentBundle | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.lessons)) {
      return null;
    }
    const lessons: MicroLesson[] = [];
    for (const item of parsed.lessons) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (
        typeof rec.id === 'string' &&
        typeof rec.day === 'number' &&
        typeof rec.title === 'string' &&
        typeof rec.body === 'string' &&
        typeof rec.action === 'string'
      ) {
        const cohort = STREAK_BUCKETS.includes(rec.cohort as StreakBucket)
          ? (rec.cohort as StreakBucket)
          : computeStreakBucket(rec.day);
        lessons.push({
          id: rec.id,
          day: Math.max(1, Math.floor(rec.day)),
          cohort,
          topic: typeof rec.topic === 'string' ? rec.topic : 'focus',
          notificationTitle:
            typeof rec.notificationTitle === 'string' && rec.notificationTitle.trim()
              ? rec.notificationTitle.trim()
              : locale === 'fa'
                ? 'یادداشت روزانه شما آماده است'
                : 'Your daily note is ready',
          title: rec.title,
          body: rec.body,
          action: rec.action,
        });
      }
    }
    if (lessons.length === 0) return null;
    return {
      version: typeof parsed.version === 'string' ? parsed.version : '1.0.0',
      locale,
      lessons,
    };
  } catch {
    return null;
  }
}

export function selectLessonForStreakDay(
  lessons: readonly MicroLesson[],
  streakDays: number,
): MicroLesson {
  const effectiveDay = Math.max(1, Math.floor(streakDays) + 1);
  const sorted = [...lessons].sort((a, b) => a.day - b.day);
  let match = sorted[0]!;
  for (const lesson of sorted) {
    if (lesson.day <= effectiveDay) {
      match = lesson;
    } else {
      break;
    }
  }
  return match;
}
