import { useEffect, useId, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  Bell,
  BookOpen,
  Check,
  ChevronRight,
  EyeOff,
  Flag,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Sparkles,
  X,
} from 'lucide-react';
import {
  formatDateTime,
  formatGroupedNumber,
  formatNumber,
  interpolate,
  type Messages,
} from '@/i18n/format';
import type { AppLocale } from '@/i18n/locales';
import { pushBackOverlay } from '@/lib/android-back';
import type { ReportCategory, ReportWebsiteResult } from '@/lib/api-client';
import type { WeakeningActionKind } from '@/lib/lock-guard';
import { computeCohortTopic } from '@/lib/offline-lessons';
import { normalizeCustomDomainInput, normalizeCustomKeywordInput } from '@/lib/starter-blocklist';
import type {
  ServiceStatus,
  SocialAndVpnConfig,
  SocialGuardConfigInput,
  StealthAlias,
} from '@/plugins/blocker-core';

const DOOMSCROLL_INTERVAL_OPTIONS = [5, 10, 15] as const;

const REPORT_CATEGORIES: readonly ReportCategory[] = [
  'adult',
  'gambling',
  'social_trigger',
  'other',
];

export interface SettingsTabProps {
  locale: AppLocale;
  t: Messages;
  status: ServiceStatus;
  socialAndVpn: SocialAndVpnConfig;
  streakDays: number;
  bestDays: number;
  manifesto: string;
  customDomains: readonly string[];
  customKeywords: readonly string[];
  biometricAvailable: boolean;
  dailyReminderEnabled: boolean;
  dailyReminderTime: string;
  cohortAnnouncementsEnabled: boolean;
  telemetryOptIn: boolean;
  telemetryPreviewJson: string;
  syncBusy: boolean;
  syncFeedback: { text: string; tone: 'ok' | 'error' } | null;
  notificationPermissionDenied: boolean;
  onSetLocale: (locale: AppLocale) => void;
  onOpenWizard: () => void;
  onSetProtectionActive: (active: boolean) => Promise<void>;
  onSetBlockIncognito: (enabled: boolean) => Promise<void>;
  onSetSocialGuardConfig: (patch: SocialGuardConfigInput) => Promise<void>;
  onSetLocalVpnEnabled: (
    enabled: boolean,
    safeSearchEnabled?: boolean,
  ) => Promise<{ ok: boolean; permissionDenied: boolean }>;
  onSetBiometricEnabled: (enabled: boolean) => Promise<boolean>;
  onSetStealthAlias: (alias: StealthAlias) => Promise<void>;
  onSyncNow: () => Promise<void>;
  onReportWebsite: (domain: string, category: ReportCategory) => Promise<ReportWebsiteResult>;
  onSetDailyReminder: (enabled: boolean, timeHHMM: string) => Promise<void>;
  onSetCohortAnnouncements: (enabled: boolean) => void;
  onOpenTodayLesson: () => void;
  onSetTelemetryOptIn: (enabled: boolean) => void;
  onRotateAnonId: () => void;
  onSendTelemetryNow: () => Promise<boolean>;
  onClearLock: () => Promise<void>;
  onAddDomain: (domain: string) => Promise<void>;
  onRemoveDomain: (domain: string) => Promise<void>;
  onAddKeyword: (keyword: string) => Promise<void>;
  onRemoveKeyword: (keyword: string) => Promise<void>;
  onSaveManifesto: (next: string) => void;
  onResetStreak: () => void;
  onGuardedAction: (action: WeakeningActionKind, execute: () => Promise<void>) => void;
}

export function SettingsTab({
  locale,
  t,
  status,
  socialAndVpn,
  streakDays,
  bestDays,
  manifesto,
  customDomains,
  customKeywords,
  biometricAvailable,
  dailyReminderEnabled,
  dailyReminderTime,
  cohortAnnouncementsEnabled,
  telemetryOptIn,
  telemetryPreviewJson,
  syncBusy,
  syncFeedback,
  notificationPermissionDenied,
  onSetLocale,
  onOpenWizard,
  onSetProtectionActive,
  onSetBlockIncognito,
  onSetSocialGuardConfig,
  onSetLocalVpnEnabled,
  onSetBiometricEnabled,
  onSetStealthAlias,
  onSyncNow,
  onReportWebsite,
  onSetDailyReminder,
  onSetCohortAnnouncements,
  onOpenTodayLesson,
  onSetTelemetryOptIn,
  onRotateAnonId,
  onSendTelemetryNow,
  onClearLock,
  onAddDomain,
  onRemoveDomain,
  onAddKeyword,
  onRemoveKeyword,
  onSaveManifesto,
  onResetStreak,
  onGuardedAction,
}: SettingsTabProps) {
  const domainInputId = useId();
  const domainMsgId = useId();
  const keywordInputId = useId();
  const keywordMsgId = useId();
  const manifestoId = useId();
  const reminderTimeId = useId();
  const reportDomainId = useId();
  const reportMsgId = useId();

  const [domainInput, setDomainInput] = useState('');
  const [domainError, setDomainError] = useState('');
  const [keywordInput, setKeywordInput] = useState('');
  const [keywordError, setKeywordError] = useState('');

  const [draftManifesto, setDraftManifesto] = useState<string | null>(null);
  const [manifestoSaved, setManifestoSaved] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const [biometricNotice, setBiometricNotice] = useState('');
  const [vpnNotice, setVpnNotice] = useState('');
  const [stealthNotice, setStealthNotice] = useState('');
  const [telemetryStatus, setTelemetryStatus] = useState<{
    text: string;
    tone: 'ok' | 'error';
  } | null>(null);
  const [telemetryBusy, setTelemetryBusy] = useState(false);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportDomain, setReportDomain] = useState('');
  const [reportCategory, setReportCategory] = useState<ReportCategory>('adult');
  const [reportBusy, setReportBusy] = useState(false);
  const [reportMsg, setReportMsg] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);

  const currentManifestoValue = draftManifesto ?? manifesto;
  const cohortTopic = computeCohortTopic(streakDays, locale);

  useEffect(() => {
    if (!confirmResetOpen && !reportOpen) return;
    const unregisterBack = pushBackOverlay(() => {
      if (reportOpen) {
        setReportOpen(false);
      } else {
        setConfirmResetOpen(false);
      }
      return true;
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setConfirmResetOpen(false);
        setReportOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unregisterBack();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [confirmResetOpen, reportOpen]);

  const handleToggleProtection = () => {
    if (status.protectionActive) {
      onGuardedAction('DISABLE_PROTECTION', () => onSetProtectionActive(false));
    } else {
      void onSetProtectionActive(true);
    }
  };

  const handleToggleIncognito = () => {
    if (status.blockIncognito) {
      onGuardedAction('DISABLE_INCOGNITO', () => onSetBlockIncognito(false));
    } else {
      void onSetBlockIncognito(true);
    }
  };

  const handleToggleSocialField = (
    field:
      | 'igBlockReels'
      | 'igBlockExplore'
      | 'igKeywordGuard'
      | 'igDoomscrollEnabled'
      | 'tgKeywordGuard',
    currentlyEnabled: boolean,
  ) => {
    if (currentlyEnabled) {
      onGuardedAction('DISABLE_SOCIAL_GUARD', () => onSetSocialGuardConfig({ [field]: false }));
    } else {
      void onSetSocialGuardConfig({ [field]: true });
    }
  };

  const handleSelectDoomscrollMinutes = (minutes: number) => {
    if (minutes === socialAndVpn.igDoomscrollMinutes) return;
    // Increasing the scroll interval weakens protection -> lock-guarded when engaged.
    if (minutes > socialAndVpn.igDoomscrollMinutes) {
      onGuardedAction('DISABLE_SOCIAL_GUARD', () =>
        onSetSocialGuardConfig({ igDoomscrollMinutes: minutes }),
      );
    } else {
      void onSetSocialGuardConfig({ igDoomscrollMinutes: minutes });
    }
  };

  const handleToggleLocalVpn = () => {
    setVpnNotice('');
    if (socialAndVpn.localVpnEnabled) {
      onGuardedAction('DISABLE_LOCAL_VPN', async () => {
        await onSetLocalVpnEnabled(false);
      });
      return;
    }
    void onSetLocalVpnEnabled(true, socialAndVpn.vpnSafeSearchEnabled).then((res) => {
      if (res.permissionDenied) {
        setVpnNotice(t.settings.localVpnPermissionDenied);
      }
    });
  };

  const handleToggleSafeSearch = () => {
    if (socialAndVpn.vpnSafeSearchEnabled) {
      if (socialAndVpn.localVpnEnabled) {
        onGuardedAction('DISABLE_LOCAL_VPN', async () => {
          await onSetLocalVpnEnabled(true, false);
        });
      } else {
        void onSetLocalVpnEnabled(false, false);
      }
      return;
    }
    void onSetLocalVpnEnabled(socialAndVpn.localVpnEnabled, true);
  };

  const handleToggleBiometric = () => {
    setBiometricNotice('');
    if (status.biometricLockEnabled) {
      onGuardedAction('DISABLE_BIOMETRIC', async () => {
        await onSetBiometricEnabled(false);
      });
      return;
    }
    if (!biometricAvailable) {
      setBiometricNotice(t.settings.biometricUnavailable);
      return;
    }
    void onSetBiometricEnabled(true);
  };

  const handleStealthSelect = async (alias: StealthAlias) => {
    if (alias === status.stealthAlias) return;
    await onSetStealthAlias(alias);
    setStealthNotice(t.settings.stealthUpdated);
  };

  const handleAddDomainSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const normalized = normalizeCustomDomainInput(domainInput);
    if (!normalized) {
      setDomainError(t.settings.invalidDomain);
      return;
    }
    setDomainError('');
    setDomainInput('');
    await onAddDomain(normalized);
  };

  const handleAddKeywordSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const normalized = normalizeCustomKeywordInput(keywordInput);
    if (!normalized) {
      setKeywordError(t.settings.invalidKeyword);
      return;
    }
    setKeywordError('');
    setKeywordInput('');
    await onAddKeyword(normalized);
  };

  const handleSaveManifestoClick = () => {
    onSaveManifesto(currentManifestoValue.trim());
    setDraftManifesto(null);
    setManifestoSaved(true);
    window.setTimeout(() => setManifestoSaved(false), 1800);
  };

  const handleReportSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const normalized = normalizeCustomDomainInput(reportDomain);
    if (!normalized) {
      setReportMsg({ text: t.settings.invalidDomain, tone: 'error' });
      return;
    }
    setReportBusy(true);
    setReportMsg(null);
    try {
      const res = await onReportWebsite(normalized, reportCategory);
      if (res.ok) {
        setReportDomain('');
        setReportMsg({ text: t.settings.reportSuccess, tone: 'ok' });
      } else {
        setReportMsg({ text: t.settings.reportError, tone: 'error' });
      }
    } finally {
      setReportBusy(false);
    }
  };

  const handleSendTelemetryClick = async () => {
    if (telemetryBusy || !telemetryOptIn) return;
    setTelemetryBusy(true);
    setTelemetryStatus(null);
    try {
      const ok = await onSendTelemetryNow();
      setTelemetryStatus(
        ok
          ? { text: t.settings.telemetrySentOk, tone: 'ok' }
          : { text: t.settings.telemetrySendError, tone: 'error' },
      );
    } finally {
      setTelemetryBusy(false);
    }
  };

  const lastSyncFormatted =
    status.lastSyncEpochMs > 0
      ? formatDateTime(locale, status.lastSyncEpochMs)
      : t.settings.syncNever;

  return (
    <main className="ss-main ss-main-scroll">
      {/* Protection Controls */}
      <section className="ss-glass" style={{ overflow: 'hidden' }}>
        <div className="ss-section-header">
          <h2 className="ss-h2">{t.settings.protectionSection}</h2>
          {status.lockEngaged ? (
            <span className="ss-status-badge" data-tone="action">
              <Lock size={13} aria-hidden="true" />
              {t.settings.lockGuardedBadge}
            </span>
          ) : null}
        </div>

        <div className="ss-switch-row">
          <div className="ss-status-text">
            <span>{t.settings.protectionToggle}</span>
            <span className="ss-caption">{t.settings.protectionToggleHint}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={status.protectionActive}
            aria-label={t.settings.protectionToggle}
            className="ss-switch"
            onClick={handleToggleProtection}
          >
            <span />
          </button>
        </div>

        <div className="ss-switch-row">
          <div className="ss-status-text">
            <span>{t.settings.incognitoToggle}</span>
            <span className="ss-caption">{t.settings.incognitoToggleHint}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={status.blockIncognito}
            aria-label={t.settings.incognitoToggle}
            className="ss-switch"
            onClick={handleToggleIncognito}
          >
            <span />
          </button>
        </div>

        <div className="ss-switch-row">
          <div className="ss-status-text">
            <span>{t.settings.biometricToggle}</span>
            <span className="ss-caption">{t.settings.biometricToggleHint}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={status.biometricLockEnabled}
            aria-label={t.settings.biometricToggle}
            className="ss-switch"
            onClick={handleToggleBiometric}
          >
            <span />
          </button>
        </div>

        {biometricNotice ? (
          <p className="ss-caption" style={{ padding: '0 16px 12px', color: '#fcd34d' }}>
            {biometricNotice}
          </p>
        ) : null}

        <button
          type="button"
          className="ss-status-row ss-status-btn"
          onClick={onOpenWizard}
        >
          <Shield size={18} strokeWidth={1.75} aria-hidden="true" />
          <span className="ss-status-text">
            <span>{t.settings.permissionsButton}</span>
            <span className="ss-caption">{t.settings.permissionsHint}</span>
          </span>
          <ChevronRight size={16} className="ss-flip" aria-hidden="true" />
        </button>

        {status.lockEngaged ? (
          <div style={{ padding: '12px 16px 16px', borderBlockStart: '1px solid var(--ss-line)' }}>
            <button
              type="button"
              className="ss-btn-secondary ss-press"
              style={{ inlineSize: '100%' }}
              data-destructive="true"
              onClick={() => onGuardedAction('CLEAR_LOCK', onClearLock)}
            >
              <Lock size={15} aria-hidden="true" />
              <span>{t.settings.clearLockButton}</span>
            </button>
          </div>
        ) : null}
      </section>

      {/* Social Media & Opt-In Local DNS Network Protection (Phase 3) */}
      <section className="ss-glass" style={{ overflow: 'hidden' }}>
        <div className="ss-section-header">
          <h2 className="ss-h2">{t.settings.socialAndNetworkSection}</h2>
          {status.lockEngaged ? (
            <span className="ss-status-badge" data-tone="action">
              <Lock size={13} aria-hidden="true" />
              {t.settings.lockGuardedBadge}
            </span>
          ) : null}
        </div>

        {/* Instagram Controls */}
        <div className="ss-subgroup-bar" style={{ borderBlockStart: 0 }}>
          <span>{t.settings.socialInstagramGroup}</span>
        </div>

        <div className="ss-switch-row" style={{ borderBlockStart: 0 }}>
          <div className="ss-status-text">
            <span>{t.settings.igBlockReelsToggle}</span>
            <span className="ss-caption">{t.settings.igBlockReelsHint}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={socialAndVpn.igBlockReels}
            aria-label={t.settings.igBlockReelsToggle}
            className="ss-switch"
            onClick={() => handleToggleSocialField('igBlockReels', socialAndVpn.igBlockReels)}
          >
            <span />
          </button>
        </div>

        <div className="ss-switch-row">
          <div className="ss-status-text">
            <span>{t.settings.igBlockExploreToggle}</span>
            <span className="ss-caption">{t.settings.igBlockExploreHint}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={socialAndVpn.igBlockExplore}
            aria-label={t.settings.igBlockExploreToggle}
            className="ss-switch"
            onClick={() => handleToggleSocialField('igBlockExplore', socialAndVpn.igBlockExplore)}
          >
            <span />
          </button>
        </div>

        <div className="ss-switch-row">
          <div className="ss-status-text">
            <span>{t.settings.igKeywordGuardToggle}</span>
            <span className="ss-caption">{t.settings.igKeywordGuardHint}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={socialAndVpn.igKeywordGuard}
            aria-label={t.settings.igKeywordGuardToggle}
            className="ss-switch"
            onClick={() => handleToggleSocialField('igKeywordGuard', socialAndVpn.igKeywordGuard)}
          >
            <span />
          </button>
        </div>

        <div className="ss-switch-row">
          <div className="ss-status-text">
            <span>{t.settings.igDoomscrollToggle}</span>
            <span className="ss-caption">{t.settings.igDoomscrollHint}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={socialAndVpn.igDoomscrollEnabled}
            aria-label={t.settings.igDoomscrollToggle}
            className="ss-switch"
            onClick={() =>
              handleToggleSocialField('igDoomscrollEnabled', socialAndVpn.igDoomscrollEnabled)
            }
          >
            <span />
          </button>
        </div>

        {socialAndVpn.igDoomscrollEnabled ? (
          <div className="ss-subgroup-pad ss-stack-sm">
            <span className="ss-caption">{t.settings.igDoomscrollIntervalLabel}</span>
            <div
              className="ss-chip-row"
              role="group"
              aria-label={t.settings.igDoomscrollIntervalLabel}
            >
              {DOOMSCROLL_INTERVAL_OPTIONS.map((mins) => (
                <button
                  key={mins}
                  type="button"
                  className="ss-chip ss-press"
                  aria-pressed={socialAndVpn.igDoomscrollMinutes === mins}
                  onClick={() => handleSelectDoomscrollMinutes(mins)}
                >
                  {interpolate(t.settings.minutesOption, {
                    minutes: formatNumber(locale, mins),
                  })}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* Telegram Controls */}
        <div className="ss-subgroup-bar">
          <span>{t.settings.socialTelegramGroup}</span>
        </div>

        <div className="ss-switch-row" style={{ borderBlockStart: 0 }}>
          <div className="ss-status-text">
            <span>{t.settings.tgKeywordGuardToggle}</span>
            <span className="ss-caption">{t.settings.tgKeywordGuardHint}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={socialAndVpn.tgKeywordGuard}
            aria-label={t.settings.tgKeywordGuardToggle}
            className="ss-switch"
            onClick={() => handleToggleSocialField('tgKeywordGuard', socialAndVpn.tgKeywordGuard)}
          >
            <span />
          </button>
        </div>

        {/* Opt-In Local DNS VPN (Strictly OFF by default) */}
        <div className="ss-subgroup-bar">
          <span>{t.settings.localVpnGroup}</span>
          <span
            className="ss-status-badge"
            data-tone={
              socialAndVpn.localVpnEnabled && socialAndVpn.localVpnRunning ? 'ok' : 'muted'
            }
          >
            {socialAndVpn.localVpnEnabled && socialAndVpn.localVpnRunning
              ? t.settings.localVpnRunningBadge
              : t.settings.localVpnStoppedBadge}
          </span>
        </div>

        <p className="ss-compat-note">{t.settings.localVpnCompatNote}</p>

        <div className="ss-switch-row" style={{ borderBlockStart: 0 }}>
          <div className="ss-status-text">
            <span>{t.settings.localVpnToggle}</span>
            <span className="ss-caption">{t.settings.localVpnToggleHint}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={socialAndVpn.localVpnEnabled}
            aria-label={t.settings.localVpnToggle}
            className="ss-switch"
            onClick={handleToggleLocalVpn}
          >
            <span />
          </button>
        </div>

        {vpnNotice ? (
          <p className="ss-caption" style={{ padding: '0 16px 10px', color: '#fcd34d' }}>
            {vpnNotice}
          </p>
        ) : null}

        <div className="ss-switch-row">
          <div className="ss-status-text">
            <span>{t.settings.safeSearchToggle}</span>
            <span className="ss-caption">{t.settings.safeSearchHint}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={socialAndVpn.vpnSafeSearchEnabled}
            aria-label={t.settings.safeSearchToggle}
            className="ss-switch"
            onClick={handleToggleSafeSearch}
          >
            <span />
          </button>
        </div>
      </section>

      {/* Stealth Disguise (Launcher Icon & Name) */}
      <section className="ss-glass ss-card-pad ss-stack-md">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <EyeOff size={17} style={{ color: '#818cf8' }} aria-hidden="true" />
          <h2 className="ss-h2">{t.settings.stealthSection}</h2>
        </div>
        <p className="ss-caption">{t.settings.stealthHint}</p>

        <div className="ss-chip-row" role="group" aria-label={t.settings.stealthSection}>
          {(
            [
              ['DEFAULT', t.settings.stealthDefault],
              ['NOTES', t.settings.stealthNotes],
              ['CALC', t.settings.stealthCalc],
            ] as const
          ).map(([alias, label]) => (
            <button
              key={alias}
              type="button"
              className="ss-chip ss-press"
              aria-pressed={status.stealthAlias === alias}
              onClick={() => void handleStealthSelect(alias)}
            >
              {label}
            </button>
          ))}
        </div>

        {stealthNotice ? (
          <p className="ss-caption" style={{ color: '#7dd3fc' }}>
            {stealthNotice}
          </p>
        ) : null}
      </section>

      {/* Blocklist Sync & Report Missed Website */}
      <section className="ss-glass ss-card-pad ss-stack-md">
        <div className="ss-row-between" style={{ alignItems: 'center' }}>
          <h2 className="ss-h2">{t.settings.syncSection}</h2>
          <span className="ss-status-badge tabular-nums" data-tone="ok">
            <Check size={13} strokeWidth={2.5} aria-hidden="true" />
            {interpolate(t.settings.baseProtectedBadge, {
              count: formatGroupedNumber(locale, status.baseDomainCount),
            })}
          </span>
        </div>

        <div className="ss-stack-sm">
          <p className="ss-caption">
            {interpolate(t.settings.syncVersionLabel, { version: status.baseBlocklistVersion })}
          </p>
          <p className="ss-caption tabular-nums">
            {interpolate(t.settings.syncLastLabel, { time: lastSyncFormatted })}
          </p>
        </div>

        <div className="ss-btn-row">
          <button
            type="button"
            className="ss-btn-secondary ss-press"
            disabled={syncBusy}
            onClick={() => void onSyncNow()}
          >
            <RefreshCw size={15} aria-hidden="true" />
            <span>{syncBusy ? t.settings.syncingButton : t.settings.syncNowButton}</span>
          </button>
          <button
            type="button"
            className="ss-btn-secondary ss-press"
            onClick={() => {
              setReportMsg(null);
              setReportOpen(true);
            }}
          >
            <Flag size={15} aria-hidden="true" />
            <span>{t.settings.reportSiteButton}</span>
          </button>
        </div>

        {syncFeedback ? (
          <p
            className="ss-caption"
            style={{ color: syncFeedback.tone === 'ok' ? '#2dd4bf' : '#fda4af' }}
          >
            {syncFeedback.text}
          </p>
        ) : null}
      </section>

      {/* Confidential Daily Focus Notifications */}
      <section className="ss-glass ss-card-pad ss-stack-md">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Bell size={17} style={{ color: '#38bdf8' }} aria-hidden="true" />
          <h2 className="ss-h2">{t.settings.notificationsSection}</h2>
        </div>

        <div className="ss-switch-row ss-switch-row-flush">
          <div className="ss-status-text">
            <span>{t.settings.notificationsToggle}</span>
            <span className="ss-caption">{t.settings.notificationsToggleHint}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={dailyReminderEnabled}
            aria-label={t.settings.notificationsToggle}
            className="ss-switch"
            onClick={() => void onSetDailyReminder(!dailyReminderEnabled, dailyReminderTime)}
          >
            <span />
          </button>
        </div>

        {dailyReminderEnabled ? (
          <div className="ss-row-between" style={{ alignItems: 'center' }}>
            <label htmlFor={reminderTimeId} className="ss-caption">
              {t.settings.notificationsTimeLabel}
            </label>
            <input
              id={reminderTimeId}
              type="time"
              dir="ltr"
              className="ss-time-input tabular-nums"
              value={dailyReminderTime}
              onChange={(e) => {
                if (e.target.value) {
                  void onSetDailyReminder(true, e.target.value);
                }
              }}
            />
          </div>
        ) : null}

        {notificationPermissionDenied ? (
          <p className="ss-caption" style={{ color: '#fcd34d' }}>
            {t.settings.notificationsPermissionDenied}
          </p>
        ) : null}

        <div className="ss-switch-row ss-switch-row-flush-divider">
          <div className="ss-status-text">
            <span>{t.settings.cohortAnnouncementsToggle}</span>
            <span className="ss-caption">
              {interpolate(t.settings.cohortAnnouncementsHint, { topic: cohortTopic })}
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={cohortAnnouncementsEnabled}
            aria-label={t.settings.cohortAnnouncementsToggle}
            className="ss-switch"
            onClick={() => onSetCohortAnnouncements(!cohortAnnouncementsEnabled)}
          >
            <span />
          </button>
        </div>

        <button
          type="button"
          className="ss-btn-secondary ss-press"
          style={{ inlineSize: '100%' }}
          onClick={onOpenTodayLesson}
        >
          <BookOpen size={16} aria-hidden="true" />
          <span>{t.settings.readTodayLesson}</span>
        </button>
      </section>

      {/* Custom Blocklist (Add always allowed, Remove lock-guarded) */}
      <section className="ss-glass ss-card-pad ss-stack-md">
        <div className="ss-stack-sm">
          <h2 className="ss-h2">{t.settings.blocklistSection}</h2>
          <p className="ss-caption">{t.settings.blocklistHint}</p>
        </div>

        <form className="ss-field" onSubmit={(e) => void handleAddDomainSubmit(e)} noValidate>
          <label htmlFor={domainInputId}>{t.settings.addDomain}</label>
          <div className="ss-inline-form">
            <input
              id={domainInputId}
              type="text"
              dir="ltr"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="done"
              className="ss-input"
              value={domainInput}
              placeholder={t.settings.domainPlaceholder}
              data-tone={domainError ? 'error' : undefined}
              aria-invalid={domainError.length > 0}
              aria-describedby={domainMsgId}
              onChange={(e) => {
                setDomainInput(e.target.value);
                if (domainError) setDomainError('');
              }}
            />
            <button
              type="submit"
              className="ss-btn-secondary ss-press"
              aria-label={t.settings.addDomain}
            >
              <Plus size={18} aria-hidden="true" />
            </button>
          </div>
          <p
            id={domainMsgId}
            className="ss-field-msg"
            data-tone={domainError ? 'error' : undefined}
            role={domainError ? 'alert' : undefined}
          >
            {domainError}
          </p>
        </form>

        {customDomains.length === 0 ? (
          <p className="ss-caption">{t.settings.emptyCustomDomains}</p>
        ) : (
          <ul className="ss-tag-list">
            {customDomains.map((domain) => (
              <li key={domain} className="ss-tag">
                <bdi className="ltr-token" dir="ltr">
                  {domain}
                </bdi>
                <button
                  type="button"
                  data-destructive="true"
                  aria-label={interpolate(t.settings.removeItem, { item: domain })}
                  onClick={() =>
                    onGuardedAction('REMOVE_BLOCKLIST_ITEM', () => onRemoveDomain(domain))
                  }
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <form className="ss-field" onSubmit={(e) => void handleAddKeywordSubmit(e)} noValidate>
          <label htmlFor={keywordInputId}>{t.settings.addKeyword}</label>
          <div className="ss-inline-form">
            <input
              id={keywordInputId}
              type="text"
              autoCorrect="off"
              enterKeyHint="done"
              className="ss-input"
              value={keywordInput}
              placeholder={t.settings.keywordPlaceholder}
              data-tone={keywordError ? 'error' : undefined}
              aria-invalid={keywordError.length > 0}
              aria-describedby={keywordMsgId}
              onChange={(e) => {
                setKeywordInput(e.target.value);
                if (keywordError) setKeywordError('');
              }}
            />
            <button
              type="submit"
              className="ss-btn-secondary ss-press"
              aria-label={t.settings.addKeyword}
            >
              <Plus size={18} aria-hidden="true" />
            </button>
          </div>
          <p
            id={keywordMsgId}
            className="ss-field-msg"
            data-tone={keywordError ? 'error' : undefined}
            role={keywordError ? 'alert' : undefined}
          >
            {keywordError}
          </p>
        </form>

        {customKeywords.length === 0 ? (
          <p className="ss-caption">{t.settings.emptyCustomKeywords}</p>
        ) : (
          <ul className="ss-tag-list">
            {customKeywords.map((keyword) => (
              <li key={keyword} className="ss-tag">
                <span>{keyword}</span>
                <button
                  type="button"
                  data-destructive="true"
                  aria-label={interpolate(t.settings.removeItem, { item: keyword })}
                  onClick={() =>
                    onGuardedAction('REMOVE_BLOCKLIST_ITEM', () => onRemoveKeyword(keyword))
                  }
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Opt-In Anonymous Cohort Telemetry (OFF by default) */}
      <section className="ss-glass ss-card-pad ss-stack-md">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Sparkles size={17} style={{ color: '#2dd4bf' }} aria-hidden="true" />
          <h2 className="ss-h2">{t.settings.telemetrySection}</h2>
        </div>

        <div className="ss-switch-row ss-switch-row-flush">
          <div className="ss-status-text">
            <span>{t.settings.telemetryToggle}</span>
            <span className="ss-caption">{t.settings.telemetryToggleHint}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={telemetryOptIn}
            aria-label={t.settings.telemetryToggle}
            className="ss-switch"
            onClick={() => {
              setTelemetryStatus(null);
              onSetTelemetryOptIn(!telemetryOptIn);
            }}
          >
            <span />
          </button>
        </div>

        <div className="ss-stack-sm">
          <span className="ss-caption">{t.settings.telemetryPreviewLabel}</span>
          <pre className="ss-code-preview" dir="ltr">
            {telemetryPreviewJson}
          </pre>
        </div>

        <div className="ss-btn-row">
          <button
            type="button"
            className="ss-btn-secondary ss-press"
            onClick={onRotateAnonId}
          >
            <RotateCcw size={14} aria-hidden="true" />
            <span>{t.settings.telemetryRotateButton}</span>
          </button>
          {telemetryOptIn ? (
            <button
              type="button"
              className="ss-btn-secondary ss-press"
              disabled={telemetryBusy}
              onClick={() => void handleSendTelemetryClick()}
            >
              <span>{t.settings.telemetrySendNow}</span>
            </button>
          ) : null}
        </div>

        {telemetryStatus ? (
          <p
            className="ss-caption"
            style={{ color: telemetryStatus.tone === 'ok' ? '#2dd4bf' : '#fda4af' }}
          >
            {telemetryStatus.text}
          </p>
        ) : null}
      </section>

      {/* Preferences & Manifesto (Always Allowed) */}
      <section className="ss-glass ss-card-pad ss-stack-md">
        <h2 className="ss-h2">{t.settings.preferencesSection}</h2>

        <div className="ss-stack-sm">
          <span className="ss-caption">{t.settings.languageLabel}</span>
          <div className="ss-chip-row" role="group" aria-label={t.settings.languageLabel}>
            <button
              type="button"
              className="ss-chip ss-press"
              aria-pressed={locale === 'fa'}
              onClick={() => onSetLocale('fa')}
            >
              فارسی
            </button>
            <button
              type="button"
              className="ss-chip ss-press"
              aria-pressed={locale === 'en'}
              onClick={() => onSetLocale('en')}
            >
              <bdi className="ltr-token" dir="ltr">
                English
              </bdi>
            </button>
          </div>
        </div>

        <div className="ss-field">
          <label htmlFor={manifestoId}>{t.settings.manifestoLabel}</label>
          <textarea
            id={manifestoId}
            rows={3}
            className="ss-textarea"
            value={currentManifestoValue}
            placeholder={t.panic.manifestoPlaceholder}
            onChange={(e) => setDraftManifesto(e.target.value)}
          />
          <div style={{ marginBlockStart: '10px' }}>
            <button
              type="button"
              className="ss-btn-secondary ss-press"
              onClick={handleSaveManifestoClick}
            >
              {manifestoSaved ? (
                <>
                  <Check size={16} aria-hidden="true" />
                  <span>{t.app.saved}</span>
                </>
              ) : (
                <span>{t.app.save}</span>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Streak Reset (Always Allowed, Calm Non-Guilt Confirmation) */}
      <section className="ss-glass ss-card-pad ss-stack-sm">
        <h2 className="ss-h2">{t.settings.streakSection}</h2>
        <p className="ss-caption">{t.settings.resetStreakHint}</p>
        <div>
          <button
            type="button"
            className="ss-btn-danger-outline ss-press"
            data-destructive="true"
            onClick={() => setConfirmResetOpen(true)}
          >
            <RotateCcw size={16} aria-hidden="true" />
            <span>{t.settings.resetStreakButton}</span>
          </button>
        </div>
      </section>

      {/* Report Missed Website Modal (portaled to body for clean Android IME focus & scroll isolation) */}
      {reportOpen
        ? createPortal(
            <div
              className="ss-dialog-backdrop"
              role="dialog"
              aria-modal="true"
              aria-labelledby="ss-report-title"
              onClick={(event) => {
                if (event.target === event.currentTarget) {
                  setReportOpen(false);
                }
              }}
            >
              <form
                className="ss-dialog ss-stack-md"
                onSubmit={(e) => void handleReportSubmit(e)}
                noValidate
              >
                <div className="ss-row-between" style={{ alignItems: 'center' }}>
                  <h2 id="ss-report-title" className="ss-h2" style={{ fontSize: '16px' }}>
                    {t.settings.reportModalTitle}
                  </h2>
                  <button
                    type="button"
                    className="ss-icon-btn ss-press"
                    aria-label={t.app.close}
                    onClick={() => setReportOpen(false)}
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>
                <p className="ss-caption">{t.settings.reportModalDesc}</p>

                <div className="ss-field">
                  <label htmlFor={reportDomainId}>{t.settings.addDomain}</label>
                  <input
                    id={reportDomainId}
                    type="text"
                    dir="ltr"
                    inputMode="url"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="send"
                    className="ss-input"
                    value={reportDomain}
                    placeholder={t.settings.domainPlaceholder}
                    data-tone={reportMsg?.tone === 'error' ? 'error' : undefined}
                    aria-invalid={reportMsg?.tone === 'error'}
                    aria-describedby={reportMsgId}
                    onChange={(e) => {
                      setReportDomain(e.target.value);
                      if (reportMsg) setReportMsg(null);
                    }}
                  />
                </div>

                <div className="ss-stack-sm">
                  <span className="ss-caption">{t.settings.reportCategoryLabel}</span>
                  <div
                    className="ss-chip-row"
                    role="group"
                    aria-label={t.settings.reportCategoryLabel}
                  >
                    {REPORT_CATEGORIES.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        className="ss-chip ss-press"
                        aria-pressed={reportCategory === cat}
                        onClick={() => setReportCategory(cat)}
                      >
                        {t.settings.reportCategories[cat]}
                      </button>
                    ))}
                  </div>
                </div>

                <p
                  id={reportMsgId}
                  className="ss-field-msg"
                  data-tone={reportMsg?.tone}
                  role={reportMsg?.tone === 'error' ? 'alert' : 'status'}
                >
                  {reportMsg?.text ?? ''}
                </p>

                <div className="ss-btn-row">
                  <button
                    type="submit"
                    className="ss-btn-primary ss-press"
                    disabled={reportBusy}
                  >
                    {t.settings.reportSubmit}
                  </button>
                  <button
                    type="button"
                    className="ss-btn-secondary ss-press"
                    onClick={() => setReportOpen(false)}
                  >
                    {t.app.close}
                  </button>
                </div>
              </form>
            </div>,
            document.body,
          )
        : null}

      {/* Streak Reset Confirm Modal */}
      {confirmResetOpen
        ? createPortal(
            <div
              className="ss-dialog-backdrop"
              role="dialog"
              aria-modal="true"
              aria-labelledby="ss-reset-title"
              onClick={(event) => {
                if (event.target === event.currentTarget) {
                  setConfirmResetOpen(false);
                }
              }}
            >
              <div className="ss-dialog ss-stack-md">
                <h2 id="ss-reset-title" className="ss-h2" style={{ fontSize: '17px' }}>
                  {t.settings.resetConfirmTitle}
                </h2>
                <p className="ss-caption" style={{ color: '#cbd5e1' }}>
                  {interpolate(t.settings.resetConfirmBody, {
                    best: formatNumber(locale, bestDays),
                  })}
                </p>
                <div className="ss-btn-row">
                  <button
                    type="button"
                    className="ss-btn-danger-outline ss-press"
                    data-destructive="true"
                    onClick={() => {
                      onResetStreak();
                      setConfirmResetOpen(false);
                    }}
                  >
                    {t.settings.resetConfirmAction}
                  </button>
                  <button
                    type="button"
                    className="ss-btn-secondary ss-press"
                    onClick={() => setConfirmResetOpen(false)}
                  >
                    {t.app.cancel}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </main>
  );
}
