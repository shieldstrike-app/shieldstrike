const IGNORED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'local',
  'broadcasthost',
  'ip6-localhost',
  'ip6-loopback',
  'ip6-localnet',
  'ip6-mcastprefix',
  'ip6-allnodes',
  'ip6-allrouters',
  'ip6-allhosts',
  '0.0.0.0',
]);

/**
 * Normalizes a raw hostname or URL into a canonical RFC-valid lowercase domain
 * (strips scheme, port, path, userinfo, trailing dots, and canonical `www.`).
 */
export function normalizeDomain(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  let host = raw.trim().toLowerCase();
  if (!host || /\s/.test(host)) return null;

  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^\/\//, '');
  host = host.split(/[/?#]/, 1)[0] ?? '';
  host = host.split('@').pop() ?? '';
  if (host.startsWith('[')) return null;
  host = host.split(':', 1)[0] ?? '';
  host = host.replace(/^\.+|\.+$/g, '');

  if (host.startsWith('www.')) {
    const stripped = host.slice(4);
    if (stripped.includes('.')) host = stripped;
  }

  if (IGNORED_HOSTS.has(host)) return null;
  if (host.length < 3 || host.length > 253 || !host.includes('.')) return null;

  const labels = host.split('.');
  if (labels.length < 2) return null;
  for (const label of labels) {
    if (!label || label.length > 63) return null;
    if (label.startsWith('-') || label.endsWith('-')) return null;
    if (!/^[a-z0-9-]+$/.test(label)) return null;
  }
  const tld = labels[labels.length - 1] ?? '';
  if (!/[a-z]/.test(tld)) return null;
  return host;
}

/**
 * Deduplicates subdomains already covered by a parent domain in O(labels) suffix lookup.
 */
export function pruneCoveredSubdomains(domains: Iterable<string>): string[] {
  const unique = new Set<string>();
  for (const raw of domains) {
    const normalized = normalizeDomain(raw);
    if (normalized) unique.add(normalized);
  }

  const sortedByDepth = Array.from(unique).sort((a, b) => {
    const depthDiff = a.split('.').length - b.split('.').length;
    return depthDiff !== 0 ? depthDiff : a.localeCompare(b);
  });

  const kept = new Set<string>();
  for (const host of sortedByDepth) {
    let covered = false;
    let dot = host.indexOf('.');
    while (dot !== -1) {
      const parent = host.slice(dot + 1);
      if (!parent.includes('.')) break;
      if (kept.has(parent)) {
        covered = true;
        break;
      }
      dot = host.indexOf('.', dot + 1);
    }
    if (!covered) {
      kept.add(host);
    }
  }

  return Array.from(kept).sort();
}
