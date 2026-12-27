import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import { fn, raw, UniqueViolationError } from 'objection';
import BlocklistReport, {
  ALLOWED_REPORT_CATEGORIES,
  type ReportCategory,
  type ReportStatus,
} from '../db/models/BlocklistReport.js';
import DefaultModel, { db } from '../db/models/core/DefaultModel.js';
import { AppError } from '../lib/AppError.js';
import { normalizeDomain } from '../lib/domain.js';

export interface CompiledBlocklistAsset {
  readonly gzipBuffer: Buffer;
  readonly sha256Hex: string;
  readonly etag: string;
  readonly version: string;
  readonly domainCount: number;
}

export interface ReportDomainResult {
  readonly domain: string;
  readonly category: ReportCategory;
  readonly status: ReportStatus;
  readonly deduplicated: boolean;
}

export interface BlocklistReportStore {
  recordReport(domain: string, category: ReportCategory): Promise<ReportDomainResult>;
}

/**
 * Default Objection.js persistence implementation for anonymous community blocklist reports.
 * Uses DefaultModel.transaction() + row locking + single-patch atomic increment.
 */
export const objectionBlocklistReportStore: BlocklistReportStore = {
  async recordReport(domain: string, category: ReportCategory): Promise<ReportDomainResult> {
    db();
    const runTransaction = async (): Promise<ReportDomainResult> =>
      await DefaultModel.transaction(async (trx) => {
        const existing = await BlocklistReport.query(trx)
          .where('domain_normalized', domain)
          .forUpdate()
          .first();

        if (existing) {
          await BlocklistReport.query(trx)
            .where('id', existing.id)
            .patch({
              report_count: raw('?? + 1', ['report_count']),
              last_reported_at: fn.now(),
            });
          return {
            domain,
            category: existing.category,
            status: existing.status,
            deduplicated: true,
          };
        }

        await BlocklistReport.query(trx).insert({
          domain_normalized: domain,
          category,
          report_count: 1,
          status: 'pending',
          is_published: 0,
        });
        return {
          domain,
          category,
          status: 'pending',
          deduplicated: false,
        };
      });

    try {
      return await runTransaction();
    } catch (err) {
      if (err instanceof UniqueViolationError) {
        // Concurrent absent-row insert race: retry once to increment cleanly.
        return await runTransaction();
      }
      throw err;
    }
  },
};

interface CachedBundle {
  readonly mtimeMs: number;
  readonly asset: CompiledBlocklistAsset;
}

let cachedBundle: CachedBundle | null = null;

export function resetBlocklistCacheForTests(): void {
  cachedBundle = null;
}

export async function readCompiledBlocklist(filePath: string): Promise<CompiledBlocklistAsset> {
  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    throw new AppError(503, 'BLOCKLIST_NOT_COMPILED');
  }

  if (cachedBundle && cachedBundle.mtimeMs === stat.mtimeMs) {
    return cachedBundle.asset;
  }

  let gzipBuffer: Buffer;
  try {
    gzipBuffer = await fs.readFile(filePath);
  } catch {
    throw new AppError(503, 'BLOCKLIST_NOT_COMPILED');
  }

  const sha256Hex = crypto.createHash('sha256').update(gzipBuffer).digest('hex');
  let version = 'unknown';
  let domainCount = 0;

  try {
    const plain = zlib.gunzipSync(gzipBuffer).toString('utf8');
    const parsed = JSON.parse(plain) as { version?: unknown; domainCount?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim().length > 0) {
      version = parsed.version.trim();
    }
    if (typeof parsed.domainCount === 'number' && Number.isFinite(parsed.domainCount)) {
      domainCount = parsed.domainCount;
    }
  } catch {
    throw new AppError(503, 'BLOCKLIST_CORRUPT');
  }

  const asset: CompiledBlocklistAsset = {
    gzipBuffer,
    sha256Hex,
    etag: `"${sha256Hex}"`,
    version,
    domainCount,
  };
  cachedBundle = { mtimeMs: stat.mtimeMs, asset };
  return asset;
}

export function isEtagMatch(ifNoneMatchHeader: string | string[] | undefined, etag: string): boolean {
  if (!ifNoneMatchHeader) return false;
  const raw = Array.isArray(ifNoneMatchHeader) ? ifNoneMatchHeader.join(',') : ifNoneMatchHeader;
  const normalizedTarget = etag.replace(/^W\//, '').trim();
  for (const candidate of raw.split(',')) {
    const cleaned = candidate.trim();
    if (cleaned === '*') return true;
    if (cleaned.replace(/^W\//, '') === normalizedTarget) return true;
  }
  return false;
}

export async function submitDomainReport(
  rawDomain: string,
  category: ReportCategory,
  store: BlocklistReportStore = objectionBlocklistReportStore,
): Promise<ReportDomainResult> {
  const normalized = normalizeDomain(rawDomain);
  if (!normalized) {
    throw new AppError(400, 'INVALID_DOMAIN');
  }
  if (!ALLOWED_REPORT_CATEGORIES.includes(category)) {
    throw new AppError(400, 'INVALID_CATEGORY');
  }
  return await store.recordReport(normalized, category);
}
