import { AppError } from '../lib/AppError.js';
import type { ApiRequest, ApiResponse } from '../lib/httpRouter.js';
import { isEtagMatch } from '../services/blocklistService.js';
import { loadContentBundle, type ContentLocale } from '../services/contentService.js';

export interface ContentControllerDeps {
  readonly contentDir: string;
}

function parseLocaleQuery(raw: string | string[] | undefined): ContentLocale {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === '' || value === 'fa') {
    return 'fa';
  }
  if (value === 'en') {
    return 'en';
  }
  throw new AppError(400, 'INVALID_LOCALE');
}

export function createContentController(deps: ContentControllerDeps) {
  return {
    getBundle: async (req: ApiRequest, res: ApiResponse) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const queryLang = req.query?.lang ?? url.searchParams.get('lang') ?? undefined;
      const locale = parseLocaleQuery(queryLang);

      const loaded = await loadContentBundle(deps.contentDir, locale);
      res.setHeader('ETag', loaded.etag);
      res.setHeader('Cache-Control', 'public, max-age=3600, must-revalidate');

      if (isEtagMatch(req.headers['if-none-match'], loaded.etag)) {
        res.statusCode = 304;
        res.end();
        return;
      }

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.statusCode = 200;
      res.end(loaded.rawJson);
    },
  };
}
