import { useEffect } from 'react';
import { Accessibility, Check, ShieldCheck, Smartphone, X } from 'lucide-react';
import type { Messages } from '@/i18n/format';
import { pushBackOverlay } from '@/lib/android-back';
import type { ServiceStatus } from '@/plugins/blocker-core';

export interface PermissionWizardModalProps {
  t: Messages;
  status: ServiceStatus;
  onOpenAccessibility: () => void;
  onRequestDeviceAdmin: () => void;
  onActivateAndFinish: () => void;
  onClose: () => void;
}

export function PermissionWizardModal({
  t,
  status,
  onOpenAccessibility,
  onRequestDeviceAdmin,
  onActivateAndFinish,
  onClose,
}: PermissionWizardModalProps) {
  const allReady = status.accessibilityEnabled && status.deviceAdminEnabled;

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

  return (
    <div
      className="ss-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ss-wizard-title"
    >
      <header className="ss-header">
        <h1 id="ss-wizard-title" className="ss-header-title">
          {t.wizard.title}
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
        <p className="ss-caption">{t.wizard.subtitle}</p>

        <section
          className="ss-glass ss-card-pad"
          style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}
        >
          <ShieldCheck
            size={20}
            strokeWidth={1.85}
            style={{ color: '#2dd4bf', flexShrink: 0, marginTop: '2px' }}
            aria-hidden="true"
          />
          <p className="ss-caption" style={{ color: '#cbd5e1' }}>
            {t.wizard.privacyNote}
          </p>
        </section>

        {/* Step 1: Accessibility Service */}
        <section className="ss-glass ss-card-pad ss-stack-sm">
          <div className="ss-row-between" style={{ alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Accessibility size={18} style={{ color: '#38bdf8' }} aria-hidden="true" />
              <h2 className="ss-h2">{t.wizard.stepAccessibilityTitle}</h2>
            </div>
            {status.accessibilityEnabled ? (
              <span className="ss-status-badge" data-tone="ok">
                <Check size={14} strokeWidth={2.5} aria-hidden="true" />
                {t.wizard.stepReady}
              </span>
            ) : null}
          </div>
          <p className="ss-caption">{t.wizard.stepAccessibilityDesc}</p>
          <button
            type="button"
            className="ss-btn-secondary ss-press"
            onClick={onOpenAccessibility}
          >
            {t.wizard.stepAccessibilityAction}
          </button>
        </section>

        {/* Step 2: Device Admin */}
        <section className="ss-glass ss-card-pad ss-stack-sm">
          <div className="ss-row-between" style={{ alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Smartphone size={18} style={{ color: '#38bdf8' }} aria-hidden="true" />
              <h2 className="ss-h2">{t.wizard.stepDeviceAdminTitle}</h2>
            </div>
            {status.deviceAdminEnabled ? (
              <span className="ss-status-badge" data-tone="ok">
                <Check size={14} strokeWidth={2.5} aria-hidden="true" />
                {t.wizard.stepReady}
              </span>
            ) : null}
          </div>
          <p className="ss-caption">{t.wizard.stepDeviceAdminDesc}</p>
          <button
            type="button"
            className="ss-btn-secondary ss-press"
            onClick={onRequestDeviceAdmin}
          >
            {t.wizard.stepDeviceAdminAction}
          </button>
        </section>

        <div className="ss-stack-sm" style={{ marginBlockStart: 'auto' }}>
          {allReady ? (
            <>
              <p className="ss-caption" style={{ color: '#2dd4bf', textAlign: 'center' }}>
                {t.wizard.allReady}
              </p>
              <button
                type="button"
                className="ss-btn-primary ss-press"
                onClick={onActivateAndFinish}
              >
                {t.wizard.activateAndFinish}
              </button>
            </>
          ) : (
            <button type="button" className="ss-btn-secondary ss-press" onClick={onClose}>
              {t.app.later}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
