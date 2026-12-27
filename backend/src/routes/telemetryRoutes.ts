import { createBaseRouter } from '../lib/httpRouter.js';
import {
  createTelemetryController,
  type TelemetryControllerDeps,
} from '../controllers/telemetryController.js';

export function createTelemetryRoutes(deps: TelemetryControllerDeps = {}) {
  const router = createBaseRouter();
  const controller = createTelemetryController(deps);

  router.post('/cohort', controller.recordCohort);
  router.get('/public-stats', controller.getPublicStats);

  return router;
}
