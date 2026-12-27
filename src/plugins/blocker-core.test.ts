import { describe, expect, it } from 'vitest';
import { createWebBlockerCoreMock } from './blocker-core';

describe('BlockerCore web mock contract', () => {
  it('exposes 28 chronological dailyBlockedCounts with zero sample numbers by default', async () => {
    const core = createWebBlockerCoreMock();
    const status = await core.getServiceStatus();

    expect(status.protectionActive).toBe(false);
    expect(status.lockMode).toBe('NONE');
    expect(status.lockEngaged).toBe(false);
    expect(status.blockedAttemptsCount).toBe(0);
    expect(status.lockBypassAttemptsCount).toBe(0);
    expect(status.baseDomainCount).toBe(0);
    expect(status.customDomainCount).toBe(0);
    expect(status.stealthAlias).toBe('DEFAULT');
    expect(status.dailyBlockedCounts).toHaveLength(28);
    expect(status.dailyBlockedCounts.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date))).toBe(true);
    expect(status.dailyBlockedCounts.every((d) => d.count === 0)).toBe(true);
  });

  it('persists protection, incognito, lock, stealth alias, and blocklist updates', async () => {
    const core = createWebBlockerCoreMock();

    await core.setProtectionActive({ active: true });
    await core.setBlockIncognito({ enabled: false });
    await core.setLockConfig({ lockMode: 'RANDOM_TEXT', randomTextLength: 200 });
    await core.setStealthAlias({ alias: 'NOTES' });

    const counts = await core.updateBlocklist({
      domains: ['Example.com', 'example.com', 'sub.test.org'],
      keywords: ['term', 'a', 'TERM'],
      version: 'v1',
    });

    expect(counts).toEqual({ domainCount: 2, keywordCount: 1 });

    const activeStatus = await core.getServiceStatus();
    expect(activeStatus.protectionActive).toBe(true);
    expect(activeStatus.blockIncognito).toBe(false);
    expect(activeStatus.lockMode).toBe('RANDOM_TEXT');
    expect(activeStatus.randomTextLength).toBe(200);
    expect(activeStatus.lockEngaged).toBe(true);
    expect(activeStatus.customDomainCount).toBe(2);
    expect(activeStatus.stealthAlias).toBe('NOTES');

    await core.clearLock();
    const clearedStatus = await core.getServiceStatus();
    expect(clearedStatus.lockMode).toBe('NONE');
    expect(clearedStatus.lockEngaged).toBe(false);
  });

  it('returns null from consumePendingAction when no overlay action is queued', async () => {
    const core = createWebBlockerCoreMock();
    await expect(core.consumePendingAction()).resolves.toEqual({ action: null });
  });

  it('supports Phase 2B cooldown, biometrics, authoritative time, and sync contract', async () => {
    const core = createWebBlockerCoreMock();

    await core.setBiometricLockEnabled({ enabled: true });
    await core.setLockConfig({ lockMode: 'COOLDOWN', lockUntilEpochMs: 0 });
    let status = await core.getServiceStatus();
    expect(status.biometricLockEnabled).toBe(true);
    expect(status.lockMode).toBe('COOLDOWN');
    expect(status.lockEngaged).toBe(true);

    const future = Date.now() + 86_400_000;
    await core.requestCooldownUnlock({ unlockAtEpochMs: future });
    status = await core.getServiceStatus();
    expect(status.lockUntilEpochMs).toBe(future);
    expect(status.lockEngaged).toBe(true);

    await core.cancelCooldownUnlock();
    status = await core.getServiceStatus();
    expect(status.lockUntilEpochMs).toBe(0);
    expect(status.lockEngaged).toBe(true);

    const authTime = await core.recordAuthoritativeTime({ utcEpochMs: 1_800_000_000_000 });
    expect(authTime.effectiveNowEpochMs).toBeGreaterThanOrEqual(1_800_000_000_000);

    const endpointRes = await core.configureEndpoints({
      apiBaseUrl: 'https://mirror.example.org/',
    });
    expect(endpointRes.activeApiBaseUrl).toBe('https://mirror.example.org');

    const syncRes = await core.syncNow();
    expect(syncRes.ok).toBe(true);
    expect(syncRes.activeApiBaseUrl).toBe('https://mirror.example.org');
  });

  it('supports Phase 3 Social Media Guard and opt-in Local DNS VPN (strictly OFF by default)', async () => {
    const core = createWebBlockerCoreMock();

    const initial = await core.getSocialAndVpnConfig();
    expect(initial.localVpnEnabled).toBe(false);
    expect(initial.localVpnRunning).toBe(false);
    expect(initial.vpnSafeSearchEnabled).toBe(true);
    expect(initial.igBlockReels).toBe(false);
    expect(initial.igBlockExplore).toBe(false);
    expect(initial.igKeywordGuard).toBe(true);
    expect(initial.igDoomscrollEnabled).toBe(false);
    expect(initial.igDoomscrollMinutes).toBe(10);
    expect(initial.tgKeywordGuard).toBe(true);

    // Enabling VPN before permission is granted reports permissionRequired
    const prePerm = await core.setLocalVpnEnabled({ enabled: true });
    expect(prePerm.ok).toBe(false);
    expect(prePerm.permissionRequired).toBe(true);
    expect(prePerm.config.localVpnEnabled).toBe(false);

    // After granting permission, VPN activates and updates SafeSearch cleanly
    const perm = await core.requestVpnPermission();
    expect(perm.granted).toBe(true);

    const started = await core.setLocalVpnEnabled({ enabled: true, safeSearchEnabled: true });
    expect(started.ok).toBe(true);
    expect(started.permissionRequired).toBe(false);
    expect(started.config.localVpnEnabled).toBe(true);
    expect(started.config.localVpnRunning).toBe(true);

    // Social guard updates clamp doomscroll interval to [5..15]
    const social = await core.setSocialGuardConfig({
      igBlockReels: true,
      igBlockExplore: true,
      igDoomscrollEnabled: true,
      igDoomscrollMinutes: 42,
      tgKeywordGuard: false,
    });
    expect(social.igBlockReels).toBe(true);
    expect(social.igBlockExplore).toBe(true);
    expect(social.igDoomscrollEnabled).toBe(true);
    expect(social.igDoomscrollMinutes).toBe(15);
    expect(social.tgKeywordGuard).toBe(false);
  });
});
