import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { loadConfig } from '../src/config.js';
import BlocklistRelease from '../src/db/models/BlocklistRelease.js';
import BlocklistReport from '../src/db/models/BlocklistReport.js';
import DefaultModel, { db, destroyDb } from '../src/db/models/core/DefaultModel.js';
import { normalizeDomain, pruneCoveredSubdomains } from '../src/lib/domain.js';

interface UpstreamSource {
  readonly name: string;
  readonly format: 'hosts' | 'domains';
  readonly url: string;
}

const UPSTREAM_SOURCES: readonly UpstreamSource[] = [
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

const DEFAULT_KEYWORDS: readonly string[] = [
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

function parseDomainText(text: string, format: 'hosts' | 'domains'): string[] {
  const out: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const hash = rawLine.indexOf('#');
    const line = (hash >= 0 ? rawLine.slice(0, hash) : rawLine).trim();
    if (!line) continue;
    let candidate = line;
    if (format === 'hosts') {
      const parts = line.split(/\s+/);
      if (parts.length < 2) continue;
      if (parts[0] !== '0.0.0.0' && parts[0] !== '127.0.0.1') continue;
      candidate = parts[1] ?? '';
    }
    const normalized = normalizeDomain(candidate);
    if (normalized) out.push(normalized);
  }
  return out;
}

async function fetchUpstreamDomains(): Promise<{ sourceName: string; domains: string[] }> {
  const errors: string[] = [];
  for (const source of UPSTREAM_SOURCES) {
    try {
      const res = await fetch(source.url, {
        headers: { 'User-Agent': 'ShieldStrike-BlocklistCompiler/1.0' },
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const parsed = parseDomainText(text, source.format);
      if (parsed.length < 5000) throw new Error(`Too few domains (${parsed.length})`);
      return { sourceName: source.name, domains: parsed };
    } catch (err) {
      errors.push(`${source.name}: ${err instanceof Error ? err.message : 'fetch_failed'}`);
    }
  }
  throw new Error(`All upstream sources failed: ${errors.join('; ')}`);
}

async function readCommunityFile(filePath: string): Promise<string[]> {
  try {
    const text = await fs.readFile(filePath, 'utf8');
    return parseDomainText(text, 'domains');
  } catch {
    return [];
  }
}

async function loadApprovedDbDomains(): Promise<string[]> {
  db();
  const rows = await BlocklistReport.query()
    .where({ status: 'approved', is_published: 1 })
    .select('domain_normalized');
  return rows.map((row) => row.domain_normalized);
}

function buildSemanticVersion(now: Date): string {
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const hh = String(now.getUTCHours()).padStart(2, '0');
  const min = String(now.getUTCMinutes()).padStart(2, '0');
  return `1.${yyyy}${mm}${dd}.${hh}${min}`;
}

export async function compileBlocklist(options: { skipDb?: boolean } = {}): Promise<{
  version: string;
  sha256Hex: string;
  domainCount: number;
  gzipBytes: number;
  outputPath: string;
}> {
  const cfg = loadConfig();
  const skipDb = options.skipDb ?? process.argv.includes('--no-db');

  const [{ sourceName, domains: upstreamDomains }, communityDomains, dbDomains] = await Promise.all([
    fetchUpstreamDomains(),
    readCommunityFile(cfg.paths.communityBlocklistTxt),
    skipDb ? Promise.resolve<string[]>([]) : loadApprovedDbDomains(),
  ]);

  const mergedRootDomains = pruneCoveredSubdomains([
    ...upstreamDomains,
    ...communityDomains,
    ...dbDomains,
  ]);

  const now = new Date();
  const version = buildSemanticVersion(now);
  const payload = JSON.stringify({
    version,
    generatedAtUtc: now.toISOString(),
    source: sourceName,
    domainCount: mergedRootDomains.length,
    domains: mergedRootDomains,
    keywords: DEFAULT_KEYWORDS,
  });

  const gzipBuffer = zlib.gzipSync(Buffer.from(payload, 'utf8'), { level: 9 });
  const sha256Hex = crypto.createHash('sha256').update(gzipBuffer).digest('hex');

  const outputPath = cfg.paths.compiledBlocklistGz;
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  const tmpPath = `${outputPath}.tmp`;
  await fs.writeFile(tmpPath, gzipBuffer);
  await fs.rename(tmpPath, outputPath);

  if (!skipDb) {
    db();
    await DefaultModel.transaction(async (trx) => {
      await BlocklistRelease.query(trx).where('is_active', 1).patch({ is_active: 0 });
      await BlocklistRelease.query(trx).insert({
        version,
        sha256_hex: sha256Hex,
        domain_count: mergedRootDomains.length,
        gzip_bytes: gzipBuffer.length,
        is_active: 1,
      });
    });
  }

  return {
    version,
    sha256Hex,
    domainCount: mergedRootDomains.length,
    gzipBytes: gzipBuffer.length,
    outputPath,
  };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

if (isDirectRun) {
  compileBlocklist()
    .then(async (result) => {
      process.stdout.write(
        JSON.stringify({
          event: 'blocklist.compiled',
          version: result.version,
          domainCount: result.domainCount,
          gzipBytes: result.gzipBytes,
          sha256Hex: result.sha256Hex,
        }) + '\n',
      );
      await destroyDb();
    })
    .catch(async (err) => {
      process.stderr.write(`Blocklist compile failed: ${err instanceof Error ? err.message : 'UnknownError'}\n`);
      await destroyDb();
      process.exit(1);
    });
}
