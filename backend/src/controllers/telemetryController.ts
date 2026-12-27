import type { ApiRequest, ApiResponse } from '../lib/httpRouter.js';
import {
  CohortTelemetrySchema,
  objectionTelemetryStore,
  recordCohortHeartbeat,
  type TelemetryStore,
} from '../services/telemetryService.js';

export interface TelemetryControllerDeps {
  readonly store?: TelemetryStore;
}

export function createTelemetryController(deps: TelemetryControllerDeps = {}) {
  const store = deps.store ?? objectionTelemetryStore;

  return {
    recordCohort: async (req: ApiRequest, res: ApiResponse) => {
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      const parsed = CohortTelemetrySchema.parse(req.body);
      const data = await recordCohortHeartbeat(parsed, store);
      return res.status(202).json({
        status: 'ok',
        code: 'TELEMETRY_ACCEPTED',
        data,
      });
    },

    getPublicStats: async (_req: ApiRequest, res: ApiResponse) => {
      res.setHeader('Cache-Control', 'public, max-age=300');
      const data = await store.getPublicStats();
      return res.status(200).json({
        status: 'ok',
        code: 'TELEMETRY_STATS_FETCHED',
        data,
      });
    },
  };
}
