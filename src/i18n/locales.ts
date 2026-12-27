export const LOCALE_REGISTRY = {
  fa: {
    code: 'fa',
    dir: 'rtl',
    bcp47: 'fa-IR',
    nativeLabel: 'فارسی',
  },
  en: {
    code: 'en',
    dir: 'ltr',
    bcp47: 'en-US',
    nativeLabel: 'English',
  },
} as const;

export type AppLocale = keyof typeof LOCALE_REGISTRY;
export const ACTIVE_LOCALES = Object.keys(LOCALE_REGISTRY) as [AppLocale, ...AppLocale[]];
export const DEFAULT_LOCALE: AppLocale = 'fa';

export function getLocaleMeta(locale: AppLocale) {
  return LOCALE_REGISTRY[locale];
}
