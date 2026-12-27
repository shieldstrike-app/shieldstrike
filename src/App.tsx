import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { LifeBuoy } from 'lucide-react';
import { AppHeader, FloatingDock, type TabId } from './components/AppChrome';
import { BiometricLockScreen } from './components/BiometricLockScreen';
import { DashboardTab } from './components/DashboardTab';
import { LockGateModal } from './components/LockGateModal';
import { LocksTab } from './components/LocksTab';
import { MicroLessonModal } from './components/MicroLessonModal';
import { PanicProtocolView } from './components/PanicProtocolView';
import { PermissionWizardModal } from './components/PermissionWizardModal';
import { SettingsTab } from './components/SettingsTab';
import { StatsTab } from './components/StatsTab';
import { formatGroupedNumber, getMessages, interpolate } from './i18n/format';
import { getLocaleMeta, type AppLocale } from './i18n/locales';
import { registerAndroidBackHandler } from './lib/android-back';
import {
  buildCohortTelemetryPayload,
  createApiClient,
  generateAnonUuid,
  getConfiguredApiBaseUrl,
  getConfiguredFallbackDiscoveryUrl,
  type ReportCategory,
} from './lib/api-client';
import {
  createInitialAppState,
  loadAppState,
  saveAppState,
  upsertStabilityEntry,
  type PartnerConfig,
  type PersistedAppState,
} from './lib/app-storage';
import {
  ensureNotificationPermission,
  registerNotificationTapListener,
  syncDailyFocusNotification,
} from './lib/daily-notifications';
import {
  appendHaltEntry,
  createHaltEntry,
  type HaltEntryKind,
  type HaltTrigger,
} from './lib/halt';
import { resolveLockGate, type WeakeningActionKind } from './lib/lock-guard';
import {
  OFFLINE_FALLBACK_LESSONS,
  computeCohortTopic,
  parseContentBundleJson,
  selectLessonForStreakDay,
  type MicroLesson,
} from './lib/offline-lessons';
import {
  computeStreakParts,
  formatIsoLocalDate,
  getNewlyCrossedMilestone,
} from './lib/streak';
import {
  BlockerCore,
  type DailyBlockedCount,
  type ServiceStatus,
  type SocialAndVpnConfig,
  type SocialGuardConfigInput,
  type StealthAlias,
} from './plugins/blocker-core';

const MS_PER_DAY = 86_400_000;
const COOLDOWN_DURATION_MS = 24 * 60 * 60 * 1000;

function buildEmpty28Days(): DailyBlockedCount[] {
  const today = new Date();
  const list: DailyBlockedCount[] = [];
  for (let offset = 27; offset >= 0; offset -= 1) {
    const day = new Date(today);
    day.setDate(today.getDate() - offset);
    list.push({ date: formatIsoLocalDate(day), count: 0 });
  }
  return list;
}

const INITIAL_STATUS: ServiceStatus = {
  accessibilityEnabled: false,
  deviceAdminEnabled: false,
  protectionActive: false,
  lockMode: 'NONE',
  lockUntilEpochMs: 0,
  randomTextLength: 150,
  lockEngaged: false,
  blockIncognito: true,
  blockedAttemptsCount: 0,
  lockBypassAttemptsCount: 0,
  baseDomainCount: 0,
  customDomainCount: 0,
  dailyBlockedCounts: buildEmpty28Days(),
  stealthAlias: 'DEFAULT',
  biometricLockEnabled: false,
  baseBlocklistVersion: 'bundled-seed-v1',
  lastSyncEpochMs: 0,
  activeApiBaseUrl: getConfiguredApiBaseUrl(),
  effectiveNowEpochMs: Date.now(),
};

const INITIAL_SOCIAL_AND_VPN: SocialAndVpnConfig = {
  igBlockReels: false,
  igBlockExplore: false,
  igKeywordGuard: true,
  igDoomscrollEnabled: false,
  igDoomscrollMinutes: 10,
  tgKeywordGuard: true,
  localVpnEnabled: false,
  localVpnRunning: false,
  vpnSafeSearchEnabled: true,
  vpnPermissionGranted: false,
};

export function App() {
  const [appState, setAppState] = useState<PersistedAppState>(() => createInitialAppState());
  const [status, setStatus] = useState<ServiceStatus>(INITIAL_STATUS);
  const [socialAndVpn, setSocialAndVpn] = useState<SocialAndVpnConfig>(INITIAL_SOCIAL_AND_VPN);
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [panicOpen, setPanicOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [celebratingMilestone, setCelebratingMilestone] = useState<number | null>(null);
  const [pendingGateAction, setPendingGateAction] = useState<(() => Promise<void>) | null>(null);

  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricLocked, setBiometricLocked] = useState(false);
  const [biometricBusy, setBiometricBusy] = useState(false);

  const [syncBusy, setSyncBusy] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{ text: string; tone: 'ok' | 'error' } | null>(
    null,
  );
  const [notificationPermissionDenied, setNotificationPermissionDenied] = useState(false);

  const [lessonsByLocale, setLessonsByLocale] = useState<Record<AppLocale, readonly MicroLesson[]>>({
    fa: OFFLINE_FALLBACK_LESSONS.fa,
    en: OFFLINE_FALLBACK_LESSONS.en,
  });
  const [activeLesson, setActiveLesson] = useState<MicroLesson | null>(null);

  const activeTabRef = useRef<TabId>(activeTab);
  const hydratedRef = useRef(false);
  const autoWizardCheckedRef = useRef(false);
  const milestoneTimerRef = useRef<number | null>(null);
  const appStateRef = useRef<PersistedAppState>(appState);
  const statusRef = useRef<ServiceStatus>(status);
  const lessonsRef = useRef(lessonsByLocale);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    appStateRef.current = appState;
  }, [appState]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    lessonsRef.current = lessonsByLocale;
  }, [lessonsByLocale]);

  const locale = appState.locale;
  const meta = getLocaleMeta(locale);
  const rtl = meta.dir === 'rtl';
  const t = useMemo(() => getMessages(locale), [locale]);

  const streak = useMemo(
    () => computeStreakParts(appState.streakStartedAtMs, nowMs),
    [appState.streakStartedAtMs, nowMs],
  );
  const bestDays = Math.max(appState.bestStreakDays, streak.days);

  const updateAppState = useCallback((updater: (prev: PersistedAppState) => PersistedAppState) => {
    setAppState((prev) => {
      const next = updater(prev);
      void saveAppState(next);
      return next;
    });
  }, []);

  const apiClient = useMemo(
    () =>
      createApiClient({
        apiBaseUrl: getConfiguredApiBaseUrl(),
        fallbackDiscoveryUrl: getConfiguredFallbackDiscoveryUrl(),
        onEndpointsUpdated: (endpoints) => {
          updateAppState((prev) => ({
            ...prev,
            activeApiBaseUrlOverride: endpoints.primaryApiBaseUrl,
            mirrorContentBaseUrl: endpoints.mirrorContentBaseUrl,
          }));
          void BlockerCore.configureEndpoints({
            apiBaseUrl: endpoints.primaryApiBaseUrl,
            fallbackDiscoveryUrl: getConfiguredFallbackDiscoveryUrl(),
          });
        },
      }),
    [updateAppState],
  );

  // Sync <html lang dir> only when changed.
  useLayoutEffect(() => {
    if (document.documentElement.lang !== meta.code) {
      document.documentElement.lang = meta.code;
    }
    if (document.documentElement.dir !== meta.dir) {
      document.documentElement.dir = meta.dir;
    }
  }, [meta]);

  const syncNativeState = useCallback(async () => {
    try {
      const [freshStatus, pending, freshSocialAndVpn] = await Promise.all([
        BlockerCore.getServiceStatus(),
        BlockerCore.consumePendingAction(),
        BlockerCore.getSocialAndVpnConfig().catch(() => null),
      ]);
      setStatus(freshStatus);
      if (freshSocialAndVpn) {
        setSocialAndVpn(freshSocialAndVpn);
      }
      if (freshStatus.activeApiBaseUrl) {
        apiClient.setActiveApiBaseUrl(freshStatus.activeApiBaseUrl);
      }
      if (pending.action === 'PANIC') {
        setWizardOpen(false);
        setPendingGateAction(null);
        setActiveLesson(null);
        setPanicOpen(true);
      }
      return freshStatus;
    } catch {
      return null;
    }
  }, [apiClient]);

  const refreshAuthoritativeClock = useCallback(async (): Promise<number> => {
    const serverTime = await apiClient.fetchServerTime();
    if (serverTime) {
      try {
        const res = await BlockerCore.recordAuthoritativeTime({
          utcEpochMs: serverTime.utcEpochMs,
        });
        return res.effectiveNowEpochMs;
      } catch {
        return serverTime.utcEpochMs;
      }
    }
    return Math.max(Date.now(), statusRef.current.effectiveNowEpochMs || 0);
  }, [apiClient]);

  const loadCachedLessons = useCallback(async (targetLocale: AppLocale) => {
    try {
      const cached = await BlockerCore.getCachedContentBundle({ lang: targetLocale });
      const parsed = parseContentBundleJson(cached.rawJson, targetLocale);
      if (parsed && parsed.lessons.length > 0) {
        setLessonsByLocale((prev) => ({ ...prev, [targetLocale]: parsed.lessons }));
        return parsed.lessons;
      }
    } catch {
      // Fall through to offline fallback slice.
    }
    return OFFLINE_FALLBACK_LESSONS[targetLocale];
  }, []);

  const evaluateStreakMilestones = useCallback(
    (referenceNowMs: number, state: PersistedAppState) => {
      const { days } = computeStreakParts(state.streakStartedAtMs, referenceNowMs);
      const newlyCrossed = getNewlyCrossedMilestone(days, state.seenMilestones);
      const needsBestUpdate = days > state.bestStreakDays;

      if (newlyCrossed !== null) {
        setCelebratingMilestone(newlyCrossed);
        if (milestoneTimerRef.current !== null) {
          window.clearTimeout(milestoneTimerRef.current);
        }
        milestoneTimerRef.current = window.setTimeout(() => {
          setCelebratingMilestone(null);
          milestoneTimerRef.current = null;
        }, 1750);
      }

      if (newlyCrossed !== null || needsBestUpdate) {
        const next: PersistedAppState = {
          ...state,
          bestStreakDays: Math.max(state.bestStreakDays, days),
          seenMilestones:
            newlyCrossed !== null
              ? [...state.seenMilestones, newlyCrossed].sort((a, b) => a - b)
              : state.seenMilestones,
        };
        setAppState(next);
        void saveAppState(next);
      }
    },
    [],
  );

  // Hydrate persisted app state + native BlockerCore status + endpoints + biometrics on mount.
  useEffect(() => {
    let active = true;
    void (async () => {
      const stored = await loadAppState();
      if (!active) return;

      const configuredApi = stored.activeApiBaseUrlOverride ?? getConfiguredApiBaseUrl();
      await BlockerCore.configureEndpoints({
        apiBaseUrl: configuredApi,
        fallbackDiscoveryUrl: getConfiguredFallbackDiscoveryUrl(),
      }).catch(() => undefined);

      const [freshStatus, bioAvail] = await Promise.all([
        syncNativeState(),
        BlockerCore.isBiometricAvailable().catch(() => ({ available: false })),
        loadCachedLessons('fa'),
        loadCachedLessons('en'),
      ]);
      if (!active) return;

      hydratedRef.current = true;
      setAppState(stored);
      setBiometricAvailable(bioAvail.available);
      evaluateStreakMilestones(Date.now(), stored);

      if (freshStatus?.biometricLockEnabled) {
        setBiometricLocked(true);
      }

      // Best-effort online authoritative time anchor for native Android anti-rollback locks.
      if (Capacitor.isNativePlatform()) {
        void refreshAuthoritativeClock();
      }

      // Auto-open guided setup on native Android first launch if permissions are missing.
      if (
        !autoWizardCheckedRef.current &&
        Capacitor.isNativePlatform() &&
        !stored.onboardingDismissed &&
        freshStatus &&
        (!freshStatus.accessibilityEnabled || !freshStatus.deviceAdminEnabled)
      ) {
        autoWizardCheckedRef.current = true;
        setWizardOpen(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [syncNativeState, evaluateStreakMilestones, loadCachedLessons, refreshAuthoritativeClock]);

  // Refresh BlockerCore status, biometric lock, & consumePendingAction on Capacitor resume.
  useEffect(() => {
    let disposed = false;
    const handles: PluginListenerHandle[] = [];

    if (Capacitor.isNativePlatform()) {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) {
          if (statusRef.current.biometricLockEnabled) {
            setBiometricLocked(true);
          }
          return;
        }
        setNowMs(Date.now());
        void syncNativeState();
        void refreshAuthoritativeClock();
      }).then((h) => {
        if (disposed) {
          void h.remove();
        } else {
          handles.push(h);
        }
      });

      if (BlockerCore.addListener) {
        void BlockerCore.addListener('pendingAction', (event) => {
          if (event.action === 'PANIC') {
            void BlockerCore.consumePendingAction();
            setWizardOpen(false);
            setPendingGateAction(null);
            setActiveLesson(null);
            setPanicOpen(true);
          }
        }).then((h) => {
          if (disposed) {
            void h.remove();
          } else {
            handles.push(h);
          }
        });
      }
    }

    const unregisterNotifTap = registerNotificationTapListener((lessonId) => {
      const currentLocale = appStateRef.current.locale;
      const list = lessonsRef.current[currentLocale];
      const byId = lessonId ? list.find((item) => item.id === lessonId) : undefined;
      const { days } = computeStreakParts(appStateRef.current.streakStartedAtMs, Date.now());
      const resolved = byId ?? selectLessonForStreakDay(list, days);
      setActiveLesson(resolved);
    });

    const onVisibility = () => {
      if (!document.hidden) {
        setNowMs(Date.now());
        void syncNativeState();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      disposed = true;
      unregisterNotifTap();
      document.removeEventListener('visibilitychange', onVisibility);
      for (const handle of handles) {
        void handle.remove();
      }
    };
  }, [syncNativeState, refreshAuthoritativeClock]);

  // Keep daily local notification aligned with reminder preferences, locale, and streak day.
  useEffect(() => {
    if (!hydratedRef.current) return;
    void syncDailyFocusNotification({
      enabled: appState.dailyReminderEnabled,
      timeHHMM: appState.dailyReminderTime,
      locale,
      streakDays: streak.days,
      lessons: lessonsByLocale[locale],
    }).then((res) => {
      setNotificationPermissionDenied(res.permissionDenied);
    });
  }, [
    appState.dailyReminderEnabled,
    appState.dailyReminderTime,
    locale,
    streak.days,
    lessonsByLocale,
  ]);

  // Keep anonymous FCM cohort topic subscription aligned with streak cohort and locale (Zero-PII).
  useEffect(() => {
    if (!hydratedRef.current) return;
    const topic = computeCohortTopic(streak.days, locale);
    void BlockerCore.syncCohortTopicSubscription({
      enabled: appState.cohortAnnouncementsEnabled,
      topic,
    }).catch(() => undefined);
  }, [appState.cohortAnnouncementsEnabled, streak.days, locale]);

  // Live clock tick (pauses automatically when backgrounded) & milestone evaluation.
  useEffect(() => {
    let timer = 0;
    const tick = () => {
      const current = Date.now();
      setNowMs(current);
      if (hydratedRef.current) {
        evaluateStreakMilestones(current, appStateRef.current);
      }
    };
    const start = () => {
      window.clearInterval(timer);
      if (document.hidden) return;
      timer = window.setInterval(tick, 1000);
    };
    start();
    const onVis = () => {
      if (!document.hidden) tick();
      start();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
      if (milestoneTimerRef.current !== null) {
        window.clearTimeout(milestoneTimerRef.current);
      }
    };
  }, [evaluateStreakMilestones]);

  // Hide FloatingDock automatically while soft keyboard is open (visualViewport).
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const baselineHeight = window.innerHeight;
    const updateKeyboard = () => {
      const currentHeight = Math.max(baselineHeight, window.innerHeight);
      setKeyboardOpen(currentHeight - vv.height > 140);
    };
    vv.addEventListener('resize', updateKeyboard);
    return () => vv.removeEventListener('resize', updateKeyboard);
  }, []);

  // Deterministic Android hardware Back: overlays first (LIFO), Dashboard second, minimize at root.
  useEffect(
    () =>
      registerAndroidBackHandler({
        canGoBack: () => activeTabRef.current !== 'dashboard',
        onNavigateBack: () => setActiveTab('dashboard'),
      }),
    [],
  );

  // Telemetry payload (strict Zero-PII schema previewed live in Settings)
  const telemetryPayload = useMemo(
    () =>
      buildCohortTelemetryPayload({
        anonId: appState.anonId,
        locale,
        streakDays: streak.days,
        urgesBlockedDelta: Math.max(
          0,
          status.blockedAttemptsCount - appState.lastTelemetryUrgesBaseline,
        ),
        lockBypassAttemptsDelta: Math.max(
          0,
          status.lockBypassAttemptsCount - appState.lastTelemetryBypassBaseline,
        ),
        activeLockMode: status.lockMode,
        lockEngaged: status.lockEngaged,
      }),
    [
      appState.anonId,
      appState.lastTelemetryUrgesBaseline,
      appState.lastTelemetryBypassBaseline,
      locale,
      streak.days,
      status.blockedAttemptsCount,
      status.lockBypassAttemptsCount,
      status.lockMode,
      status.lockEngaged,
    ],
  );
  const telemetryPreviewJson = useMemo(
    () => JSON.stringify(telemetryPayload, null, 2),
    [telemetryPayload],
  );

  // Best-effort automatic daily anonymous heartbeat ONLY when explicitly opted in.
  const telemetryAutoSentRef = useRef<string | null>(null);
  useEffect(() => {
    if (!hydratedRef.current || !appState.telemetryOptIn) return;
    const todayIso = formatIsoLocalDate();
    if (appState.lastTelemetrySentDate === todayIso || telemetryAutoSentRef.current === todayIso) {
      return;
    }
    telemetryAutoSentRef.current = todayIso;
    void apiClient.sendCohortTelemetry(telemetryPayload).then((res) => {
      if (res.ok) {
        updateAppState((prev) => ({
          ...prev,
          lastTelemetrySentDate: todayIso,
          lastTelemetryUrgesBaseline: statusRef.current.blockedAttemptsCount,
          lastTelemetryBypassBaseline: statusRef.current.lockBypassAttemptsCount,
        }));
      }
    });
  }, [appState.telemetryOptIn, appState.lastTelemetrySentDate, apiClient, telemetryPayload, updateAppState]);

  // Actions wired to BlockerCore & Backend API
  const handleSetLocale = (nextLocale: AppLocale) => {
    updateAppState((prev) => ({ ...prev, locale: nextLocale }));
  };

  const handleToggleLocale = () => {
    handleSetLocale(locale === 'fa' ? 'en' : 'fa');
  };

  const handleSetProtectionActive = async (active: boolean) => {
    await BlockerCore.setProtectionActive({ active });
    await syncNativeState();
  };

  const handleSetBlockIncognito = async (enabled: boolean) => {
    await BlockerCore.setBlockIncognito({ enabled });
    await syncNativeState();
  };

  const handleSetSocialGuardConfig = async (patch: SocialGuardConfigInput) => {
    const updated = await BlockerCore.setSocialGuardConfig(patch);
    setSocialAndVpn(updated);
  };

  const handleSetLocalVpnEnabled = async (
    enabled: boolean,
    safeSearchEnabled?: boolean,
  ): Promise<{ ok: boolean; permissionDenied: boolean }> => {
    if (enabled && !socialAndVpn.vpnPermissionGranted) {
      const perm = await BlockerCore.requestVpnPermission();
      if (!perm.granted) {
        const latest = await BlockerCore.getSocialAndVpnConfig();
        setSocialAndVpn(latest);
        return { ok: false, permissionDenied: true };
      }
    }
    const res = await BlockerCore.setLocalVpnEnabled({
      enabled,
      ...(safeSearchEnabled !== undefined ? { safeSearchEnabled } : {}),
    });
    if (res.permissionRequired) {
      const perm = await BlockerCore.requestVpnPermission();
      if (!perm.granted) {
        setSocialAndVpn(res.config);
        return { ok: false, permissionDenied: true };
      }
      const retry = await BlockerCore.setLocalVpnEnabled({
        enabled: true,
        ...(safeSearchEnabled !== undefined ? { safeSearchEnabled } : {}),
      });
      setSocialAndVpn(retry.config);
      return { ok: retry.ok, permissionDenied: false };
    }
    setSocialAndVpn(res.config);
    return { ok: res.ok, permissionDenied: false };
  };

  const handleSetBiometricEnabled = async (enabled: boolean): Promise<boolean> => {
    if (enabled) {
      const auth = await BlockerCore.authenticateBiometric({
        title: t.settings.biometricPromptTitle,
        subtitle: t.settings.biometricPromptSubtitle,
      });
      if (!auth.authenticated) {
        return false;
      }
    }
    await BlockerCore.setBiometricLockEnabled({ enabled });
    await syncNativeState();
    return true;
  };

  const handleBiometricUnlock = useCallback(async () => {
    setBiometricBusy(true);
    try {
      const auth = await BlockerCore.authenticateBiometric({
        title: t.settings.biometricPromptTitle,
        subtitle: t.settings.biometricPromptSubtitle,
      });
      if (auth.authenticated) {
        setBiometricLocked(false);
      }
    } finally {
      setBiometricBusy(false);
    }
  }, [t.settings.biometricPromptTitle, t.settings.biometricPromptSubtitle]);

  const handleSetStealthAlias = async (alias: StealthAlias) => {
    await BlockerCore.setStealthAlias({ alias });
    await syncNativeState();
  };

  const handleEnableRandomLock = async (length: number) => {
    await BlockerCore.setLockConfig({ lockMode: 'RANDOM_TEXT', randomTextLength: length });
    await syncNativeState();
  };

  const handleEnableTimeLock = async (days: number) => {
    const authNow = await refreshAuthoritativeClock();
    const until = authNow + days * MS_PER_DAY;
    await BlockerCore.setLockConfig({ lockMode: 'TIME_LOCK', lockUntilEpochMs: until });
    await syncNativeState();
  };

  const handleSavePartnerAndEnableLock = async (config: PartnerConfig) => {
    updateAppState((prev) => ({ ...prev, partnerConfig: config }));
    await BlockerCore.setLockConfig({ lockMode: 'PARTNER_OTP' });
    await syncNativeState();
  };

  const handleEnableCooldownLock = async () => {
    await BlockerCore.setLockConfig({ lockMode: 'COOLDOWN', lockUntilEpochMs: 0 });
    await syncNativeState();
  };

  const handleRequestCooldownUnlock = async () => {
    const authNow = await refreshAuthoritativeClock();
    await BlockerCore.requestCooldownUnlock({ unlockAtEpochMs: authNow + COOLDOWN_DURATION_MS });
    await syncNativeState();
  };

  const handleCancelCooldownUnlock = async () => {
    await BlockerCore.cancelCooldownUnlock();
    await syncNativeState();
  };

  const handleSendPartnerOtp = async () => {
    const cfg = appStateRef.current.partnerConfig;
    if (!cfg) {
      return { ok: false, errorCode: 'NO_PARTNER_CONFIG' };
    }
    return apiClient.sendPartnerOtp({
      channel: cfg.channel,
      destination: cfg.destination,
      locale: appStateRef.current.locale,
    });
  };

  const handleVerifyPartnerOtp = async (requestId: string, code: string) =>
    apiClient.verifyPartnerOtp({ requestId, code });

  const handleClearLock = async () => {
    await BlockerCore.clearLock();
    await syncNativeState();
  };

  const handleSyncNow = async () => {
    if (syncBusy) return;
    setSyncBusy(true);
    setSyncFeedback(null);
    try {
      const outcome = await BlockerCore.syncNow();
      await syncNativeState();
      await Promise.all([loadCachedLessons('fa'), loadCachedLessons('en')]);
      if (outcome.ok) {
        setSyncFeedback({
          tone: 'ok',
          text: outcome.updated
            ? interpolate(t.settings.syncSuccessUpdated, {
                count: formatGroupedNumber(locale, outcome.baseDomainCount),
              })
            : t.settings.syncSuccessCurrent,
        });
      } else {
        setSyncFeedback({
          tone: 'error',
          text: interpolate(t.settings.syncFailed, {
            code: outcome.errorCode ?? 'OFFLINE',
          }),
        });
      }
    } finally {
      setSyncBusy(false);
    }
  };

  const handleReportWebsite = async (domain: string, category: ReportCategory) =>
    apiClient.reportMissedWebsite({ domain, category });

  const handleSetDailyReminder = async (enabled: boolean, timeHHMM: string) => {
    updateAppState((prev) => ({
      ...prev,
      dailyReminderEnabled: enabled,
      dailyReminderTime: timeHHMM,
    }));
    const res = await syncDailyFocusNotification({
      enabled,
      timeHHMM,
      locale,
      streakDays: streak.days,
      lessons: lessonsByLocale[locale],
    });
    setNotificationPermissionDenied(res.permissionDenied);
  };

  const handleSetCohortAnnouncements = (enabled: boolean) => {
    void (async () => {
      if (enabled) {
        const granted = await ensureNotificationPermission();
        setNotificationPermissionDenied(!granted);
        if (!granted) {
          return;
        }
      }
      updateAppState((prev) => ({ ...prev, cohortAnnouncementsEnabled: enabled }));
      const topic = computeCohortTopic(streak.days, locale);
      await BlockerCore.syncCohortTopicSubscription({ enabled, topic }).catch(() => undefined);
      await syncNativeState();
    })();
  };

  const handleOpenTodayLesson = () => {
    const lesson = selectLessonForStreakDay(lessonsByLocale[locale], streak.days);
    setActiveLesson(lesson);
  };

  const handleSetTelemetryOptIn = (enabled: boolean) => {
    updateAppState((prev) => ({ ...prev, telemetryOptIn: enabled }));
  };

  const handleRotateAnonId = () => {
    updateAppState((prev) => ({ ...prev, anonId: generateAnonUuid() }));
  };

  const handleSendTelemetryNow = async (): Promise<boolean> => {
    const res = await apiClient.sendCohortTelemetry(telemetryPayload);
    if (res.ok) {
      updateAppState((prev) => ({
        ...prev,
        lastTelemetrySentDate: formatIsoLocalDate(),
        lastTelemetryUrgesBaseline: statusRef.current.blockedAttemptsCount,
        lastTelemetryBypassBaseline: statusRef.current.lockBypassAttemptsCount,
      }));
    }
    return res.ok;
  };

  const pushCustomBlocklist = async (nextDomains: string[], nextKeywords: string[]) => {
    await BlockerCore.updateBlocklist({
      domains: nextDomains,
      keywords: nextKeywords,
      version: `custom-${Date.now()}`,
    });
    await syncNativeState();
  };

  const handleAddDomain = async (domain: string) => {
    if (appState.customDomains.includes(domain)) return;
    const nextDomains = [...appState.customDomains, domain];
    updateAppState((prev) => ({ ...prev, customDomains: nextDomains }));
    await pushCustomBlocklist(nextDomains, appState.customKeywords);
  };

  const handleRemoveDomain = async (domain: string) => {
    const nextDomains = appState.customDomains.filter((d) => d !== domain);
    updateAppState((prev) => ({ ...prev, customDomains: nextDomains }));
    await pushCustomBlocklist(nextDomains, appState.customKeywords);
  };

  const handleAddKeyword = async (keyword: string) => {
    if (appState.customKeywords.includes(keyword)) return;
    const nextKeywords = [...appState.customKeywords, keyword];
    updateAppState((prev) => ({ ...prev, customKeywords: nextKeywords }));
    await pushCustomBlocklist(appState.customDomains, nextKeywords);
  };

  const handleRemoveKeyword = async (keyword: string) => {
    const nextKeywords = appState.customKeywords.filter((k) => k !== keyword);
    updateAppState((prev) => ({ ...prev, customKeywords: nextKeywords }));
    await pushCustomBlocklist(appState.customDomains, nextKeywords);
  };

  const handleGuardedAction = (action: WeakeningActionKind, execute: () => Promise<void>) => {
    const effectiveNow = Math.max(Date.now(), status.effectiveNowEpochMs || 0);
    const resolution = resolveLockGate(status, action, effectiveNow);
    if (resolution.gate === 'NONE') {
      void execute();
      return;
    }
    setPendingGateAction(() => execute);
  };

  const handleSaveManifesto = (manifesto: string) => {
    updateAppState((prev) => ({ ...prev, manifesto }));
  };

  const handleLogStability = (score: number) => {
    const today = formatIsoLocalDate();
    updateAppState((prev) => ({
      ...prev,
      stabilityLog: upsertStabilityEntry(prev.stabilityLog, today, score),
    }));
  };

  const handleLogHalt = (trigger: HaltTrigger, kind: HaltEntryKind) => {
    const entry = createHaltEntry(trigger, kind, Date.now());
    updateAppState((prev) => ({
      ...prev,
      haltLogs: appendHaltEntry(prev.haltLogs, entry),
    }));
  };

  const handleResetStreak = () => {
    const now = Date.now();
    setNowMs(now);
    setCelebratingMilestone(null);
    updateAppState((prev) => ({
      ...prev,
      bestStreakDays: Math.max(prev.bestStreakDays, streak.days),
      streakStartedAtMs: now,
      seenMilestones: [],
    }));
  };

  const handleDismissWizard = () => {
    setWizardOpen(false);
    if (!appState.onboardingDismissed) {
      updateAppState((prev) => ({ ...prev, onboardingDismissed: true }));
    }
  };

  const handleActivateFromWizard = async () => {
    await handleSetProtectionActive(true);
    handleDismissWizard();
  };

  const fullFocusActive =
    panicOpen ||
    wizardOpen ||
    pendingGateAction !== null ||
    activeLesson !== null ||
    biometricLocked;
  const dockHidden = fullFocusActive || keyboardOpen;

  const headerTitle =
    activeTab === 'dashboard'
      ? undefined
      : activeTab === 'locks'
        ? t.locks.title
        : activeTab === 'stats'
          ? t.stats.title
          : t.settings.title;

  return (
    <div className="ss-shell">
      <AppHeader
        locale={locale}
        t={t}
        title={headerTitle}
        showBrandMark={activeTab === 'dashboard'}
        onToggleLocale={handleToggleLocale}
      />

      {activeTab === 'dashboard' ? (
        <DashboardTab
          locale={locale}
          rtl={rtl}
          t={t}
          status={status}
          streak={streak}
          bestDays={bestDays}
          nowMs={nowMs}
          celebratingMilestone={celebratingMilestone}
          onOpenWizard={() => setWizardOpen(true)}
          onNavigateTab={setActiveTab}
        />
      ) : activeTab === 'locks' ? (
        <LocksTab
          locale={locale}
          t={t}
          status={status}
          nowMs={nowMs}
          partnerConfig={appState.partnerConfig}
          onEnableRandomLock={handleEnableRandomLock}
          onEnableTimeLock={handleEnableTimeLock}
          onSavePartnerAndEnableLock={handleSavePartnerAndEnableLock}
          onEnableCooldownLock={handleEnableCooldownLock}
          onRequestCooldownUnlock={handleRequestCooldownUnlock}
          onCancelCooldownUnlock={handleCancelCooldownUnlock}
          onSendPartnerOtp={handleSendPartnerOtp}
          onVerifyPartnerOtp={handleVerifyPartnerOtp}
          onClearLock={handleClearLock}
        />
      ) : activeTab === 'stats' ? (
        <StatsTab
          locale={locale}
          rtl={rtl}
          t={t}
          dailyBlockedCounts={status.dailyBlockedCounts}
          stabilityLog={appState.stabilityLog}
          haltLogs={appState.haltLogs}
          onLogStability={handleLogStability}
          onLogHalt={handleLogHalt}
        />
      ) : (
        <SettingsTab
          locale={locale}
          t={t}
          status={status}
          socialAndVpn={socialAndVpn}
          streakDays={streak.days}
          bestDays={bestDays}
          manifesto={appState.manifesto}
          customDomains={appState.customDomains}
          customKeywords={appState.customKeywords}
          biometricAvailable={biometricAvailable}
          dailyReminderEnabled={appState.dailyReminderEnabled}
          dailyReminderTime={appState.dailyReminderTime}
          cohortAnnouncementsEnabled={appState.cohortAnnouncementsEnabled}
          telemetryOptIn={appState.telemetryOptIn}
          telemetryPreviewJson={telemetryPreviewJson}
          syncBusy={syncBusy}
          syncFeedback={syncFeedback}
          notificationPermissionDenied={notificationPermissionDenied}
          onSetLocale={handleSetLocale}
          onOpenWizard={() => setWizardOpen(true)}
          onSetProtectionActive={handleSetProtectionActive}
          onSetBlockIncognito={handleSetBlockIncognito}
          onSetSocialGuardConfig={handleSetSocialGuardConfig}
          onSetLocalVpnEnabled={handleSetLocalVpnEnabled}
          onSetBiometricEnabled={handleSetBiometricEnabled}
          onSetStealthAlias={handleSetStealthAlias}
          onSyncNow={handleSyncNow}
          onReportWebsite={handleReportWebsite}
          onSetDailyReminder={handleSetDailyReminder}
          onSetCohortAnnouncements={handleSetCohortAnnouncements}
          onOpenTodayLesson={handleOpenTodayLesson}
          onSetTelemetryOptIn={handleSetTelemetryOptIn}
          onRotateAnonId={handleRotateAnonId}
          onSendTelemetryNow={handleSendTelemetryNow}
          onClearLock={handleClearLock}
          onAddDomain={handleAddDomain}
          onRemoveDomain={handleRemoveDomain}
          onAddKeyword={handleAddKeyword}
          onRemoveKeyword={handleRemoveKeyword}
          onSaveManifesto={handleSaveManifesto}
          onResetStreak={handleResetStreak}
          onGuardedAction={handleGuardedAction}
        />
      )}

      {activeTab === 'dashboard' && !fullFocusActive ? (
        <div className="ss-panic-wrap">
          <button
            type="button"
            className="ss-panic-btn ss-press"
            onClick={() => setPanicOpen(true)}
          >
            <LifeBuoy size={20} strokeWidth={2} aria-hidden="true" />
            <span>{t.dashboard.panicButton}</span>
          </button>
        </div>
      ) : null}

      <FloatingDock
        activeTab={activeTab}
        rtl={rtl}
        t={t}
        hidden={dockHidden}
        onSelectTab={setActiveTab}
      />

      {panicOpen ? (
        <PanicProtocolView
          locale={locale}
          t={t}
          manifesto={appState.manifesto}
          onSaveManifesto={handleSaveManifesto}
          onClose={() => setPanicOpen(false)}
        />
      ) : null}

      {wizardOpen ? (
        <PermissionWizardModal
          t={t}
          status={status}
          onOpenAccessibility={() => void BlockerCore.openAccessibilitySettings()}
          onRequestDeviceAdmin={() => void BlockerCore.requestDeviceAdmin()}
          onActivateAndFinish={() => void handleActivateFromWizard()}
          onClose={handleDismissWizard}
        />
      ) : null}

      {pendingGateAction ? (
        <LockGateModal
          locale={locale}
          t={t}
          status={status}
          nowMs={nowMs}
          partnerConfig={appState.partnerConfig}
          onSendPartnerOtp={handleSendPartnerOtp}
          onVerifyPartnerOtp={handleVerifyPartnerOtp}
          onRequestCooldownUnlock={handleRequestCooldownUnlock}
          onCancelCooldownUnlock={handleCancelCooldownUnlock}
          onAuthorized={pendingGateAction}
          onClose={() => setPendingGateAction(null)}
        />
      ) : null}

      {activeLesson ? (
        <MicroLessonModal
          locale={locale}
          t={t}
          lesson={activeLesson}
          onClose={() => setActiveLesson(null)}
        />
      ) : null}

      {biometricLocked ? (
        <BiometricLockScreen
          t={t}
          busy={biometricBusy}
          onUnlock={() => void handleBiometricUnlock()}
        />
      ) : null}
    </div>
  );
}
