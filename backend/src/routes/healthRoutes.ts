import { createBaseRouter } from '../lib/httpRouter.js';
import { createHealthController, type HealthControllerDeps } from '../controllers/healthController.js';

export function createHealthRoutes(deps: HealthControllerDeps = {}) {
  const router = createBaseRouter();
  const controller = createHealthController(deps);

  router.get('/health', controller.getHealth);
  router.get('/time', controller.getTime);

  return router;
}
