import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkHttp } from '../../.agents/skills/backend-infrastructure-engineering/scripts/http-contract.mjs';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { ReportCategory } from '../src/db/models/BlocklistReport.js';
import {
  resetBlocklistCacheForTests,
  type BlocklistReportStore,
} from '../src/services/blocklistService.js';
import { clearContentCacheForTests } from '../src/services/contentService.js';
import {
  OtpService,
  type OtpDispatchRequest,
} from '../src/services/otpService.js';
import type {
  PublicCohortStats,
  TelemetryStore,
} from '../src/services/telemetryService.js';

describe('ShieldStrike Zero-PII HTTP contract & integration suite (Ultimate Express + Next Connect)', () => {
  let tmpDir: string;
  let compiledPath: string;
  let dbHealthy = true;
  let fakeClockMs = Date.parse('2026-12-26T12:00:00.000Z');
  const dispatchedOtps: OtpDispatchRequest[] = [];
  const reportedDomains = new Map<string, { category: ReportCategory; count: number }>();
  const telemetryBuckets = new Map<
    string,
    {
      streak_bucket: '0d' | '1-3d' | '4-7d' | '8-14d' | '15-30d' | '31-60d' | '61-90d' | '90d+';
      locale: 'fa' | 'en';
      active_heartbeats: number;
      urges_blocked_total: bigint;
      lock_bypass_attempts_total: bigint;
    }
  >();

  let otpService: OtpService;
  let server: ReturnType<ReturnType<typeof createApp>['app']['listen']>;

  const inMemoryReportStore: BlocklistReportStore = {
    async recordReport(domain, category) {
      const existing = reportedDomains.get(domain);
      if (existing) {
        existing.count += 1;
        return { domain, category: existing.category, status: 'pending', deduplicated: true };
      }
      reportedDomains.set(domain, { category, count: 1 });
      return { domain, category, status: 'pending', deduplicated: false };
    },
  };

  const inMemoryTelemetryStore: TelemetryStore = {
    async recordHeartbeat(input) {
      const key = `${input.streakBucket}:${input.locale}`;
      const existing = telemetryBuckets.get(key);
      if (existing) {
        existing.active_heartbeats += 1;
        existing.urges_blocked_total += BigInt(input.urgesBlockedDelta);
        existing.lock_bypass_attempts_total += BigInt(input.lockBypassAttemptsDelta);
        return;
      }
      telemetryBuckets.set(key, {
        streak_bucket: input.streakBucket,
        locale: input.locale,
        active_heartbeats: 1,
        urges_blocked_total: BigInt(input.urgesBlockedDelta),
        lock_bypass_attempts_total: BigInt(input.lockBypassAttemptsDelta),
      });
    },
    async getPublicStats(): Promise<PublicCohortStats> {
      let activeHeartbeats = 0;
      let urgesTotal = 0n;
      let bypassTotal = 0n;
      const byBucket = Array.from(telemetryBuckets.values()).map((entry) => {
        activeHeartbeats += entry.active_heartbeats;
        urgesTotal += entry.urges_blocked_total;
        bypassTotal += entry.lock_bypass_attempts_total;
        return {
          streak_bucket: entry.streak_bucket,
          locale: entry.locale,
          active_heartbeats: entry.active_heartbeats,
          urges_blocked_total: entry.urges_blocked_total.toString(),
          lock_bypass_attempts_total: entry.lock_bypass_attempts_total.toString(),
        };
      });
      return {
        generatedAtUtc: new Date(fakeClockMs).toISOString(),
        totals: {
          active_heartbeats: activeHeartbeats,
          urges_blocked_total: urgesTotal.toString(),
          lock_bypass_attempts_total: bypassTotal.toString(),
        },
        byBucket,
      };
    },
  };

  beforeAll(async () => {
    resetBlocklistCacheForTests();
    clearContentCacheForTests();
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shieldstrike-api-'));
    compiledPath = path.join(tmpDir, 'blocklist_latest.json.gz');

    const baseConfig = loadConfig({ ...process.env, NODE_ENV: 'test', SMTP_HOST: '', SMTP_FROM: '' });
    const testConfig = {
      ...baseConfig,
      paths: {
        ...baseConfig.paths,
        compiledBlocklistGz: compiledPath,
      },
    };

    otpService = new OtpService({
      config: testConfig,
      now: () => fakeClockMs,
      dispatcher: async (req) => {
        if (req.channel === 'email') {
          // Simulate unconfigured SMTP returning clean 503
          const { AppError } = await import('../src/lib/AppError.js');
          throw new AppError(503, 'OTP_CHANNEL_UNAVAILABLE');
        }
        dispatchedOtps.push(req);
      },
    });

    const { app } = createApp({
      config: testConfig,
      checkDbReachable: async () => dbHealthy,
      reportStore: inMemoryReportStore,
      telemetryStore: inMemoryTelemetryStore,
      otpService,
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces health, authoritative UTC time, security headers, 404 vs 405 + Allow via BIE http-contract.mjs', async () => {
    const count = await checkHttp(
      server,
      [
        {
          path: '/v1/health',
          status: 200,
          check: (res) => {
            assert.equal(res.headers['x-robots-tag'], 'noindex, nofollow');
            assert.equal(res.headers['x-content-type-options'], 'nosniff');
            assert.equal(res.headers['cache-control'], 'private, no-store, max-age=0');
            const body = JSON.parse(res.body.toString('utf8')) as { status: string; db: string };
            assert.equal(body.status, 'ok');
            assert.equal(body.db, 'ok');
          },
        },
        {
          path: '/v1/time',
          status: 200,
          check: (res) => {
            assert.equal(res.headers['cache-control'], 'private, no-store, max-age=0');
            const body = JSON.parse(res.body.toString('utf8')) as { utcEpochMs: number; iso: string };
            assert.equal(typeof body.utcEpochMs, 'number');
            assert.ok(body.utcEpochMs > 1_700_000_000_000);
            assert.ok(!Number.isNaN(Date.parse(body.iso)));
          },
        },
        {
          path: '/v1/unknown-endpoint',
          status: 404,
          check: (res) => {
            const body = JSON.parse(res.body.toString('utf8')) as { code: string };
            assert.equal(body.code, 'ROUTE_NOT_FOUND');
          },
        },
        {
          path: '/v1/time',
          method: 'DELETE',
          status: 405,
          check: (res) => {
            assert.ok(String(res.headers.allow).includes('GET'));
            const body = JSON.parse(res.body.toString('utf8')) as { code: string };
            assert.equal(body.code, 'METHOD_NOT_ALLOWED');
          },
        },
        {
          path: '/v1/otp/send',
          method: 'GET',
          status: 405,
          check: (res) => {
            assert.ok(String(res.headers.allow).includes('POST'));
          },
        },
      ],
      { allowUnspecifiedHost: true },
    );

    expect(count).toBe(5);

    // Degraded DB health check returns 503 without leaking credentials or internals
    dbHealthy = false;
    try {
      await checkHttp(
        server,
        [
          {
            path: '/v1/health',
            status: 503,
            check: (res) => {
              const raw = res.body.toString('utf8');
              const body = JSON.parse(raw) as { status: string; db: string };
              assert.equal(body.status, 'degraded');
              assert.equal(body.db, 'unreachable');
              assert.ok(!raw.includes('MYSQL'));
              assert.ok(!raw.includes('127.0.0.1'));
            },
          },
        ],
        { allowUnspecifiedHost: true },
      );
    } finally {
      dbHealthy = true;
    }
  });

  it('rejects prototype-pollution keys, malformed JSON, unsupported media types, and > 64 KiB bodies', async () => {
    const oversized = JSON.stringify({ domain: 'a'.repeat(70_000) });

    await checkHttp(
      server,
      [
        {
          path: '/v1/blocklist/report',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"__proto__":{"polluted":true},"domain":"example.com"}',
          status: 400,
          check: (res) => {
            const body = JSON.parse(res.body.toString('utf8')) as { code: string };
            assert.equal(body.code, 'INVALID_PAYLOAD_KEYS');
            assert.equal(({} as Record<string, unknown>).polluted, undefined);
          },
        },
        {
          path: '/v1/blocklist/report',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"constructor":{"prototype":{"x":1}},"domain":"example.com"}',
          status: 400,
          check: (res) => {
            const body = JSON.parse(res.body.toString('utf8')) as { code: string };
            assert.equal(body.code, 'INVALID_PAYLOAD_KEYS');
          },
        },
        {
          path: '/v1/blocklist/report',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{broken json',
          status: 400,
          check: (res) => {
            const body = JSON.parse(res.body.toString('utf8')) as { code: string };
            assert.equal(body.code, 'INVALID_JSON');
          },
        },
        {
          path: '/v1/blocklist/report',
          method: 'POST',
          headers: { 'content-type': 'text/plain' },
          body: 'domain=example.com',
          status: 415,
          check: (res) => {
            const body = JSON.parse(res.body.toString('utf8')) as { code: string };
            assert.equal(body.code, 'UNSUPPORTED_MEDIA_TYPE');
          },
        },
        {
          path: '/v1/blocklist/report',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: oversized,
          status: 413,
          check: (res) => {
            const body = JSON.parse(res.body.toString('utf8')) as { code: string };
            assert.equal(body.code, 'PAYLOAD_TOO_LARGE');
          },
        },
      ],
      { allowUnspecifiedHost: true },
    );
  });

  it('serves blocklist latest with 503 before compile, then 200 gzip + SHA-256 + ETag 304, and normalizes reports', async () => {
    // 1. Before compilation -> clean 503
    await checkHttp(
      server,
      [
        {
          path: '/v1/blocklist/latest',
          status: 503,
          check: (res) => {
            const body = JSON.parse(res.body.toString('utf8')) as { code: string };
            assert.equal(body.code, 'BLOCKLIST_NOT_COMPILED');
          },
        },
      ],
      { allowUnspecifiedHost: true },
    );

    // 2. Write a compiled gzipped bundle and verify 200 + headers + ETag 304
    const samplePayload = JSON.stringify({
      version: '1.20261226.1200',
      domainCount: 2,
      domains: ['alpha-blocked.example', 'beta-blocked.example'],
      keywords: ['samplekw'],
    });
    const gz = zlib.gzipSync(Buffer.from(samplePayload, 'utf8'));
    const expectedSha = crypto.createHash('sha256').update(gz).digest('hex');
    await fs.writeFile(compiledPath, gz);
    resetBlocklistCacheForTests();

    let capturedEtag = '';
    await checkHttp(
      server,
      [
        {
          path: '/v1/blocklist/latest',
          status: 200,
          check: (res) => {
            assert.equal(res.headers['x-blocklist-sha256'], expectedSha);
            assert.equal(res.headers['x-blocklist-version'], '1.20261226.1200');
            capturedEtag = String(res.headers.etag);
            assert.equal(capturedEtag, `"${expectedSha}"`);
            const decoded = JSON.parse(zlib.gunzipSync(res.body).toString('utf8')) as {
              domainCount: number;
            };
            assert.equal(decoded.domainCount, 2);
          },
        },
      ],
      { allowUnspecifiedHost: true },
    );

    await checkHttp(
      server,
      [
        {
          path: '/v1/blocklist/latest',
          headers: { 'if-none-match': capturedEtag },
          status: 304,
          check: (res) => {
            assert.equal(res.body.length, 0);
            assert.equal(res.headers['x-blocklist-sha256'], expectedSha);
          },
        },
        {
          path: '/v1/blocklist/report',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ domain: 'https://WWW.Reported-Site.ORG/watch', category: 'adult' }),
          status: 201,
          check: (res) => {
            const body = JSON.parse(res.body.toString('utf8')) as {
              data: { domain: string; deduplicated: boolean };
            };
            assert.equal(body.data.domain, 'reported-site.org');
            assert.equal(body.data.deduplicated, false);
          },
        },
        {
          path: '/v1/blocklist/report',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ domain: 'reported-site.org', category: 'adult' }),
          status: 200,
          check: (res) => {
            const body = JSON.parse(res.body.toString('utf8')) as {
              data: { deduplicated: boolean };
            };
            assert.equal(body.data.deduplicated, true);
          },
        },
      ],
      { allowUnspecifiedHost: true },
    );
  });

  it('serves bilingual content bundles with ETag 304 and rejects invalid locales', async () => {
    let faEtag = '';
    await checkHttp(
      server,
      [
        {
          path: '/v1/content/bundle?lang=fa',
          status: 200,
          check: (res) => {
            faEtag = String(res.headers.etag);
            assert.ok(faEtag.startsWith('"'));
            const body = JSON.parse(res.body.toString('utf8')) as {
              locale: string;
              lessons: unknown[];
            };
            assert.equal(body.locale, 'fa');
            assert.ok(body.lessons.length >= 30);
          },
        },
        {
          path: '/v1/content/bundle?lang=en',
          status: 200,
          check: (res) => {
            const body = JSON.parse(res.body.toString('utf8')) as {
              locale: string;
              lessons: unknown[];
            };
            assert.equal(body.locale, 'en');
            assert.ok(body.lessons.length >= 30);
          },
        },
        {
          path: '/v1/content/bundle?lang=de',
          status: 400,
          check: (res) => {
            const body = JSON.parse(res.body.toString('utf8')) as { code: string };
            assert.equal(body.code, 'INVALID_LOCALE');
          },
        },
      ],
      { allowUnspecifiedHost: true },
    );

    await checkHttp(
      server,
      [
        {
          path: '/v1/content/bundle?lang=fa',
          headers: { 'if-none-match': faEtag },
          status: 304,
        },
      ],
      { allowUnspecifiedHost: true },
    );
  });

  it('enforces Zero-PII strict cohort telemetry schema and aggregates public stats', async () => {
    const validPayload = {
      anon_id: '550e8400-e29b-41d4-a716-446655440000',
      locale: 'fa',
      streak_bucket: '8-14d',
      urges_blocked_delta: 4,
      lock_bypass_attempts_delta: 1,
      active_lock_modes: ['RANDOM_TEXT', 'TIME_LOCK'],
      app_version: '1.0.0',
    };

    await checkHttp(
      server,
      [
        {
          path: '/v1/telemetry/cohort',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...validPayload, email: 'leak@example.com' }),
          status: 400,
          check: (res) => {
            const body = JSON.parse(res.body.toString('utf8')) as { code: string };
            assert.equal(body.code, 'VALIDATION_ERROR');
          },
        },
        {
          path: '/v1/telemetry/cohort',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(validPayload),
          status: 202,
          check: (res) => {
            assert.equal(res.headers['cache-control'], 'private, no-store, max-age=0');
            const body = JSON.parse(res.body.toString('utf8')) as { code: string };
            assert.equal(body.code, 'TELEMETRY_ACCEPTED');
          },
        },
        {
          path: '/v1/telemetry/public-stats',
          status: 200,
          check: (res) => {
            const body = JSON.parse(res.body.toString('utf8')) as {
              data: PublicCohortStats;
            };
            assert.equal(body.data.totals.active_heartbeats, 1);
            assert.equal(body.data.totals.urges_blocked_total, '4');
            assert.equal(body.data.totals.lock_bypass_attempts_total, '1');
            // Verify anon_id never appears anywhere in aggregated stats
            assert.ok(!res.body.toString('utf8').includes(validPayload.anon_id));
          },
        },
      ],
      { allowUnspecifiedHost: true },
    );
  });

  it('enforces OTP Telegram dispatch, SMTP 503 when unset, non-persistence of contact, 5-attempt lockout, and 10m TTL expiry', async () => {
    let requestId = '';
    const partnerChatId = '987654321';

    // 1. Unconfigured SMTP channel returns 503 cleanly
    await checkHttp(
      server,
      [
        {
          path: '/v1/otp/send',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ channel: 'email', destination: 'partner@example.com', locale: 'en' }),
          status: 503,
          check: (res) => {
            const body = JSON.parse(res.body.toString('utf8')) as { code: string };
            assert.equal(body.code, 'OTP_CHANNEL_UNAVAILABLE');
          },
        },
        {
          path: '/v1/otp/send',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ channel: 'telegram', destination: partnerChatId, locale: 'fa' }),
          status: 200,
          check: (res) => {
            const raw = res.body.toString('utf8');
            // Destination must NEVER be echoed back
            assert.ok(!raw.includes(partnerChatId));
            const body = JSON.parse(raw) as { data: { requestId: string; expiresInSec: number } };
            requestId = body.data.requestId;
            assert.equal(body.data.expiresInSec, 600);
          },
        },
      ],
      { allowUnspecifiedHost: true },
    );

    const dispatched = dispatchedOtps.at(-1);
    expect(dispatched).toBeDefined();
    expect(dispatched!.otp).toMatch(/^\d{6}$/);

    // Verify valid OTP succeeds once and cannot be replayed
    await checkHttp(
      server,
      [
        {
          path: '/v1/otp/verify',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ requestId, code: dispatched!.otp }),
          status: 200,
          check: (res) => {
            const body = JSON.parse(res.body.toString('utf8')) as {
              code: string;
              data: { verified: boolean };
            };
            assert.equal(body.code, 'OTP_VERIFIED');
            assert.equal(body.data.verified, true);
          },
        },
        {
          path: '/v1/otp/verify',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ requestId, code: dispatched!.otp }),
          status: 404,
        },
      ],
      { allowUnspecifiedHost: true },
    );

    // 2. Max 5 failed verification attempts lock out and purge the record
    let attemptReqId = '';
    await checkHttp(
      server,
      [
        {
          path: '/v1/otp/send',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ channel: 'telegram', destination: partnerChatId, locale: 'en' }),
          status: 200,
          check: (res) => {
            attemptReqId = (JSON.parse(res.body.toString('utf8')) as { data: { requestId: string } }).data
              .requestId;
          },
        },
      ],
      { allowUnspecifiedHost: true },
    );

    for (let i = 0; i < 4; i += 1) {
      await checkHttp(
        server,
        [
          {
            path: '/v1/otp/verify',
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ requestId: attemptReqId, code: '000000' }),
            status: 401,
          },
        ],
        { allowUnspecifiedHost: true },
      );
    }

    await checkHttp(
      server,
      [
        {
          path: '/v1/otp/verify',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ requestId: attemptReqId, code: '000000' }),
          status: 429,
          check: (res) => {
            const body = JSON.parse(res.body.toString('utf8')) as { code: string };
            assert.equal(body.code, 'OTP_MAX_ATTEMPTS_EXCEEDED');
          },
        },
      ],
      { allowUnspecifiedHost: true },
    );

    // 3. TTL expiry after 10 minutes
    let expiryReqId = '';
    await checkHttp(
      server,
      [
        {
          path: '/v1/otp/send',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ channel: 'telegram', destination: partnerChatId, locale: 'fa' }),
          status: 200,
          check: (res) => {
            expiryReqId = (JSON.parse(res.body.toString('utf8')) as { data: { requestId: string } }).data
              .requestId;
          },
        },
      ],
      { allowUnspecifiedHost: true },
    );
    const expiryOtp = dispatchedOtps.at(-1)!.otp;
    fakeClockMs += 10 * 60 * 1000 + 1;

    await checkHttp(
      server,
      [
        {
          path: '/v1/otp/verify',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ requestId: expiryReqId, code: expiryOtp }),
          status: 404,
        },
      ],
      { allowUnspecifiedHost: true },
    );

    expect(otpService.getActiveCountForTests()).toBe(0);
  });
});
