import { useId, useState, type FormEvent } from 'react';
import { Send, ShieldCheck } from 'lucide-react';
import { formatNumber, interpolate, type Messages } from '@/i18n/format';
import type { AppLocale } from '@/i18n/locales';
import type { SendOtpResult, VerifyOtpResult } from '@/lib/api-client';
import type { PartnerConfig } from '@/lib/app-storage';

export interface PartnerOtpChallengeProps {
  locale: AppLocale;
  t: Messages;
  partnerConfig: PartnerConfig | null;
  submitLabel: string;
  onSendOtp: () => Promise<SendOtpResult>;
  onVerifyOtp: (requestId: string, code: string) => Promise<VerifyOtpResult>;
  onVerified: () => Promise<void>;
}

function maskDestination(dest: string): string {
  if (dest.length <= 4) return dest;
  return `${dest.slice(0, 2)}•••${dest.slice(-2)}`;
}

export function PartnerOtpChallenge({
  locale,
  t,
  partnerConfig,
  submitLabel,
  onSendOtp,
  onVerifyOtp,
  onVerified,
}: PartnerOtpChallengeProps) {
  const codeInputId = useId();
  const statusId = useId();

  const [requestId, setRequestId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [message, setMessage] = useState('');
  const [tone, setTone] = useState<'muted' | 'ok' | 'error'>('muted');

  const handleSend = async () => {
    if (!partnerConfig || sending) return;
    setSending(true);
    setMessage('');
    setTone('muted');
    try {
      const res = await onSendOtp();
      if (res.ok && res.requestId) {
        setRequestId(res.requestId);
        setCode('');
        setTone('ok');
        setMessage(t.locks.partnerCodeSent);
      } else {
        setTone('error');
        if (res.errorCode === 'OTP_CHANNEL_UNAVAILABLE') {
          setMessage(t.locks.partnerChannelUnavailable);
        } else {
          setMessage(t.locks.partnerNetworkError);
        }
      }
    } finally {
      setSending(false);
    }
  };

  const handleVerify = async (event: FormEvent) => {
    event.preventDefault();
    if (!requestId || verifying || code.trim().length !== 6) return;
    setVerifying(true);
    setMessage('');
    try {
      const res = await onVerifyOtp(requestId, code.trim());
      if (res.verified) {
        setTone('ok');
        setMessage(t.locks.unlocked);
        await onVerified();
        return;
      }
      setTone('error');
      if (res.errorCode === 'OTP_EXPIRED' || res.errorCode === 'OTP_NOT_FOUND_OR_EXPIRED') {
        setRequestId(null);
        setMessage(t.locks.partnerExpired);
      } else if (res.errorCode === 'OTP_MAX_ATTEMPTS_EXCEEDED') {
        setRequestId(null);
        setMessage(t.locks.partnerMaxAttempts);
      } else if (res.errorCode === 'NETWORK_ERROR') {
        setMessage(t.locks.partnerNetworkError);
      } else {
        setMessage(
          interpolate(t.locks.partnerWrongCode, {
            remaining: formatNumber(locale, Math.max(0, res.attemptsRemaining)),
          }),
        );
      }
    } finally {
      setVerifying(false);
    }
  };

  if (!partnerConfig) {
    return (
      <section className="ss-glass ss-card-pad ss-stack-sm">
        <p className="ss-caption">{t.locks.partnerNotConfigured}</p>
      </section>
    );
  }

  return (
    <section className="ss-glass ss-card-pad ss-stack-md">
      <div className="ss-row-between" style={{ alignItems: 'center' }}>
        <h2 className="ss-h2">{t.locks.partnerGateTitle}</h2>
        <span className="ss-status-badge" data-tone="action">
          <bdi className="ltr-token" dir="ltr">
            {partnerConfig.channel === 'telegram' ? 'Telegram' : 'Email'} · {maskDestination(partnerConfig.destination)}
          </bdi>
        </span>
      </div>

      <button
        type="button"
        className="ss-btn-secondary ss-press"
        style={{ inlineSize: '100%' }}
        disabled={sending}
        onClick={() => void handleSend()}
      >
        <Send size={16} aria-hidden="true" />
        <span>{sending ? t.locks.partnerSending : t.locks.partnerSendCode}</span>
      </button>

      {requestId ? (
        <form className="ss-stack-sm" onSubmit={(e) => void handleVerify(e)} noValidate>
          <div className="ss-field">
            <label htmlFor={codeInputId}>{t.locks.partnerCodeLabel}</label>
            <input
              id={codeInputId}
              type="text"
              dir="ltr"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="done"
              maxLength={6}
              className="ss-input tabular-nums"
              value={code}
              placeholder={t.locks.partnerCodePlaceholder}
              aria-describedby={statusId}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            />
          </div>
          <button
            type="submit"
            className="ss-btn-primary ss-press"
            disabled={verifying || code.length !== 6}
          >
            <ShieldCheck size={17} aria-hidden="true" />
            <span>{verifying ? t.locks.partnerVerifying : submitLabel}</span>
          </button>
        </form>
      ) : null}

      <p
        id={statusId}
        className="ss-field-msg"
        data-tone={tone === 'muted' ? undefined : tone}
        role={tone === 'error' ? 'alert' : 'status'}
      >
        {message}
      </p>
    </section>
  );
}
