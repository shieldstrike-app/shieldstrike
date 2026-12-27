import type { AppLocale } from '@/i18n/locales';

/** Alphanumeric fallback charset (kept for compatibility with tests/utilities). */
export const CHALLENGE_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
export const DEFAULT_CHALLENGE_LENGTH = 150;
export const MIN_CHALLENGE_LENGTH = 100;
export const MAX_CHALLENGE_LENGTH = 500;

/**
 * Curated BlockerHero-style self-commitment promises in Persian.
 * Uses clean standard Persian letters + normal spaces (no ZWNJ/rare punctuation traps)
 * so Android Persian keyboards type smoothly without false-mismatch friction.
 */
export const PROMISE_SENTENCES_FA: readonly string[] = [
  'من برای آرامش ذهن و تمرکز واقعی خودم این مسیر را انتخاب کردم',
  'یک لحظه هیجان زودگذر ارزش از دست دادن آرامش امروز من را ندارد',
  'من کنترل انتخاب های خودم را در دست دارم و به تعهدم پایبند می مانم',
  'وسوسه مثل یک موج است بالا می آید و چند دقیقه بعد آرام می شود',
  'من به خودم قول می دهم به جای فرار لحظه ای مراقب سلامت ذهنم باشم',
  'زمان و انرژی من ارزشمند است و آن را صرف ساختن زندگی واقعی می کنم',
  'من در لحظه خستگی یا تنهایی تصمیم عجولانه نمی گیرم و مکث می کنم',
  'هر بار که از یک موج عبور می کنم اراده و اعتماد به نفس من قوی تر می شود',
  'من سزاوار ذهنی شفاف خواب آرام و حضوری واقعی در کنار عزیزانم هستم',
  'امروز هم به پیمان خودم وفادار می مانم و به مسیر پاکی ادامه می دهم',
  'من با آگاهی و خونسردی از این لحظه عبور می کنم و پشیمانی نمی سازم',
  'رشد واقعی با تصمیم های کوچک و صادقانه در همین لحظه ساخته می شود',
];

/**
 * Curated self-commitment promises in English (plain ASCII characters & spaces).
 */
export const PROMISE_SENTENCES_EN: readonly string[] = [
  'I choose a clear mind and real focus over a brief impulse.',
  'A passing urge is never worth trading away my peace today.',
  'I am in charge of my choices and I keep my promise to myself.',
  'Every urge rises like a wave and fades when I stay steady.',
  'I promise to protect my energy and invest it in real life.',
  'When I feel tired or lonely I pause instead of acting fast.',
  'Each calm decision strengthens my self-respect and clarity.',
  'My time and attention matter more than a fleeting distraction.',
  'I stay loyal to the person I am working hard to become.',
  'I can wait a few quiet minutes until this wave settles down.',
  'Real freedom grows from honest choices made in hard moments.',
  'Today I protect my focus, my sleep, and my peace of mind.',
];

export interface PromiseChallenge {
  readonly locale: AppLocale;
  readonly sentences: readonly string[];
  readonly fullText: string;
}

export function clampChallengeLength(length: number): number {
  if (!Number.isFinite(length)) return DEFAULT_CHALLENGE_LENGTH;
  if (length < MIN_CHALLENGE_LENGTH) return MIN_CHALLENGE_LENGTH;
  if (length > MAX_CHALLENGE_LENGTH) return MAX_CHALLENGE_LENGTH;
  return Math.trunc(length);
}

/** Estimates how many whole self-commitment promise sentences fit the selected target length. */
export function estimatePromiseCount(length: number): number {
  return Math.max(2, Math.round(clampChallengeLength(length) / 58));
}

function cryptoRandomInt(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x1_0000_0000 / maxExclusive) * maxExclusive;
  let value = 0;
  do {
    crypto.getRandomValues(buf);
    value = buf[0] ?? 0;
  } while (value >= limit);
  return value % maxExclusive;
}

/**
 * Selects a cryptographically shuffled sequence of whole self-commitment promise sentences
 * matching the configured target length (`100`–`500` characters) without cutting mid-sentence.
 */
export function createPromiseChallenge(
  length = DEFAULT_CHALLENGE_LENGTH,
  locale: AppLocale = 'fa',
): PromiseChallenge {
  const targetLength = clampChallengeLength(length);
  const pool = [...(locale === 'fa' ? PROMISE_SENTENCES_FA : PROMISE_SENTENCES_EN)];

  // Fisher-Yates shuffle using crypto.getRandomValues
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = cryptoRandomInt(i + 1);
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }

  const sentences: string[] = [];
  let totalChars = 0;
  for (const sentence of pool) {
    sentences.push(sentence);
    totalChars += sentence.length + (sentences.length > 1 ? 1 : 0);
    if (totalChars >= targetLength && sentences.length >= 2) {
      break;
    }
  }

  return {
    locale,
    sentences,
    fullText: sentences.join(' '),
  };
}

/**
 * Normalizes Persian/Arabic keyboard variants (`ي`/`ى` → `ی`, `ك` → `ک`, ZWNJ/newlines → space)
 * so Android keyboards (SwiftKey/Gboard/Samsung) never punish valid Persian typing.
 */
export function normalizePromiseText(raw: string): string {
  return raw
    .replace(/[\u064A\u0649]/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9')
    .replace(/[\u200C\u200F\u200E\r\n\t]/g, ' ')
    .replace(/ {2,}/g, ' ');
}

/** Cryptographically random alphanumeric generator retained for compatibility. */
export function createChallenge(length = DEFAULT_CHALLENGE_LENGTH): string {
  const targetLength = clampChallengeLength(length);
  const size = CHALLENGE_CHARSET.length;
  const limit = 256 - (256 % size);
  const buffer = new Uint8Array(targetLength * 2);
  let out = '';
  while (out.length < targetLength) {
    crypto.getRandomValues(buffer);
    for (const byte of buffer) {
      if (byte < limit && out.length < targetLength) {
        out += CHALLENGE_CHARSET.charAt(byte % size);
      }
    }
  }
  return out;
}

/**
 * True when `next` differs from `prev` by at most `maxInserted` characters (deletions always allowed).
 * Default `1` for strict single-keystroke checks; use `2` for sentence typing so IME char+space
 * commits work smoothly while paste/clipboard/word-suggestion bulk insertions are strictly blocked.
 */
export function isSingleKeystroke(prev: string, next: string, maxInserted = 1): boolean {
  const shortest = Math.min(prev.length, next.length);
  let head = 0;
  while (head < shortest && prev[head] === next[head]) head += 1;
  let tail = 0;
  while (
    tail < shortest - head &&
    prev[prev.length - 1 - tail] === next[next.length - 1 - tail]
  ) {
    tail += 1;
  }
  return next.length - head - tail <= maxInserted;
}

export function firstMismatch(challenge: string, typed: string): number {
  for (let i = 0; i < typed.length; i += 1) {
    if (typed[i] !== challenge[i]) return i;
  }
  return -1;
}
