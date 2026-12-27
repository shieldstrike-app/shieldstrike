import { createBaseRouter } from '../lib/httpRouter.js';
import {
  createBlocklistController,
  type BlocklistControllerDeps,
} from '../controllers/blocklistController.js';

export function createBlocklistRoutes(deps: BlocklistControllerDeps) {
  const router = createBaseRouter();
  const controller = createBlocklistController(deps);

  router.get('/latest', controller.getLatest);
  router.post('/report', controller.reportDomain);

  return router;
}
