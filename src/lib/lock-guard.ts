import type { LockMode, ServiceStatus } from '@/plugins/blocker-core';

export type WeakeningActionKind =
  | 'DISABLE_PROTECTION'
  | 'DISABLE_INCOGNITO'
  | 'DISABLE_BIOMETRIC'
  | 'DISABLE_SOCIAL_GUARD'
  | 'DISABLE_LOCAL_VPN'
  | 'REMOVE_BLOCKLIST_ITEM'
  | 'CLEAR_LOCK';

export type NonWeakeningActionKind =
  | 'ENABLE_PROTECTION'
  | 'ENABLE_INCOGNITO'
  | 'ENABLE_BIOMETRIC'
  | 'ENABLE_SOCIAL_GUARD'
  | 'ENABLE_LOCAL_VPN'
  | 'ADD_BLOCKLIST_ITEM'
  | 'SWITCH_LOCALE'
  | 'EDIT_MANIFESTO'
  | 'RESET_STREAK';

export type SettingsActionKind = WeakeningActionKind | NonWeakeningActionKind;

const WEAKENING_ACTIONS: ReadonlySet<SettingsActionKind> = new Set<SettingsActionKind>([
  'DISABLE_PROTECTION',
  'DISABLE_INCOGNITO',
  'DISABLE_BIOMETRIC',
  'DISABLE_SOCIAL_GUARD',
  'DISABLE_LOCAL_VPN',
  'REMOVE_BLOCKLIST_ITEM',
  'CLEAR_LOCK',
]);

export type LockStatusSlice = Pick<ServiceStatus, 'lockMode' | 'lockUntilEpochMs' | 'lockEngaged'>;

export function isWeakeningAction(action: SettingsActionKind): action is WeakeningActionKind {
  return WEAKENING_ACTIONS.has(action);
}

/**
 * Evaluates whether a lock is currently engaged at `nowEpochMs`, matching BlockerStorage.java.
 */
export function isLockCurrentlyEngaged(
  lockMode: LockMode,
  lockUntilEpochMs: number,
  nowEpochMs: number = Date.now(),
): boolean {
  if (lockMode === 'TIME_LOCK') {
    return lockUntilEpochMs > 0 && nowEpochMs < lockUntilEpochMs;
  }
  if (lockMode === 'COOLDOWN') {
    return lockUntilEpochMs <= 0 || nowEpochMs < lockUntilEpochMs;
  }
  if (lockMode !== 'NONE') {
    return true;
  }
  return lockUntilEpochMs > 0 && nowEpochMs < lockUntilEpochMs;
}

export function getTimeLockRemainingMs(
  lockMode: LockMode,
  lockUntilEpochMs: number,
  nowEpochMs: number = Date.now(),
): number {
  if (lockMode !== 'TIME_LOCK' && lockMode !== 'COOLDOWN' && lockUntilEpochMs <= 0) {
    return 0;
  }
  if (lockUntilEpochMs <= 0) {
    return 0;
  }
  return Math.max(0, lockUntilEpochMs - nowEpochMs);
}

/**
 * Weakening actions require clearing the active lock challenge when a lock is engaged;
 * non-weakening actions (adding blocked items, changing language, editing manifesto,
 * resetting streak, or strengthening protection) are always allowed immediately.
 */
export function requiresLockChallenge(
  status: LockStatusSlice,
  action: SettingsActionKind,
  nowEpochMs: number = Date.now(),
): boolean {
  if (!isWeakeningAction(action)) {
    return false;
  }
  return isLockCurrentlyEngaged(status.lockMode, status.lockUntilEpochMs, nowEpochMs);
}

export type LockGateResolution =
  | { readonly gate: 'NONE' }
  | { readonly gate: 'RANDOM_TEXT' }
  | { readonly gate: 'TIME_LOCK_BLOCKED'; readonly remainingMs: number }
  | { readonly gate: 'PARTNER_OTP' }
  | { readonly gate: 'COOLDOWN_LOCKED'; readonly unlockAtEpochMs: number; readonly remainingMs: number };

export function resolveLockGate(
  status: LockStatusSlice,
  action: SettingsActionKind,
  nowEpochMs: number = Date.now(),
): LockGateResolution {
  if (!requiresLockChallenge(status, action, nowEpochMs)) {
    return { gate: 'NONE' };
  }
  if (status.lockMode === 'TIME_LOCK') {
    return {
      gate: 'TIME_LOCK_BLOCKED',
      remainingMs: getTimeLockRemainingMs(status.lockMode, status.lockUntilEpochMs, nowEpochMs),
    };
  }
  if (status.lockMode === 'RANDOM_TEXT') {
    return { gate: 'RANDOM_TEXT' };
  }
  if (status.lockMode === 'PARTNER_OTP') {
    return { gate: 'PARTNER_OTP' };
  }
  if (status.lockMode === 'COOLDOWN') {
    const unlockAt = status.lockUntilEpochMs > 0 ? status.lockUntilEpochMs : 0;
    return {
      gate: 'COOLDOWN_LOCKED',
      unlockAtEpochMs: unlockAt,
      remainingMs: unlockAt > 0 ? Math.max(0, unlockAt - nowEpochMs) : 0,
    };
  }
  if (status.lockMode === 'NONE' && status.lockUntilEpochMs > nowEpochMs) {
    return {
      gate: 'TIME_LOCK_BLOCKED',
      remainingMs: status.lockUntilEpochMs - nowEpochMs,
    };
  }
  return { gate: 'NONE' };
}
