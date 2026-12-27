import type { ApiRequest, ApiResponse } from '../lib/httpRouter.js';
import {
  defaultCheckDbReachable,
  getAuthoritativeTime,
  getHealthSnapshot,
} from '../services/healthService.js';

export interface HealthControllerDeps {
  readonly checkDbReachable?: () => Promise<boolean>;
}

export function createHealthController(deps: HealthControllerDeps = {}) {
  const checkDb = deps.checkDbReachable ?? defaultCheckDbReachable;

  return {
    getHealth: async (_req: ApiRequest, res: ApiResponse) => {
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      const snapshot = await getHealthSnapshot(checkDb);
      const statusCode = snapshot.status === 'ok' ? 200 : 503;
      return res.status(statusCode).json(snapshot);
    },

    getTime: async (_req: ApiRequest, res: ApiResponse) => {
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      return res.status(200).json(getAuthoritativeTime());
    },
  };
}
