import { useId, useState } from 'react';
import { Clock, Hourglass, KeyRound, ShieldAlert, UserCheck } from 'lucide-react';
import {
  formatDateTime,
  formatNumber,
  formatRemainingDuration,
  interpolate,
  type Messages,
} from '@/i18n/format';
import type { AppLocale } from '@/i18n/locales';
import type { OtpChannel, SendOtpResult, VerifyOtpResult } from '@/lib/api-client';
import type { PartnerConfig } from '@/lib/app-storage';
import { estimatePromiseCount } from '@/lib/lock-challenge';
import { getTimeLockRemainingMs } from '@/lib/lock-guard';
import type { ServiceStatus } from '@/plugins/blocker-core';
import { FrictionLockChallenge } from './FrictionLockChallenge';
import { PartnerOtpChallenge } from './PartnerOtpChallenge';

const LENGTH_OPTIONS = [100, 150, 250, 350, 500] as const;
const TIME_LOCK_DAYS = [1, 3, 7, 14, 30] as const;
const MS_PER_DAY = 86_400_000;
const TELEGRAM_ID_RE = /^-?\d{5,20}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,63}$/;

export interface LocksTabProps {
  locale: AppLocale;
  t: Messages;
  status: ServiceStatus;
  nowMs: number;
  partnerConfig: PartnerConfig | null;
  onEnableRandomLock: (length: number) => Promise<void>;
  onEnableTimeLock: (days: number) => Promise<void>;
  onSavePartnerAndEnableLock: (config: PartnerConfig) => Promise<void>;
  onEnableCooldownLock: () => Promise<void>;
  onRequestCooldownUnlock: () => Promise<void>;
  onCancelCooldownUnlock: () => Promise<void>;
  onSendPartnerOtp: () => Promise<SendOtpResult>;
  onVerifyPartnerOtp: (requestId: string, code: string) => Promise<VerifyOtpResult>;
  onClearLock: () => Promise<void>;
}

export function LocksTab({
  locale,
  t,
  status,
  nowMs,
  partnerConfig,
  onEnableRandomLock,
  onEnableTimeLock,
  onSavePartnerAndEnableLock,
  onEnableCooldownLock,
  onRequestCooldownUnlock,
  onCancelCooldownUnlock,
  onSendPartnerOtp,
  onVerifyPartnerOtp,
  onClearLock,
}: LocksTabProps) {
  const partnerDestId = useId();
  const partnerMsgId = useId();

  const [selectedLength, setSelectedLength] = useState<number>(status.randomTextLength || 150);
  const [selectedDays, setSelectedDays] = useState<number>(3);
  const [partnerChannel, setPartnerChannel] = useState<OtpChannel>(
    partnerConfig?.channel ?? 'telegram',
  );
  const [partnerDest, setPartnerDest] = useState<string>(partnerConfig?.destination ?? '');
  const [partnerError, setPartnerError] = useState('');
  const [busy, setBusy] = useState(false);

  const n = (v: number) => formatNumber(locale, v);
  const effectiveNow = Math.max(nowMs, status.effectiveNowEpochMs || 0);
  const timeRemainingMs = getTimeLockRemainingMs(
    status.lockMode,
    status.lockUntilEpochMs,
    effectiveNow,
  );
  const previewUnlockTarget = effectiveNow + selectedDays * MS_PER_DAY;
  const isCooldown = status.lockMode === 'COOLDOWN';
  const cooldownCounting = isCooldown && status.lockUntilEpochMs > effectiveNow;
  const cooldownReady = isCooldown && status.lockUntilEpochMs > 0 && effectiveNow >= status.lockUntilEpochMs;

  const handleEnableRandom = async () => {
    if (busy || status.lockEngaged) return;
    setBusy(true);
    try {
      await onEnableRandomLock(selectedLength);
    } finally {
      setBusy(false);
    }
  };

  const handleEnableTime = async () => {
    if (busy || status.lockEngaged) return;
    setBusy(true);
    try {
      await onEnableTimeLock(selectedDays);
    } finally {
      setBusy(false);
    }
  };

  const handleEnablePartner = async () => {
    if (busy || status.lockEngaged) return;
    const trimmed = partnerDest.trim();
    if (partnerChannel === 'telegram') {
      if (!TELEGRAM_ID_RE.test(trimmed)) {
        setPartnerError(t.locks.partnerInvalidTelegram);
        return;
      }
    } else if (!EMAIL_RE.test(trimmed)) {
      setPartnerError(t.locks.partnerInvalidEmail);
      return;
    }

    setPartnerError('');
    setBusy(true);
    try {
      await onSavePartnerAndEnableLock({ channel: partnerChannel, destination: trimmed });
    } finally {
      setBusy(false);
    }
  };

  const handleEnableCooldown = async () => {
    if (busy || status.lockEngaged) return;
    setBusy(true);
    try {
      await onEnableCooldownLock();
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="ss-main ss-main-scroll">
      {/* Active Lock Status Banner */}
      <section className="ss-glass ss-card-pad ss-stack-sm">
        <div className="ss-row-between" style={{ alignItems: 'center' }}>
          <h2 className="ss-h2">{t.locks.activeBannerTitle}</h2>
          <span
            className="ss-status-badge"
            data-tone={status.lockEngaged ? 'action' : cooldownReady ? 'ok' : 'muted'}
          >
            {status.lockEngaged ? t.protectionCard.stateOn : t.protectionCard.stateOff}
          </span>
        </div>

        {!status.lockEngaged && !cooldownReady ? (
          <>
            <p style={{ fontSize: '14.5px', fontWeight: 600 }}>{t.locks.statusNone}</p>
            <p className="ss-caption">{t.locks.statusNoneHint}</p>
          </>
        ) : status.lockMode === 'TIME_LOCK' ? (
          <>
            <p style={{ fontSize: '14.5px', fontWeight: 600, color: '#7dd3fc' }}>
              {t.locks.statusTime}
            </p>
            <p className="ss-caption">
              {interpolate(t.locks.statusTimeHint, {
                until: formatDateTime(locale, status.lockUntilEpochMs),
              })}
            </p>
            <p className="tabular-nums" style={{ fontSize: '14px', fontWeight: 600, color: '#2dd4bf' }}>
              {interpolate(t.locks.remainingLabel, {
                remaining: formatRemainingDuration(locale, timeRemainingMs),
              })}
            </p>
          </>
        ) : status.lockMode === 'PARTNER_OTP' ? (
          <>
            <p style={{ fontSize: '14.5px', fontWeight: 600, color: '#7dd3fc' }}>
              {t.locks.statusPartner}
            </p>
            <p className="ss-caption">{t.locks.statusPartnerHint}</p>
          </>
        ) : isCooldown ? (
          cooldownReady ? (
            <>
              <p style={{ fontSize: '14.5px', fontWeight: 600, color: '#2dd4bf' }}>
                {t.locks.statusCooldownReady}
              </p>
              <p className="ss-caption">{t.locks.statusCooldownReadyHint}</p>
              <button
                type="button"
                className="ss-btn-secondary ss-press"
                style={{ inlineSize: '100%' }}
                disabled={busy}
                onClick={() => void onClearLock()}
              >
                {t.locks.submitUnlock}
              </button>
            </>
          ) : cooldownCounting ? (
            <>
              <p style={{ fontSize: '14.5px', fontWeight: 600, color: '#7dd3fc' }}>
                {t.locks.statusCooldownCounting}
              </p>
              <p className="ss-caption">
                {interpolate(t.locks.statusCooldownCountingHint, {
                  until: formatDateTime(locale, status.lockUntilEpochMs),
                })}
              </p>
              <p className="tabular-nums" style={{ fontSize: '14px', fontWeight: 600, color: '#2dd4bf' }}>
                {interpolate(t.locks.remainingLabel, {
                  remaining: formatRemainingDuration(locale, timeRemainingMs),
                })}
              </p>
              <button
                type="button"
                className="ss-btn-secondary ss-press"
                style={{ inlineSize: '100%' }}
                disabled={busy}
                onClick={() => void onCancelCooldownUnlock()}
              >
                {t.locks.cancelCooldownUnlock}
              </button>
            </>
          ) : (
            <>
              <p style={{ fontSize: '14.5px', fontWeight: 600, color: '#7dd3fc' }}>
                {t.locks.statusCooldownArmed}
              </p>
              <p className="ss-caption">{t.locks.statusCooldownArmedHint}</p>
              <button
                type="button"
                className="ss-btn-secondary ss-press"
                style={{ inlineSize: '100%' }}
                disabled={busy}
                onClick={() => void onRequestCooldownUnlock()}
              >
                {t.locks.requestCooldownUnlock}
              </button>
            </>
          )
        ) : (
          <>
            <p style={{ fontSize: '14.5px', fontWeight: 600, color: '#7dd3fc' }}>
              {interpolate(t.locks.statusRandom, { length: n(status.randomTextLength) })}
            </p>
            <p className="ss-caption">{t.locks.statusRandomHint}</p>
          </>
        )}
      </section>

      {/* Active Self-Commitment Promise Unlock Challenge */}
      {status.lockEngaged && status.lockMode === 'RANDOM_TEXT' ? (
        <FrictionLockChallenge
          key={`${locale}-${status.randomTextLength}`}
          locale={locale}
          t={t}
          length={status.randomTextLength}
          submitLabel={t.locks.submitUnlock}
          onVerified={onClearLock}
        />
      ) : null}

      {/* Active Partner OTP Unlock Challenge */}
      {status.lockEngaged && status.lockMode === 'PARTNER_OTP' ? (
        <PartnerOtpChallenge
          locale={locale}
          t={t}
          partnerConfig={partnerConfig}
          submitLabel={t.locks.partnerVerifyCode}
          onSendOtp={onSendPartnerOtp}
          onVerifyOtp={onVerifyPartnerOtp}
          onVerified={onClearLock}
        />
      ) : null}

      {/* Random Friction Lock Setup */}
      <section className="ss-glass ss-card-pad ss-stack-md">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <KeyRound size={18} style={{ color: '#38bdf8' }} aria-hidden="true" />
          <h2 className="ss-h2">{t.locks.randomSectionTitle}</h2>
        </div>
        <p className="ss-caption">{t.locks.randomSectionDesc}</p>

        <div className="ss-stack-sm">
          <span className="ss-caption">
            {interpolate(t.locks.lengthLabel, {
              length: n(selectedLength),
              rows: n(estimatePromiseCount(selectedLength)),
            })}
          </span>
          <div className="ss-chip-row" role="group" aria-label={t.locks.randomSectionTitle}>
            {LENGTH_OPTIONS.map((len) => (
              <button
                key={len}
                type="button"
                className="ss-chip ss-press"
                aria-pressed={selectedLength === len}
                disabled={status.lockEngaged}
                onClick={() => setSelectedLength(len)}
              >
                {n(len)}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          className="ss-btn-primary ss-press"
          disabled={busy || status.lockEngaged}
          onClick={() => void handleEnableRandom()}
        >
          {t.locks.enableRandom}
        </button>

        {status.lockEngaged ? (
          <p className="ss-caption" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <ShieldAlert size={14} aria-hidden="true" />
            <span>{t.locks.alreadyLockedHint}</span>
          </p>
        ) : null}
      </section>

      {/* Strict Time Lock Setup */}
      <section className="ss-glass ss-card-pad ss-stack-md">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Clock size={18} style={{ color: '#818cf8' }} aria-hidden="true" />
          <h2 className="ss-h2">{t.locks.timeSectionTitle}</h2>
        </div>
        <p className="ss-caption">{t.locks.timeSectionDesc}</p>

        <div className="ss-chip-row" role="group" aria-label={t.locks.timeSectionTitle}>
          {TIME_LOCK_DAYS.map((days) => (
            <button
              key={days}
              type="button"
              className="ss-chip ss-press"
              aria-pressed={selectedDays === days}
              disabled={status.lockEngaged}
              onClick={() => setSelectedDays(days)}
            >
              {interpolate(t.locks.daysOption, { days: n(days) })}
            </button>
          ))}
        </div>

        <p className="ss-caption tabular-nums">
          {interpolate(t.locks.unlockTarget, {
            until: formatDateTime(locale, previewUnlockTarget),
          })}
        </p>

        <button
          type="button"
          className="ss-btn-secondary ss-press"
          style={{ inlineSize: '100%' }}
          disabled={busy || status.lockEngaged}
          onClick={() => void handleEnableTime()}
        >
          {t.locks.enableTime}
        </button>
      </section>

      {/* Accountability Partner (OTP) Setup */}
      <section className="ss-glass ss-card-pad ss-stack-md">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <UserCheck size={18} style={{ color: '#2dd4bf' }} aria-hidden="true" />
          <h2 className="ss-h2">{t.locks.partnerSectionTitle}</h2>
        </div>
        <p className="ss-caption">{t.locks.partnerSectionDesc}</p>

        <div className="ss-chip-row" role="group" aria-label={t.locks.partnerSectionTitle}>
          <button
            type="button"
            className="ss-chip ss-press"
            aria-pressed={partnerChannel === 'telegram'}
            disabled={status.lockEngaged}
            onClick={() => {
              setPartnerChannel('telegram');
              setPartnerError('');
            }}
          >
            {t.locks.partnerChannelTelegram}
          </button>
          <button
            type="button"
            className="ss-chip ss-press"
            aria-pressed={partnerChannel === 'email'}
            disabled={status.lockEngaged}
            onClick={() => {
              setPartnerChannel('email');
              setPartnerError('');
            }}
          >
            {t.locks.partnerChannelEmail}
          </button>
        </div>

        {partnerChannel === 'telegram' ? (
          <p className="ss-caption" style={{ color: '#cbd5e1' }}>
            {t.locks.partnerTelegramGuide}
          </p>
        ) : null}

        <div className="ss-field">
          <label htmlFor={partnerDestId}>
            {partnerChannel === 'telegram'
              ? t.locks.partnerDestinationLabelTelegram
              : t.locks.partnerDestinationLabelEmail}
          </label>
          <input
            id={partnerDestId}
            type={partnerChannel === 'email' ? 'email' : 'text'}
            dir="ltr"
            inputMode={partnerChannel === 'telegram' ? 'numeric' : 'email'}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            className="ss-input"
            value={partnerDest}
            disabled={status.lockEngaged}
            placeholder={
              partnerChannel === 'telegram'
                ? t.locks.partnerPlaceholderTelegram
                : t.locks.partnerPlaceholderEmail
            }
            data-tone={partnerError ? 'error' : undefined}
            aria-invalid={partnerError.length > 0}
            aria-describedby={partnerMsgId}
            onChange={(e) => {
              setPartnerDest(e.target.value);
              if (partnerError) setPartnerError('');
            }}
          />
          <p
            id={partnerMsgId}
            className="ss-field-msg"
            data-tone={partnerError ? 'error' : undefined}
            role={partnerError ? 'alert' : undefined}
          >
            {partnerError || t.locks.partnerPrivacyNote}
          </p>
        </div>

        <button
          type="button"
          className="ss-btn-secondary ss-press"
          style={{ inlineSize: '100%' }}
          disabled={busy || status.lockEngaged}
          onClick={() => void handleEnablePartner()}
        >
          {t.locks.enablePartner}
        </button>
      </section>

      {/* 24-Hour Cool-down Lock Setup */}
      <section className="ss-glass ss-card-pad ss-stack-md">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Hourglass size={18} style={{ color: '#38bdf8' }} aria-hidden="true" />
          <h2 className="ss-h2">{t.locks.cooldownSectionTitle}</h2>
        </div>
        <p className="ss-caption">{t.locks.cooldownSectionDesc}</p>
        <button
          type="button"
          className="ss-btn-secondary ss-press"
          style={{ inlineSize: '100%' }}
          disabled={busy || status.lockEngaged}
          onClick={() => void handleEnableCooldown()}
        >
          {t.locks.enableCooldown}
        </button>
      </section>
    </main>
  );
}
