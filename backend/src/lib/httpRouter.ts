import { createRouter } from 'next-connect';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { UniqueViolationError } from 'objection';
import { ZodError } from 'zod';
import { AppError } from './AppError.js';
import { logger } from './logger.js';

export interface ApiRequest extends IncomingMessage {
  params?: Record<string, string>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
  rawBody?: Buffer;
  requestId?: string;
  _bieDispatchRouter?: unknown;
}

export interface ApiResponse extends ServerResponse {
  status(code: number): ApiResponse;
  json(body: unknown): ApiResponse;
  send(body: unknown): ApiResponse;
}

const CANDIDATE_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;

function extractPathname(url: string = '/'): string {
  const q = url.indexOf('?');
  return q !== -1 ? url.slice(0, q) : url || '/';
}

interface InternalRouterShape {
  router?: {
    find?: (method: string, pathname: string) => { fns: unknown[]; middleOnly?: boolean };
  };
}

export function findAllowedMethods(rootRouter: unknown, url: string = '/'): string[] {
  const inner = (rootRouter as InternalRouterShape | undefined)?.router;
  if (!inner || typeof inner.find !== 'function') return [];
  const pathname = extractPathname(url);
  const allowed: string[] = [];
  for (const method of CANDIDATE_METHODS) {
    const hit = inner.find(method, pathname);
    if (hit && hit.fns.length > 0 && !hit.middleOnly) {
      allowed.push(method);
    }
  }
  return allowed;
}

export function createBaseRouter() {
  const router = createRouter<ApiRequest, ApiResponse>();
  const origHandler = router.handler.bind(router);

  router.handler = (options = {}) => {
    const dispatch = origHandler(options);
    return async (req: ApiRequest, res: ApiResponse) => {
      if (req && typeof req === 'object') {
        req._bieDispatchRouter = router;
      }
      return await dispatch(req, res);
    };
  };

  return router;
}

function sendJson(res: ApiResponse, statusCode: number, payload: unknown): void {
  if (res.headersSent) return;
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode).json(payload);
    return;
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export function onError(err: unknown, req: ApiRequest, res: ApiResponse): void {
  if (res.headersSent) return;

  if (err instanceof AppError) {
    if (err.retryAfterSec) {
      res.setHeader('Retry-After', String(err.retryAfterSec));
    }
    sendJson(res, err.statusCode, { status: 'error', code: err.code });
    return;
  }

  if (err instanceof ZodError) {
    sendJson(res, 400, { status: 'error', code: 'VALIDATION_ERROR' });
    return;
  }

  if (err instanceof UniqueViolationError) {
    sendJson(res, 409, { status: 'error', code: 'CONFLICT_DUPLICATE' });
    return;
  }

  const errName = err instanceof Error ? err.name : 'UnknownError';
  logger.error('http.unhandled_error', {
    errName,
    requestId: req.requestId ?? 'none',
  });
  sendJson(res, 500, { status: 'error', code: 'GEN_INTERNAL_ERROR' });
}

export function onNoMatch(req: ApiRequest, res: ApiResponse): void {
  if (res.headersSent) return;
  const allowed = findAllowedMethods(req._bieDispatchRouter, req.url ?? '/');
  const method = (req.method ?? 'GET').toUpperCase();
  if (allowed.length > 0 && !allowed.includes(method)) {
    res.setHeader('Allow', allowed.join(', '));
    sendJson(res, 405, { status: 'error', code: 'METHOD_NOT_ALLOWED' });
    return;
  }
  sendJson(res, 404, { status: 'error', code: 'ROUTE_NOT_FOUND' });
}
