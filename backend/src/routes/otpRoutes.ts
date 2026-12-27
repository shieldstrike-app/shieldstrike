import { createBaseRouter } from '../lib/httpRouter.js';
import { createOtpController } from '../controllers/otpController.js';
import type { OtpService } from '../services/otpService.js';

export function createOtpRoutes(otpService: OtpService) {
  const router = createBaseRouter();
  const controller = createOtpController(otpService);

  router.post('/send', controller.send);
  router.post('/verify', controller.verify);

  return router;
}
