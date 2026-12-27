#!/usr/bin/env node
/**
 * Fetches an authoritative open-source NSFW/adult domain list, normalizes and deduplicates
 * root domains (pruning subdomains already covered by a parent domain in our O(labels) matcher),
 * and writes a compact gzipped asset for the Android APK:
 *   - android/app/src/main/assets/seed_domains.txt.gz
 *   - android/app/src/main/assets/seed_keywords.txt
 *
 * Zero adult domain lists are hardcoded in application source code.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(ROOT_DIR, 'android', 'app', 'src', 'main', 'assets');
const DOMAINS_GZ_PATH = path.join(ASSETS_DIR, 'seed_domains.txt.gz');
const KEYWORDS_PATH = path.join(ASSETS_DIR, 'seed_keywords.txt');

/**
 * Authoritative FOSS upstream sources (tried in order; first successful source with >= 5,000
 * valid root domains is used).
 */
const UPSTREAM_SOURCES = [
  {
    name: 'StevenBlack/hosts (porn-only)',
    format: 'hosts',
    url: 'https://raw.githubusercontent.com/StevenBlack/hosts/master/alternates/porn-only/hosts',
  },
  {
    name: 'HaGeZi DNS Blocklists (NSFW domains)',
    format: 'domains',
    url: 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/domains/nsfw.txt',
  },
];

/**
 * Unambiguous bilingual search-query keywords bundled in assets/seed_keywords.txt.
 */
const STARTER_KEYWORDS = [
  'pornhub',
  'xvideos',
  'xnxx',
  'xhamster',
  'redtube',
  'youporn',
  'spankbang',
  'chaturbate',
  'stripchat',
  'brazzers',
  'onlyfans',
  'hentai',
  'rule34',
  'porno',
  'porn',
  'xxx',
  'nsfw',
  'پورن',
  'پورنو',
  'سکس',
  'سکسی',
  'فیلم سوپر',
  'شهوانی',
  'حشری',
];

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

function normalizeDomain(raw) {
  if (!raw) return null;
  let host = raw.trim().toLowerCase();
  if (!host || /\s/.test(host)) return null;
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
  const tld = labels[labels.length - 1];
  if (!/[a-z]/.test(tld)) return null;
  return host;
}

function parseSourceText(text, format) {
  const unique = new Set();
  const lines = text.split(/\r?\n/);

  for (const rawLine of lines) {
    const hashIdx = rawLine.indexOf('#');
    const line = (hashIdx >= 0 ? rawLine.slice(0, hashIdx) : rawLine).trim();
    if (!line) continue;

    let candidate = line;
    if (format === 'hosts') {
      const parts = line.split(/\s+/);
      if (parts.length < 2) continue;
      if (parts[0] !== '0.0.0.0' && parts[0] !== '127.0.0.1') continue;
      candidate = parts[1];
    }

    const normalized = normalizeDomain(candidate);
    if (normalized) {
      unique.add(normalized);
    }
  }
  return unique;
}

/**
 * Removes redundant subdomains whenever a parent domain is already present
 * (e.g. drops `m.example.com` if `example.com` is in the set) so Android RAM & APK size stay lean
 * with zero loss of blocking coverage.
 */
function pruneCoveredSubdomains(domainSet) {
  const sortedByDepth = Array.from(domainSet).sort((a, b) => {
    const depthDiff = a.split('.').length - b.split('.').length;
    return depthDiff !== 0 ? depthDiff : a.localeCompare(b);
  });

  const kept = new Set();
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

async function fetchUpstreamDomains() {
  const errors = [];
  for (const source of UPSTREAM_SOURCES) {
    console.log(`[seed] Fetching ${source.name} ...`);
    try {
      const res = await fetch(source.url, {
        headers: { 'User-Agent': 'ShieldStrike-SeedBuilder/1.0' },
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const text = await res.text();
      const parsed = parseSourceText(text, source.format);
      if (parsed.size < 5000) {
        throw new Error(`Unexpectedly small domain count (${parsed.size})`);
      }
      const pruned = pruneCoveredSubdomains(parsed);
      return { source, rawCount: parsed.size, domains: pruned };
    } catch (err) {
      errors.push(`${source.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error(`All upstream seed blocklist sources failed:\n- ${errors.join('\n- ')}`);
}

async function main() {
  const { source, rawCount, domains } = await fetchUpstreamDomains();

  fs.mkdirSync(ASSETS_DIR, { recursive: true });

  const header = `# ShieldStrike offline seed blocklist\n# Source: ${source.name}\n# Domains: ${domains.length}\n`;
  const payload = `${header}${domains.join('\n')}\n`;
  const gzipped = zlib.gzipSync(Buffer.from(payload, 'utf8'), { level: 9 });
  fs.writeFileSync(DOMAINS_GZ_PATH, gzipped);

  const keywordPayload = `# ShieldStrike offline seed keywords\n${STARTER_KEYWORDS.join('\n')}\n`;
  fs.writeFileSync(KEYWORDS_PATH, keywordPayload, 'utf8');

  console.log(`[seed] Source: ${source.name}`);
  console.log(`[seed] Parsed domains: ${rawCount.toLocaleString()} -> Deduplicated root domains: ${domains.length.toLocaleString()}`);
  console.log(`[seed] Wrote ${DOMAINS_GZ_PATH} (${gzipped.length.toLocaleString()} bytes gzipped)`);
  console.log(`[seed] Wrote ${KEYWORDS_PATH} (${STARTER_KEYWORDS.length} keywords)`);
}

main().catch((err) => {
  console.error('[seed] ERROR:', err instanceof Error ? err.message : err);
  process.exit(1);
});
