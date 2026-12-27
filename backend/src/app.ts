import crypto from 'node:crypto';
import ultimateExpress from 'ultimate-express';
import { loadConfig, type BackendConfig } from './config.js';
import { AppError } from './lib/AppError.js';
import {
  createBaseRouter,
  onError,
  onNoMatch,
  type ApiRequest,
  type ApiResponse,
} from './lib/httpRouter.js';
import { MAX_JSON_BODY_BYTES, parseSafeJson, readBoundedRawBody } from './lib/jsonGuard.js';
import { logger } from './lib/logger.js';
import { createBlocklistRoutes } from './routes/blocklistRoutes.js';
import { createContentRoutes } from './routes/contentRoutes.js';
import { createHealthRoutes } from './routes/healthRoutes.js';
import { createOtpRoutes } from './routes/otpRoutes.js';
import { createTelemetryRoutes } from './routes/telemetryRoutes.js';
import type { BlocklistReportStore } from './services/blocklistService.js';
import { OtpService, type OtpDispatcher } from './services/otpService.js';
import type { TelemetryStore } from './services/telemetryService.js';

export interface CreateAppOptions {
  readonly config?: BackendConfig;
  readonly checkDbReachable?: () => Promise<boolean>;
  readonly reportStore?: BlocklistReportStore;
  readonly telemetryStore?: TelemetryStore;
  readonly otpService?: OtpService;
  readonly otpDispatcher?: OtpDispatcher;
}

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function createApp(options: CreateAppOptions = {}) {
  const config = options.config ?? loadConfig();
  const otpService =
    options.otpService ??
    new OtpService({
      config,
      dispatcher: options.otpDispatcher,
    });

  // Single Next Connect root dispatch tree (BIE v3.1.4 invariant)
  const mainRouter = createBaseRouter();

  const allowedOrigins = new Set<string>([
    'https://localhost',
    'capacitor://localhost',
    config.appOrigin,
  ]);
  if (config.nodeEnv !== 'production') {
    allowedOrigins.add('http://localhost:4173');
    allowedOrigins.add('http://127.0.0.1:4173');
    allowedOrigins.add('http://localhost:5173');
    allowedOrigins.add('http://127.0.0.1:5173');
  }

  // Global Zero-PII security headers & correlation ID (never uses client IP)
  mainRouter.use(async (req, res, next) => {
    req.requestId = crypto.randomUUID();
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    return await next();
  });

  // Bounded JSON parser (<= 64 KiB) with prototype-pollution key rejection
  mainRouter.use(async (req, _res, next) => {
    const method = (req.method ?? 'GET').toUpperCase();
    if (!BODY_METHODS.has(method)) {
      return await next();
    }

    const raw = await readBoundedRawBody(req, MAX_JSON_BODY_BYTES);
    req.rawBody = raw;

    if (raw.length === 0) {
      req.body = {};
      return await next();
    }

    const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
    if (contentType && !contentType.includes('application/json')) {
      throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE');
    }

    req.body = parseSafeJson(raw.toString('utf8'));
    return await next();
  });

  // Mounted v1 sub-routers (single .handler() called once at root)
  const v1 = createBaseRouter();
  v1.use(createHealthRoutes({ checkDbReachable: options.checkDbReachable }));
  v1.use(
    '/blocklist',
    createBlocklistRoutes({
      compiledBlocklistGzPath: config.paths.compiledBlocklistGz,
      reportStore: options.reportStore,
    }),
  );
  v1.use('/content', createContentRoutes({ contentDir: config.paths.contentDir }));
  v1.use('/otp', createOtpRoutes(otpService));
  v1.use('/telemetry', createTelemetryRoutes({ store: options.telemetryStore }));

  mainRouter.use('/v1', v1);

  const routeHandler = mainRouter.handler({ onError, onNoMatch });

  const app = ultimateExpress();
  app.disable('x-powered-by');

  let activeRequests = 0;
  let drainWaiters: Array<() => void> = [];

  const notifyDrainIfIdle = () => {
    if (activeRequests === 0 && drainWaiters.length > 0) {
      const waiters = drainWaiters;
      drainWaiters = [];
      for (const resolve of waiters) resolve();
    }
  };

  app.use((req, res) => {
    const rawOrigin = req.headers.origin;
    const origin = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Expose-Headers', 'ETag, X-Blocklist-Sha256, X-Blocklist-Version');
      if ((req.method ?? 'GET').toUpperCase() === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, If-None-Match');
        res.setHeader('Access-Control-Max-Age', '86400');
        res.statusCode = 204;
        res.end();
        return;
      }
    }

    activeRequests += 1;
    let decremented = false;
    const finish = () => {
      if (decremented) return;
      decremented = true;
      activeRequests = Math.max(0, activeRequests - 1);
      notifyDrainIfIdle();
    };
    res.once('finish', finish);
    res.once('close', finish);

    void (async () => {
      try {
        await routeHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
      } catch (err) {
        if (!res.headersSent) {
          res.status(500).json({ status: 'error', code: 'GEN_INTERNAL_ERROR' });
        } else {
          logger.error('http.post_header_failure', {
            errName: err instanceof Error ? err.name : 'UnknownError',
          });
          res.destroy?.();
        }
      } finally {
        finish();
      }
    })();
  });

  const waitForInFlightDrain = async (timeoutMs = 10_000): Promise<void> => {
    if (activeRequests === 0) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      drainWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  };

  return { app, config, otpService, waitForInFlightDrain };
}
