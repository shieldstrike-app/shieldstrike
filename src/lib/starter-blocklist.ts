/**
 * Pure input normalization helpers for user-managed custom domains and keywords.
 * The built-in base blocklist is bundled as a compressed Android asset (`seed_domains.txt.gz`)
 * and managed independently inside native BlockerStorage.java (never overwritten by custom rules).
 */
export function normalizeCustomDomainInput(raw: string): string | null {
  let s = raw.trim().toLowerCase();
  if (!s || /\s/.test(s)) return null;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^\/\//, '');
  s = s.split(/[/?#]/, 1)[0] ?? '';
  s = s.split('@').pop() ?? '';
  s = s.split(':', 1)[0] ?? '';
  s = s.replace(/^\.+|\.+$/g, '');
  if (s.startsWith('www.') && s.slice(4).includes('.')) {
    s = s.slice(4);
  }
  if (!s.includes('.') || s.includes('..') || !/^[a-z0-9.-]+$/.test(s)) {
    return null;
  }
  const tld = s.split('.').pop() ?? '';
  if (!/[a-z]/.test(tld)) return null;
  return s;
}

export function normalizeCustomKeywordInput(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  return cleaned.length >= 2 ? cleaned : null;
}
