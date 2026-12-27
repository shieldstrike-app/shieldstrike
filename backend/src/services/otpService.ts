import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import type { BackendConfig } from '../config.js';
import { AppError } from '../lib/AppError.js';
import { logger } from '../lib/logger.js';

export type OtpChannel = 'telegram' | 'email';
export type OtpLocale = 'fa' | 'en';

export interface OtpDispatchRequest {
  readonly channel: OtpChannel;
  readonly destination: string;
  readonly locale: OtpLocale;
  readonly otp: string;
}

export type OtpDispatcher = (req: OtpDispatchRequest) => Promise<void>;

export interface OtpSendResult {
  readonly requestId: string;
  readonly expiresInSec: number;
  readonly channel: OtpChannel;
}

export interface OtpVerifyResult {
  readonly verified: boolean;
  readonly attemptsRemaining: number;
}

interface StoredOtpRecord {
  readonly otpHash: Buffer;
  readonly expiresAtMs: number;
  attempts: number;
}

export const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MAX_ACTIVE_RECORDS = 10_000;

const TELEGRAM_CHAT_ID_RE = /^-?\d{5,20}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,63}$/;
const OTP_CODE_RE = /^\d{6}$/;

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function buildPartnerOtpMessage(otp: string, locale: OtpLocale): { subject: string; text: string } {
  if (locale === 'fa') {
    return {
      subject: 'کد تایید درخواست بازگشایی تنظیمات',
      text: `درخواست بازگشایی قفل محافظ تنظیمات ثبت شده است.\nکد تایید یک‌بارمصرف (معتبر تا ۱۰ دقیقه): ${otp}\nاگر این درخواست با هماهنگی شما نیست، آن را نادیده بگیرید.`,
    };
  }
  return {
    subject: 'Settings unlock verification code',
    text: `A settings protection unlock request was submitted.\nOne-time verification code (valid for 10 minutes): ${otp}\nIf this was not coordinated with you, ignore this message.`,
  };
}

export function createDefaultOtpDispatcher(config: BackendConfig): OtpDispatcher {
  return async ({ channel, destination, locale, otp }) => {
    const message = buildPartnerOtpMessage(otp, locale);

    if (channel === 'telegram') {
      if (!config.telegramBotToken) {
        throw new AppError(503, 'OTP_CHANNEL_UNAVAILABLE');
      }
      const endpoint = `https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: destination,
          text: message.text,
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        logger.warn('otp.telegram_dispatch_failed', { statusCode: response.status });
        throw new AppError(502, 'OTP_DISPATCH_FAILED');
      }
      return;
    }

    // Optional SMTP email channel
    if (!config.smtp.host || !config.smtp.from) {
      throw new AppError(503, 'OTP_CHANNEL_UNAVAILABLE');
    }

    const transport = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth:
        config.smtp.user && config.smtp.pass
          ? { user: config.smtp.user, pass: config.smtp.pass }
          : undefined,
      connectionTimeout: 8_000,
      greetingTimeout: 8_000,
      socketTimeout: 10_000,
    });

    try {
      await transport.sendMail({
        from: config.smtp.from,
        to: destination,
        subject: message.subject,
        text: message.text,
      });
    } catch {
      logger.warn('otp.smtp_dispatch_failed', { channel: 'email' });
      throw new AppError(502, 'OTP_DISPATCH_FAILED');
    } finally {
      transport.close();
    }
  };
}

export interface OtpServiceOptions {
  readonly config: BackendConfig;
  readonly dispatcher?: OtpDispatcher;
  readonly now?: () => number;
  readonly ttlMs?: number;
  readonly maxAttempts?: number;
  readonly maxRecords?: number;
}

export class OtpService {
  private readonly records = new Map<string, StoredOtpRecord>();
  private readonly dispatcher: OtpDispatcher;
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly maxAttempts: number;
  private readonly maxRecords: number;

  constructor(options: OtpServiceOptions) {
    this.dispatcher = options.dispatcher ?? createDefaultOtpDispatcher(options.config);
    this.now = options.now ?? (() => Date.now());
    this.ttlMs = options.ttlMs ?? OTP_TTL_MS;
    this.maxAttempts = options.maxAttempts ?? OTP_MAX_ATTEMPTS;
    this.maxRecords = options.maxRecords ?? OTP_MAX_ACTIVE_RECORDS;
  }

  private pruneExpired(currentMs: number): void {
    for (const [key, entry] of this.records) {
      if (entry.expiresAtMs <= currentMs) {
        this.records.delete(key);
      }
    }
  }

  public getActiveCountForTests(): number {
    this.pruneExpired(this.now());
    return this.records.size;
  }

  /**
   * Generates a 6-digit OTP, dispatches it to the partner, and discards `destination`
   * immediately—only `sha256(otp)` + `expiresAtMs` + `attempts` remain in RAM.
   */
  public async sendOtp(params: {
    channel: OtpChannel;
    destination: string;
    locale: OtpLocale;
  }): Promise<OtpSendResult> {
    const dest = params.destination.trim();
    if (params.channel === 'telegram') {
      if (!TELEGRAM_CHAT_ID_RE.test(dest)) {
        throw new AppError(400, 'INVALID_TELEGRAM_CHAT_ID');
      }
    } else if (!EMAIL_RE.test(dest)) {
      throw new AppError(400, 'INVALID_EMAIL_DESTINATION');
    }

    const currentMs = this.now();
    this.pruneExpired(currentMs);
    if (this.records.size >= this.maxRecords) {
      throw new AppError(429, 'OTP_CAPACITY_EXCEEDED', 'OTP_CAPACITY_EXCEEDED', {
        retryAfterSec: 60,
      });
    }

    const otp = String(crypto.randomInt(100_000, 1_000_000));
    const requestId = crypto.randomUUID();
    const otpHash = sha256Buffer(otp);

    // Dispatch before storing so failed/unconfigured channels never consume capacity.
    await this.dispatcher({
      channel: params.channel,
      destination: dest,
      locale: params.locale,
      otp,
    });

    // Zero-PII: `destination` is never stored in memory, DB, or logs.
    this.records.set(requestId, {
      otpHash,
      expiresAtMs: currentMs + this.ttlMs,
      attempts: 0,
    });

    logger.info('otp.dispatched', { channel: params.channel, locale: params.locale });

    return {
      requestId,
      expiresInSec: Math.floor(this.ttlMs / 1000),
      channel: params.channel,
    };
  }

  public verifyOtp(params: { requestId: string; code: string }): OtpVerifyResult {
    const currentMs = this.now();
    this.pruneExpired(currentMs);

    const record = this.records.get(params.requestId);
    if (!record) {
      throw new AppError(404, 'OTP_NOT_FOUND_OR_EXPIRED');
    }

    if (record.expiresAtMs <= currentMs) {
      this.records.delete(params.requestId);
      throw new AppError(410, 'OTP_EXPIRED');
    }

    if (!OTP_CODE_RE.test(params.code)) {
      record.attempts += 1;
      const remaining = Math.max(0, this.maxAttempts - record.attempts);
      if (remaining === 0) {
        this.records.delete(params.requestId);
        throw new AppError(429, 'OTP_MAX_ATTEMPTS_EXCEEDED');
      }
      return { verified: false, attemptsRemaining: remaining };
    }

    const providedHash = sha256Buffer(params.code);
    const matched =
      providedHash.length === record.otpHash.length &&
      crypto.timingSafeEqual(providedHash, record.otpHash);

    if (matched) {
      this.records.delete(params.requestId);
      return { verified: true, attemptsRemaining: this.maxAttempts - record.attempts };
    }

    record.attempts += 1;
    const remaining = Math.max(0, this.maxAttempts - record.attempts);
    if (remaining === 0) {
      this.records.delete(params.requestId);
      throw new AppError(429, 'OTP_MAX_ATTEMPTS_EXCEEDED');
    }

    return { verified: false, attemptsRemaining: remaining };
  }
}
