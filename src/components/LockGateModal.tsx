import { useEffect } from 'react';
import { Clock, Hourglass, X } from 'lucide-react';
import {
  formatDateTime,
  formatRemainingDuration,
  interpolate,
  type Messages,
} from '@/i18n/format';
import type { AppLocale } from '@/i18n/locales';
import { pushBackOverlay } from '@/lib/android-back';
import type { SendOtpResult, VerifyOtpResult } from '@/lib/api-client';
import type { PartnerConfig } from '@/lib/app-storage';
import { getTimeLockRemainingMs } from '@/lib/lock-guard';
import type { ServiceStatus } from '@/plugins/blocker-core';
import { FrictionLockChallenge } from './FrictionLockChallenge';
import { PartnerOtpChallenge } from './PartnerOtpChallenge';

export interface LockGateModalProps {
  locale: AppLocale;
  t: Messages;
  status: ServiceStatus;
  nowMs: number;
  partnerConfig: PartnerConfig | null;
  onSendPartnerOtp: () => Promise<SendOtpResult>;
  onVerifyPartnerOtp: (requestId: string, code: string) => Promise<VerifyOtpResult>;
  onRequestCooldownUnlock: () => Promise<void>;
  onCancelCooldownUnlock: () => Promise<void>;
  onAuthorized: () => Promise<void>;
  onClose: () => void;
}

export function LockGateModal({
  locale,
  t,
  status,
  nowMs,
  partnerConfig,
  onSendPartnerOtp,
  onVerifyPartnerOtp,
  onRequestCooldownUnlock,
  onCancelCooldownUnlock,
  onAuthorized,
  onClose,
}: LockGateModalProps) {
  useEffect(() => {
    const unregisterBack = pushBackOverlay(() => {
      onClose();
      return true;
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unregisterBack();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const effectiveNow = Math.max(nowMs, status.effectiveNowEpochMs || 0);
  const isTimeLock =
    status.lockMode === 'TIME_LOCK' ||
    (status.lockMode === 'NONE' && status.lockUntilEpochMs > effectiveNow);
  const isPartnerOtp = status.lockMode === 'PARTNER_OTP';
  const isCooldown = status.lockMode === 'COOLDOWN';
  const remainingMs = getTimeLockRemainingMs(
    status.lockMode,
    status.lockUntilEpochMs,
    effectiveNow,
  );
  const cooldownCounting = isCooldown && status.lockUntilEpochMs > effectiveNow;

  const headerTitle = isTimeLock
    ? t.locks.timeLockGateTitle
    : isPartnerOtp
      ? t.locks.partnerGateTitle
      : isCooldown
        ? t.locks.cooldownGateTitle
        : t.locks.title;

  return (
    <div
      className="ss-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ss-lock-gate-title"
    >
      <header className="ss-header">
        <h1 id="ss-lock-gate-title" className="ss-header-title">
          {headerTitle}
        </h1>
        <button
          type="button"
          className="ss-icon-btn ss-press"
          onClick={onClose}
          aria-label={t.app.close}
        >
          <X size={20} strokeWidth={2} aria-hidden="true" />
        </button>
      </header>

      <div className="ss-overlay-body">
        {isTimeLock ? (
          <section className="ss-glass ss-card-pad ss-stack-md">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Clock size={20} style={{ color: '#818cf8' }} aria-hidden="true" />
              <h2 className="ss-h2">{t.locks.statusTime}</h2>
            </div>
            <p className="ss-caption" style={{ color: '#cbd5e1' }}>
              {t.locks.timeLockGateDesc}
            </p>
            <p className="ss-caption">
              {interpolate(t.locks.statusTimeHint, {
                until: formatDateTime(locale, status.lockUntilEpochMs),
              })}
            </p>
            <p className="tabular-nums" style={{ fontSize: '16px', fontWeight: 700, color: '#2dd4bf' }}>
              {interpolate(t.locks.remainingLabel, {
                remaining: formatRemainingDuration(locale, remainingMs),
              })}
            </p>
            <button type="button" className="ss-btn-secondary ss-press" onClick={onClose}>
              {t.app.back}
            </button>
          </section>
        ) : isPartnerOtp ? (
          <PartnerOtpChallenge
            locale={locale}
            t={t}
            partnerConfig={partnerConfig}
            submitLabel={t.locks.submitConfirm}
            onSendOtp={onSendPartnerOtp}
            onVerifyOtp={onVerifyPartnerOtp}
            onVerified={async () => {
              await onAuthorized();
              onClose();
            }}
          />
        ) : isCooldown ? (
          <section className="ss-glass ss-card-pad ss-stack-md">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Hourglass size={20} style={{ color: '#38bdf8' }} aria-hidden="true" />
              <h2 className="ss-h2">
                {cooldownCounting ? t.locks.statusCooldownCounting : t.locks.statusCooldownArmed}
              </h2>
            </div>
            <p className="ss-caption" style={{ color: '#cbd5e1' }}>
              {t.locks.cooldownGateDesc}
            </p>
            {cooldownCounting ? (
              <>
                <p className="ss-caption">
                  {interpolate(t.locks.statusCooldownCountingHint, {
                    until: formatDateTime(locale, status.lockUntilEpochMs),
                  })}
                </p>
                <p className="tabular-nums" style={{ fontSize: '16px', fontWeight: 700, color: '#2dd4bf' }}>
                  {interpolate(t.locks.remainingLabel, {
                    remaining: formatRemainingDuration(locale, remainingMs),
                  })}
                </p>
                <button
                  type="button"
                  className="ss-btn-secondary ss-press"
                  onClick={() => void onCancelCooldownUnlock()}
                >
                  {t.locks.cancelCooldownUnlock}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="ss-btn-primary ss-press"
                onClick={() => void onRequestCooldownUnlock()}
              >
                {t.locks.requestCooldownUnlock}
              </button>
            )}
            <button type="button" className="ss-btn-secondary ss-press" onClick={onClose}>
              {t.app.back}
            </button>
          </section>
        ) : (
          <FrictionLockChallenge
            key={`${locale}-${status.randomTextLength}`}
            locale={locale}
            t={t}
            length={status.randomTextLength}
            submitLabel={t.locks.submitConfirm}
            onVerified={async () => {
              await onAuthorized();
              onClose();
            }}
          />
        )}
      </div>
    </div>
  );
}
