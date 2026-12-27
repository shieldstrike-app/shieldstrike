import { useEffect, useRef } from 'react';
import { Fingerprint, Shield } from 'lucide-react';
import type { Messages } from '@/i18n/format';

export interface BiometricLockScreenProps {
  t: Messages;
  busy: boolean;
  onUnlock: () => void;
}

export function BiometricLockScreen({ t, busy, onUnlock }: BiometricLockScreenProps) {
  const promptedRef = useRef(false);

  useEffect(() => {
    if (promptedRef.current) return;
    promptedRef.current = true;
    onUnlock();
  }, [onUnlock]);

  return (
    <div
      className="ss-biometric-gate"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ss-biometric-title"
    >
      <div className="ss-glass ss-biometric-card">
        <Shield size={36} strokeWidth={1.75} style={{ color: '#38bdf8' }} aria-hidden="true" />
        <h1 id="ss-biometric-title" style={{ fontSize: '18px', fontWeight: 700 }}>
          {t.biometricGate.title}
        </h1>
        <p className="ss-caption">{t.biometricGate.subtitle}</p>
        <button
          type="button"
          className="ss-btn-primary ss-press"
          disabled={busy}
          onClick={onUnlock}
        >
          <Fingerprint size={18} aria-hidden="true" />
          <span>{t.biometricGate.unlockButton}</span>
        </button>
      </div>
    </div>
  );
}
