import { z } from 'zod';
import { ALLOWED_REPORT_CATEGORIES } from '../db/models/BlocklistReport.js';
import type { ApiRequest, ApiResponse } from '../lib/httpRouter.js';
import {
  isEtagMatch,
  objectionBlocklistReportStore,
  readCompiledBlocklist,
  submitDomainReport,
  type BlocklistReportStore,
} from '../services/blocklistService.js';

const ReportDomainSchema = z
  .object({
    domain: z.string().trim().min(3).max(255),
    category: z.enum(ALLOWED_REPORT_CATEGORIES).default('adult'),
  })
  .strict();

export interface BlocklistControllerDeps {
  readonly compiledBlocklistGzPath: string;
  readonly reportStore?: BlocklistReportStore;
}

export function createBlocklistController(deps: BlocklistControllerDeps) {
  const store = deps.reportStore ?? objectionBlocklistReportStore;

  return {
    getLatest: async (req: ApiRequest, res: ApiResponse) => {
      const asset = await readCompiledBlocklist(deps.compiledBlocklistGzPath);
      res.setHeader('ETag', asset.etag);
      res.setHeader('X-Blocklist-Sha256', asset.sha256Hex);
      res.setHeader('X-Blocklist-Version', asset.version);
      res.setHeader('Cache-Control', 'public, max-age=3600, must-revalidate');

      if (isEtagMatch(req.headers['if-none-match'], asset.etag)) {
        res.statusCode = 304;
        res.end();
        return;
      }

      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Content-Length', String(asset.gzipBuffer.length));
      res.statusCode = 200;
      res.end(asset.gzipBuffer);
    },

    reportDomain: async (req: ApiRequest, res: ApiResponse) => {
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      const parsed = ReportDomainSchema.parse(req.body);
      const result = await submitDomainReport(parsed.domain, parsed.category, store);
      return res.status(result.deduplicated ? 200 : 201).json({
        status: 'ok',
        code: result.deduplicated ? 'BLOCKLIST_REPORT_INCREMENTED' : 'BLOCKLIST_REPORT_RECORDED',
        data: result,
      });
    },
  };
}
