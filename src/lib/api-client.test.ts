import { describe, expect, it, vi } from 'vitest';
import {
  buildCohortTelemetryPayload,
  createApiClient,
  validateEndpointsManifest,
} from './api-client';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('api-client failover, OTP, telemetry & site reporting', () => {
  it('validates strict HTTPS endpoints.json manifests and rejects insecure or incomplete entries', () => {
    expect(
      validateEndpointsManifest({
        primaryApiBaseUrl: 'https://shieldstrike.is-a.dev/',
        mirrorBlocklistUrl: 'https://shieldstrike-app.github.io/blocklists/latest.json.gz',
        mirrorContentBaseUrl: 'https://shieldstrike-app.github.io/content/',
      }),
    ).toEqual({
      primaryApiBaseUrl: 'https://shieldstrike.is-a.dev',
      mirrorBlocklistUrl: 'https://shieldstrike-app.github.io/blocklists/latest.json.gz',
      mirrorContentBaseUrl: 'https://shieldstrike-app.github.io/content',
    });

    // Reject HTTP, localhost, credentials, missing fields
    expect(
      validateEndpointsManifest({
        primaryApiBaseUrl: 'http://shieldstrike.is-a.dev',
        mirrorBlocklistUrl: 'https://shieldstrike-app.github.io/latest.json.gz',
        mirrorContentBaseUrl: 'https://shieldstrike-app.github.io/content',
      }),
    ).toBeNull();
    expect(
      validateEndpointsManifest({
        primaryApiBaseUrl: 'https://localhost:4000',
        mirrorBlocklistUrl: 'https://shieldstrike-app.github.io/latest.json.gz',
        mirrorContentBaseUrl: 'https://shieldstrike-app.github.io/content',
      }),
    ).toBeNull();
    expect(validateEndpointsManifest({ primaryApiBaseUrl: 'https://a.example' })).toBeNull();
  });

  it('triggers HTTPS fallback discovery after 2 consecutive primary failures and retries new primary', async () => {
    const updatedSpy = vi.fn();
    const calls: string[] = [];

    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith('https://primary.down.example/')) {
        throw new Error('ECONNREFUSED');
      }
      if (url === 'https://shieldstrike-app.github.io/endpoints.json') {
        return jsonResponse({
          primaryApiBaseUrl: 'https://recovered.api.example',
          mirrorBlocklistUrl: 'https://shieldstrike-app.github.io/blocklists/latest.json.gz',
          mirrorContentBaseUrl: 'https://shieldstrike-app.github.io/content',
        });
      }
      if (url === 'https://recovered.api.example/v1/time') {
        return jsonResponse({ utcEpochMs: 1_800_000_000_000, iso: '2027-01-15T08:00:00.000Z' });
      }
      return new Response(null, { status: 404 });
    });

    const client = createApiClient({
      apiBaseUrl: 'https://primary.down.example',
      fallbackDiscoveryUrl: 'https://shieldstrike-app.github.io/endpoints.json',
      fetchFn: mockFetch,
      onEndpointsUpdated: updatedSpy,
    });

    // Failure #1 -> no failover yet
    expect(await client.fetchServerTime()).toBeNull();
    expect(updatedSpy).not.toHaveBeenCalled();

    // Failure #2 -> fetches discovery manifest, updates primary, retries and succeeds!
    const recoveredTime = await client.fetchServerTime();
    expect(recoveredTime?.utcEpochMs).toBe(1_800_000_000_000);
    expect(updatedSpy).toHaveBeenCalledTimes(1);
    expect(client.getActiveApiBaseUrl()).toBe('https://recovered.api.example');
    expect(calls).toContain('https://shieldstrike-app.github.io/endpoints.json');
  });

  it('handles partner OTP send/verify, Zero-PII cohort telemetry, and missed site reporting', async () => {
    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/v1/otp/send')) {
        return jsonResponse({
          status: 'ok',
          code: 'OTP_SENT',
          data: { requestId: '11111111-1111-4111-8111-111111111111', expiresInSec: 600, channel: 'telegram' },
        });
      }
      if (url.endsWith('/v1/otp/verify')) {
        const parsed = JSON.parse(String(init?.body)) as { code: string };
        if (parsed.code === '654321') {
          return jsonResponse({ status: 'ok', data: { verified: true, attemptsRemaining: 4 } }, 200);
        }
        return jsonResponse(
          { status: 'error', code: 'OTP_INVALID', data: { verified: false, attemptsRemaining: 3 } },
          401,
        );
      }
      if (url.endsWith('/v1/telemetry/cohort')) {
        return jsonResponse({ status: 'ok', code: 'TELEMETRY_ACCEPTED' }, 202);
      }
      if (url.endsWith('/v1/blocklist/report')) {
        return jsonResponse({ status: 'ok', data: { deduplicated: false } }, 201);
      }
      return new Response(null, { status: 404 });
    });

    const client = createApiClient({
      apiBaseUrl: 'https://shieldstrike.is-a.dev',
      fetchFn: mockFetch,
    });

    const sent = await client.sendPartnerOtp({
      channel: 'telegram',
      destination: '123456789',
      locale: 'fa',
    });
    expect(sent.ok).toBe(true);
    expect(sent.requestId).toBe('11111111-1111-4111-8111-111111111111');

    const badVerify = await client.verifyPartnerOtp({
      requestId: sent.requestId!,
      code: '000000',
    });
    expect(badVerify.verified).toBe(false);
    expect(badVerify.attemptsRemaining).toBe(3);

    const goodVerify = await client.verifyPartnerOtp({
      requestId: sent.requestId!,
      code: '654321',
    });
    expect(goodVerify.verified).toBe(true);

    const payload = buildCohortTelemetryPayload({
      anonId: '22222222-2222-4222-8222-222222222222',
      locale: 'fa',
      streakDays: 10,
      urgesBlockedDelta: 4,
      lockBypassAttemptsDelta: 1,
      activeLockMode: 'COOLDOWN',
      lockEngaged: true,
    });
    expect(Object.keys(payload).sort()).toEqual([
      'active_lock_modes',
      'anon_id',
      'app_version',
      'locale',
      'lock_bypass_attempts_delta',
      'streak_bucket',
      'urges_blocked_delta',
    ]);
    expect(payload.streak_bucket).toBe('8-14d');
    expect((await client.sendCohortTelemetry(payload)).ok).toBe(true);

    const reportRes = await client.reportMissedWebsite({
      domain: 'missed-site.example',
      category: 'adult',
    });
    expect(reportRes.ok).toBe(true);
  });
});
