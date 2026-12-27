import { createBaseRouter } from '../lib/httpRouter.js';
import {
  createContentController,
  type ContentControllerDeps,
} from '../controllers/contentController.js';

export function createContentRoutes(deps: ContentControllerDeps) {
  const router = createBaseRouter();
  const controller = createContentController(deps);

  router.get('/bundle', controller.getBundle);

  return router;
}
