import { getLocaleMeta, type AppLocale } from './locales';
import en from './messages/en.json';
import fa from './messages/fa.json';

export type Messages = typeof fa;

const BUNDLES: Record<AppLocale, Messages> = { fa, en };

export function getMessages(locale: AppLocale): Messages {
  return BUNDLES[locale];
}

export function interpolate(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key: string) => {
    const value = params[key];
    return value === undefined ? `{${key}}` : String(value);
  });
}

export function formatNumber(locale: AppLocale, value: number, pad = 1): string {
  const { bcp47 } = getLocaleMeta(locale);
  return value.toLocaleString(bcp47, {
    useGrouping: false,
    minimumIntegerDigits: pad,
  });
}

export function formatGroupedNumber(locale: AppLocale, value: number): string {
  const { bcp47 } = getLocaleMeta(locale);
  return value.toLocaleString(bcp47, { useGrouping: true });
}

export function formatDateTime(locale: AppLocale, epochMs: number): string {
  const { bcp47 } = getLocaleMeta(locale);
  try {
    return new Intl.DateTimeFormat(bcp47, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(epochMs));
  } catch {
    return new Date(epochMs).toISOString().slice(0, 16).replace('T', ' ');
  }
}

export function formatShortIsoDate(locale: AppLocale, isoDate: string): string {
  const { bcp47 } = getLocaleMeta(locale);
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((p) => Number.isNaN(p))) {
    return isoDate;
  }
  const date = new Date(parts[0]!, parts[1]! - 1, parts[2]!);
  try {
    return new Intl.DateTimeFormat(bcp47, {
      month: 'short',
      day: 'numeric',
    }).format(date);
  } catch {
    return isoDate;
  }
}

export function formatRemainingDuration(locale: AppLocale, remainingMs: number): string {
  const totalMinutes = Math.max(1, Math.ceil(remainingMs / 60_000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;

  if (locale === 'fa') {
    if (days > 0) return `${formatNumber(locale, days)} روز و ${formatNumber(locale, hours)} ساعت`;
    if (hours > 0) return `${formatNumber(locale, hours)} ساعت و ${formatNumber(locale, minutes)} دقیقه`;
    return `${formatNumber(locale, minutes)} دقیقه`;
  }
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}
