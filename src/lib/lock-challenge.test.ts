import { describe, expect, it } from 'vitest';
import {
  CHALLENGE_CHARSET,
  DEFAULT_CHALLENGE_LENGTH,
  MAX_CHALLENGE_LENGTH,
  MIN_CHALLENGE_LENGTH,
  PROMISE_SENTENCES_EN,
  PROMISE_SENTENCES_FA,
  clampChallengeLength,
  createChallenge,
  createPromiseChallenge,
  estimatePromiseCount,
  firstMismatch,
  isSingleKeystroke,
  normalizePromiseText,
} from './lock-challenge';

const FORBIDDEN_FA_PHRASES = ['پناهگاه شبانه', 'قفل اصطکاک', 'موانع دفع‌شده', 'نبض بهبودی'];

describe('friction lock challenge', () => {
  it('creates distinct cryptographically random strings of configured length', () => {
    const a = createChallenge();
    expect(a).toHaveLength(DEFAULT_CHALLENGE_LENGTH);
    expect([...a].every((c) => CHALLENGE_CHARSET.includes(c))).toBe(true);
    expect(createChallenge()).not.toBe(a);

    const custom = createChallenge(250);
    expect(custom).toHaveLength(250);
    expect(clampChallengeLength(20)).toBe(MIN_CHALLENGE_LENGTH);
    expect(clampChallengeLength(999)).toBe(MAX_CHALLENGE_LENGTH);
  });

  it('builds whole bilingual self-commitment promises without ZWNJ traps or forbidden copy', () => {
    for (const sentence of PROMISE_SENTENCES_FA) {
      expect(sentence).not.toContain('\u200C');
      for (const forbidden of FORBIDDEN_FA_PHRASES) {
        expect(sentence).not.toContain(forbidden);
      }
    }

    const faChallenge = createPromiseChallenge(150, 'fa');
    expect(faChallenge.locale).toBe('fa');
    expect(faChallenge.sentences.length).toBeGreaterThanOrEqual(2);
    expect(faChallenge.fullText).toBe(faChallenge.sentences.join(' '));
    expect(faChallenge.fullText.length).toBeGreaterThanOrEqual(150);

    const enChallenge = createPromiseChallenge(250, 'en');
    expect(enChallenge.locale).toBe('en');
    expect(enChallenge.sentences.length).toBeGreaterThanOrEqual(4);
    expect(enChallenge.fullText.length).toBeGreaterThanOrEqual(250);
    expect(enChallenge.sentences.every((s) => PROMISE_SENTENCES_EN.includes(s))).toBe(true);

    expect(estimatePromiseCount(100)).toBeGreaterThanOrEqual(2);
    expect(estimatePromiseCount(500)).toBeGreaterThan(estimatePromiseCount(150));
  });

  it('normalizes Arabic/Persian keyboard variants cleanly for Android IMEs', () => {
    expect(normalizePromiseText('مي‌مانم\nكامل\tياد')).toBe('می مانم کامل یاد');
    expect(normalizePromiseText('hello   world')).toBe('hello world');
  });

  it('accepts typing and deleting, rejects multi-character insertion', () => {
    expect(isSingleKeystroke('ab', 'abc')).toBe(true);
    expect(isSingleKeystroke('aa', 'aaa')).toBe(true);
    expect(isSingleKeystroke('abcd', 'ad')).toBe(true);
    expect(isSingleKeystroke('abc', '')).toBe(true);
    expect(isSingleKeystroke('', 'ab')).toBe(false);
    expect(isSingleKeystroke('ab', 'abcd')).toBe(false);
    expect(isSingleKeystroke('teh', 'xyz')).toBe(false);

    // Sentence mode allows up to 2 chars for normal IME letter+space commits, still blocks pastes
    expect(isSingleKeystroke('من', 'من ب', 2)).toBe(true);
    expect(isSingleKeystroke('من', 'من به خودم', 2)).toBe(false);
  });

  it('reports the first wrong character', () => {
    expect(firstMismatch('abc', 'ab')).toBe(-1);
    expect(firstMismatch('abc', 'aXc')).toBe(1);
  });
});
