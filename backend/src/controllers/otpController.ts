import { z } from 'zod';
import type { ApiRequest, ApiResponse } from '../lib/httpRouter.js';
import type { OtpService } from '../services/otpService.js';

const SendOtpSchema = z
  .object({
    channel: z.enum(['telegram', 'email']),
    destination: z.string().trim().min(3).max(255),
    locale: z.enum(['fa', 'en']).default('fa'),
  })
  .strict();

const VerifyOtpSchema = z
  .object({
    requestId: z.string().uuid(),
    code: z.string().trim().min(1).max(16),
  })
  .strict();

export function createOtpController(otpService: OtpService) {
  return {
    send: async (req: ApiRequest, res: ApiResponse) => {
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      const parsed = SendOtpSchema.parse(req.body);
      const data = await otpService.sendOtp(parsed);
      return res.status(200).json({
        status: 'ok',
        code: 'OTP_SENT',
        data,
      });
    },

    verify: async (req: ApiRequest, res: ApiResponse) => {
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      const parsed = VerifyOtpSchema.parse(req.body);
      const result = otpService.verifyOtp(parsed);
      if (!result.verified) {
        return res.status(401).json({
          status: 'error',
          code: 'OTP_INVALID',
          data: result,
        });
      }
      return res.status(200).json({
        status: 'ok',
        code: 'OTP_VERIFIED',
        data: result,
      });
    },
  };
}
