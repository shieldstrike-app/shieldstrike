import { describe, expect, it } from 'vitest';
import { ACTIVE_LOCALES, DEFAULT_LOCALE, LOCALE_REGISTRY } from './locales';
import rootEn from '../../messages/en.json';
import rootFa from '../../messages/fa.json';
import en from './messages/en.json';
import fa from './messages/fa.json';

type MessageRecord = Record<string, unknown>;

const PROTOTYPE_COPY_MARKERS = ['design preview prototype', 'نسخه نمونه طراحی'] as const;
const FORBIDDEN_DESIGN_COPY = [
  'پناهگاه شبانه',
  'قفل اصطکاک',
  'موانع دفع‌شده',
  'نبض بهبودی',
] as const;

function flattenLeafEntries(obj: MessageRecord, prefix = ''): Record<string, unknown> {
  const entries: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(entries, flattenLeafEntries(value as MessageRecord, fullKey));
    } else {
      entries[fullKey] = value;
    }
  }

  return entries;
}

function extractPlaceholders(value: string): string[] {
  return [...value.matchAll(/\{([a-zA-Z0-9_]+)\}/g)]
    .map((match) => match[1] ?? '')
    .filter(Boolean)
    .sort();
}

describe('i18n locale registry & message parity', () => {
  it('registers Persian (RTL, default) and English (LTR) in LOCALE_REGISTRY', () => {
    expect(DEFAULT_LOCALE).toBe('fa');
    expect(ACTIVE_LOCALES).toEqual(['fa', 'en']);
    expect(LOCALE_REGISTRY.fa.dir).toBe('rtl');
    expect(LOCALE_REGISTRY.en.dir).toBe('ltr');
  });

  it('maintains 100% leaf-key parity between fa.json and en.json', () => {
    const faLeaves = flattenLeafEntries(fa);
    const enLeaves = flattenLeafEntries(en);

    const faKeys = Object.keys(faLeaves).sort();
    const enKeys = Object.keys(enLeaves).sort();

    const missingInEn = faKeys.filter((key) => !(key in enLeaves));
    const missingInFa = enKeys.filter((key) => !(key in faLeaves));

    expect(faKeys.length).toBeGreaterThan(0);
    expect(missingInEn).toEqual([]);
    expect(missingInFa).toEqual([]);
    expect(faKeys).toEqual(enKeys);
    expect(rootFa).toEqual(fa);
    expect(rootEn).toEqual(en);
  });

  it('contains only non-empty strings without prototype/forbidden copy and preserves placeholders', () => {
    const faLeaves = flattenLeafEntries(fa);
    const enLeaves = flattenLeafEntries(en);

    for (const [key, faValue] of Object.entries(faLeaves)) {
      const enValue = enLeaves[key];

      expect(typeof faValue, `fa.${key} must be a string`).toBe('string');
      expect(typeof enValue, `en.${key} must be a string`).toBe('string');

      const faText = String(faValue).trim();
      const enText = String(enValue).trim();

      expect(faText.length, `fa.${key} must not be empty`).toBeGreaterThan(0);
      expect(enText.length, `en.${key} must not be empty`).toBeGreaterThan(0);

      for (const marker of PROTOTYPE_COPY_MARKERS) {
        expect(faText.toLowerCase()).not.toContain(marker);
        expect(enText.toLowerCase()).not.toContain(marker);
      }

      for (const forbidden of FORBIDDEN_DESIGN_COPY) {
        expect(faText, `fa.${key} contains forbidden phrase`).not.toContain(forbidden);
      }

      expect(
        extractPlaceholders(faText),
        `placeholder tokens for "${key}" must match between fa and en`,
      ).toEqual(extractPlaceholders(enText));
    }
  });
});
