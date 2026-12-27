import { describe, expect, it } from 'vitest';
import {
  getTimeLockRemainingMs,
  isLockCurrentlyEngaged,
  requiresLockChallenge,
  resolveLockGate,
  type LockStatusSlice,
} from './lock-guard';

describe('lock-guard decision logic', () => {
  const now = 1_750_000_000_000;
  const future = now + 86_400_000;
  const past = now - 60_000;

  it('never blocks non-weakening actions even when a lock is engaged', () => {
    const locked: LockStatusSlice = {
      lockMode: 'RANDOM_TEXT',
      lockUntilEpochMs: 0,
      lockEngaged: true,
    };
    expect(requiresLockChallenge(locked, 'ADD_BLOCKLIST_ITEM', now)).toBe(false);
    expect(requiresLockChallenge(locked, 'SWITCH_LOCALE', now)).toBe(false);
    expect(requiresLockChallenge(locked, 'EDIT_MANIFESTO', now)).toBe(false);
    expect(requiresLockChallenge(locked, 'RESET_STREAK', now)).toBe(false);
    expect(requiresLockChallenge(locked, 'ENABLE_PROTECTION', now)).toBe(false);
    expect(requiresLockChallenge(locked, 'ENABLE_INCOGNITO', now)).toBe(false);
    expect(requiresLockChallenge(locked, 'ENABLE_SOCIAL_GUARD', now)).toBe(false);
    expect(requiresLockChallenge(locked, 'ENABLE_LOCAL_VPN', now)).toBe(false);
  });

  it('gates every weakening action including Phase 3 social/VPN toggles when RANDOM_TEXT lock is engaged', () => {
    const locked: LockStatusSlice = {
      lockMode: 'RANDOM_TEXT',
      lockUntilEpochMs: 0,
      lockEngaged: true,
    };
    for (const action of [
      'DISABLE_PROTECTION',
      'DISABLE_INCOGNITO',
      'DISABLE_BIOMETRIC',
      'DISABLE_SOCIAL_GUARD',
      'DISABLE_LOCAL_VPN',
      'REMOVE_BLOCKLIST_ITEM',
      'CLEAR_LOCK',
    ] as const) {
      expect(requiresLockChallenge(locked, action, now)).toBe(true);
      expect(resolveLockGate(locked, action, now)).toEqual({ gate: 'RANDOM_TEXT' });
    }
  });

  it('resolves PARTNER_OTP and COOLDOWN lock states accurately', () => {
    const partnerLocked: LockStatusSlice = {
      lockMode: 'PARTNER_OTP',
      lockUntilEpochMs: 0,
      lockEngaged: true,
    };
    expect(resolveLockGate(partnerLocked, 'DISABLE_PROTECTION', now)).toEqual({
      gate: 'PARTNER_OTP',
    });

    const cooldownArmed: LockStatusSlice = {
      lockMode: 'COOLDOWN',
      lockUntilEpochMs: 0,
      lockEngaged: true,
    };
    expect(isLockCurrentlyEngaged('COOLDOWN', 0, now)).toBe(true);
    expect(resolveLockGate(cooldownArmed, 'DISABLE_BIOMETRIC', now)).toEqual({
      gate: 'COOLDOWN_LOCKED',
      unlockAtEpochMs: 0,
      remainingMs: 0,
    });

    const cooldownCounting: LockStatusSlice = {
      lockMode: 'COOLDOWN',
      lockUntilEpochMs: future,
      lockEngaged: true,
    };
    expect(resolveLockGate(cooldownCounting, 'CLEAR_LOCK', now)).toEqual({
      gate: 'COOLDOWN_LOCKED',
      unlockAtEpochMs: future,
      remainingMs: 86_400_000,
    });

    // Once 24h cooldown completes, gate opens cleanly
    expect(isLockCurrentlyEngaged('COOLDOWN', future, future)).toBe(false);
    expect(resolveLockGate(cooldownCounting, 'DISABLE_PROTECTION', future)).toEqual({
      gate: 'NONE',
    });
  });

  it('enforces active TIME_LOCK until expiry and releases automatically once expired', () => {
    const activeTimeLock: LockStatusSlice = {
      lockMode: 'TIME_LOCK',
      lockUntilEpochMs: future,
      lockEngaged: true,
    };
    expect(isLockCurrentlyEngaged('TIME_LOCK', future, now)).toBe(true);
    expect(getTimeLockRemainingMs('TIME_LOCK', future, now)).toBe(86_400_000);
    expect(resolveLockGate(activeTimeLock, 'DISABLE_PROTECTION', now)).toEqual({
      gate: 'TIME_LOCK_BLOCKED',
      remainingMs: 86_400_000,
    });

    // At or after lockUntilEpochMs, time lock expires cleanly
    expect(isLockCurrentlyEngaged('TIME_LOCK', future, future)).toBe(false);
    expect(requiresLockChallenge(activeTimeLock, 'DISABLE_PROTECTION', future)).toBe(false);
    expect(resolveLockGate(activeTimeLock, 'CLEAR_LOCK', future)).toEqual({ gate: 'NONE' });

    const expiredTimeLock: LockStatusSlice = {
      lockMode: 'TIME_LOCK',
      lockUntilEpochMs: past,
      lockEngaged: false,
    };
    expect(requiresLockChallenge(expiredTimeLock, 'REMOVE_BLOCKLIST_ITEM', now)).toBe(false);
  });

  it('allows weakening actions immediately when no lock is set', () => {
    const unlocked: LockStatusSlice = {
      lockMode: 'NONE',
      lockUntilEpochMs: 0,
      lockEngaged: false,
    };
    expect(requiresLockChallenge(unlocked, 'DISABLE_PROTECTION', now)).toBe(false);
    expect(resolveLockGate(unlocked, 'DISABLE_INCOGNITO', now)).toEqual({ gate: 'NONE' });
  });
});
