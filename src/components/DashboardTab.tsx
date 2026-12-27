import { Accessibility, Check, ChevronRight, EyeOff, KeyRound, Smartphone } from 'lucide-react';
import {
  formatNumber,
  formatRemainingDuration,
  interpolate,
  type Messages,
} from '@/i18n/format';
import type { AppLocale } from '@/i18n/locales';
import { getTimeLockRemainingMs } from '@/lib/lock-guard';
import {
  getMilestoneTrackNodes,
  getStreakWindow,
  getTrackFillRatio,
  type StreakDurationParts,
} from '@/lib/streak';
import type { ServiceStatus } from '@/plugins/blocker-core';
import type { TabId } from './AppChrome';

const CX = 150;
const CY = 148;
const R = 134;
const START = 150;
const SWEEP = 240;

function polar(radius: number, ratio: number) {
  const clamped = Math.max(0, Math.min(1, ratio));
  const angle = ((START + SWEEP * clamped) * Math.PI) / 180;
  return { x: CX + radius * Math.cos(angle), y: CY + radius * Math.sin(angle) };
}

function arcPath(radius: number, ratio: number) {
  const clamped = Math.max(0, Math.min(1, ratio));
  if (clamped <= 0) return '';
  const from = polar(radius, 0);
  const to = polar(radius, clamped);
  const large = SWEEP * clamped > 180 ? 1 : 0;
  return `M${from.x.toFixed(2)} ${from.y.toFixed(2)}A${radius} ${radius} 0 ${large} 1 ${to.x.toFixed(2)} ${to.y.toFixed(2)}`;
}

export interface DashboardTabProps {
  locale: AppLocale;
  rtl: boolean;
  t: Messages;
  status: ServiceStatus;
  streak: StreakDurationParts;
  bestDays: number;
  nowMs: number;
  celebratingMilestone: number | null;
  onOpenWizard: () => void;
  onNavigateTab: (tab: TabId) => void;
}

export function DashboardTab({
  locale,
  rtl,
  t,
  status,
  streak,
  bestDays,
  nowMs,
  celebratingMilestone,
  onOpenWizard,
  onNavigateTab,
}: DashboardTabProps) {
  const n = (v: number) => formatNumber(locale, v);
  const windowInfo = getStreakWindow(streak.days);
  const trackNodes = getMilestoneTrackNodes(streak.days);
  const trackFill = getTrackFillRatio(streak.days);

  const tip = polar(R, windowInfo.progress);
  const startPoint = polar(R, 0);
  const valueArc = arcPath(R, windowInfo.progress);

  const permissionsReady = status.accessibilityEnabled && status.deviceAdminEnabled;
  const fullyProtected = permissionsReady && status.protectionActive;
  const pillState = fullyProtected ? 'ok' : !permissionsReady ? 'warn' : 'off';
  const pillLabel = fullyProtected
    ? t.dashboard.protectedPill
    : !permissionsReady
      ? t.dashboard.needsSetupPill
      : t.dashboard.pausedPill;

  const nextLine = windowInfo.beyondMaxMilestone
    ? t.dashboard.beyondNinety
    : windowInfo.reachedMilestone !== null
      ? interpolate(t.dashboard.milestoneReached, { target: n(windowInfo.reachedMilestone) })
      : streak.days === 0
        ? interpolate(t.dashboard.toFirstMilestone, {
            left: n(windowInfo.remainingDays),
          })
        : interpolate(t.dashboard.toMilestone, {
            left: n(windowInfo.remainingDays),
            target: n(windowInfo.windowEnd),
          });

  const lockHint = (() => {
    if (!status.lockEngaged) return t.protectionCard.lockHintNone;
    if (status.lockMode === 'RANDOM_TEXT') {
      return interpolate(t.protectionCard.lockHintRandom, { length: n(status.randomTextLength) });
    }
    if (status.lockMode === 'TIME_LOCK') {
      const rem = getTimeLockRemainingMs(status.lockMode, status.lockUntilEpochMs, nowMs);
      return interpolate(t.protectionCard.lockHintTime, {
        remaining: formatRemainingDuration(locale, rem),
      });
    }
    if (status.lockMode === 'PARTNER_OTP') {
      return t.protectionCard.lockHintPartner;
    }
    if (status.lockMode === 'COOLDOWN') {
      if (status.lockUntilEpochMs > nowMs) {
        const rem = getTimeLockRemainingMs(status.lockMode, status.lockUntilEpochMs, nowMs);
        return interpolate(t.protectionCard.lockHintCooldownCounting, {
          remaining: formatRemainingDuration(locale, rem),
        });
      }
      return t.protectionCard.lockHintCooldownArmed;
    }
    return t.protectionCard.lockHintOther;
  })();

  const majorTickEvery = windowInfo.legSpan >= 30 ? 10 : windowInfo.legSpan >= 16 ? 4 : 7;

  return (
    <main className="ss-main ss-main-dashboard">
      <div className="ss-hero">
        <section
          className="ss-arc"
          aria-label={interpolate(t.dashboard.arcLabel, {
            day: n(streak.days),
            target: n(windowInfo.windowEnd),
          })}
        >
          <svg viewBox="0 0 300 232" aria-hidden="true">
            <defs>
              <linearGradient id="ss-arc-stroke" x1="20" y1="200" x2="170" y2="14" gradientUnits="userSpaceOnUse">
                <stop stopColor="#818CF8" />
                <stop offset="1" stopColor="#38BDF8" />
              </linearGradient>
              <radialGradient id="ss-arc-tip">
                <stop stopColor="#7DD3FC" stopOpacity=".78" />
                <stop offset=".45" stopColor="#38BDF8" stopOpacity=".22" />
                <stop offset="1" stopColor="#38BDF8" stopOpacity="0" />
              </radialGradient>
              <radialGradient id="ss-milestone-burst">
                <stop stopColor="#E0F2FE" stopOpacity=".95" />
                <stop offset=".42" stopColor="#38BDF8" stopOpacity=".45" />
                <stop offset="1" stopColor="#818CF8" stopOpacity="0" />
              </radialGradient>
            </defs>
            {/* Sweep follows reading direction (RTL in fa); center HTML counter never mirrors. */}
            <g transform={rtl ? 'translate(300 0) scale(-1 1)' : undefined}>
              <path d={arcPath(R, 1)} className="ss-arc-track" />
              {Array.from({ length: windowInfo.legSpan + 1 }, (_, i) => {
                const ratio = i / windowInfo.legSpan;
                const a = polar(R - 13, ratio);
                const isMajor = i === 0 || i === windowInfo.legSpan || i % majorTickEvery === 0;
                const b = polar(R - (isMajor ? 21 : 18), ratio);
                const isDone = windowInfo.doneInWindow > 0 && i <= windowInfo.doneInWindow;
                return (
                  <line
                    key={i}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    className={isDone ? 'ss-arc-tick is-done' : 'ss-arc-tick'}
                  />
                );
              })}
              {valueArc ? (
                <path d={valueArc} className="ss-arc-value" stroke="url(#ss-arc-stroke)" />
              ) : null}
              <circle cx={tip.x} cy={tip.y} r="22" fill="url(#ss-arc-tip)" />
              <circle cx={tip.x} cy={tip.y} r="4" fill="#F8FAFC" />

              {celebratingMilestone !== null ? (
                <g key={celebratingMilestone} className="ss-milestone-glow">
                  <circle cx={startPoint.x} cy={startPoint.y} r="28" fill="url(#ss-milestone-burst)" />
                </g>
              ) : null}
            </g>
          </svg>

          <div className="ss-arc-center">
            <span className="ss-arc-count">{n(streak.days)}</span>
            <span className="ss-arc-label">{t.dashboard.streakLabel}</span>
            <span className="ss-arc-timer tabular-nums">
              {interpolate(t.dashboard.timer, {
                hours: n(streak.hours),
                minutes: n(streak.minutes),
              })}
            </span>
          </div>
          <span className="ss-arc-next">{nextLine}</span>
        </section>

        <div className="ss-track">
          <div className="ss-track-line" aria-hidden="true">
            <span style={{ inlineSize: `${trackFill * 100}%` }} />
          </div>
          <ol aria-label={t.dashboard.milestonesLabel}>
            {trackNodes.map((node, index) => (
              <li key={node.day} data-state={node.state}>
                <i aria-hidden="true" />
                <span>
                  {index === trackNodes.length - 1
                    ? interpolate(t.dashboard.dayUnit, { count: n(node.day) })
                    : n(node.day)}
                </span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      <ul className="ss-pills">
        <li>
          <button
            type="button"
            className="ss-pill ss-pill-btn ss-press"
            onClick={() => (permissionsReady ? onNavigateTab('settings') : onOpenWizard())}
          >
            <i className="ss-live-dot" data-state={pillState} aria-hidden="true" />
            <span>{pillLabel}</span>
          </button>
        </li>
        <li>
          <span className="ss-pill">
            <span>{interpolate(t.dashboard.recordPill, { days: n(bestDays) })}</span>
          </span>
        </li>
        <li>
          <button
            type="button"
            className="ss-pill ss-pill-btn ss-press"
            onClick={() => onNavigateTab('stats')}
          >
            <span className="tabular-nums">
              {interpolate(t.dashboard.blockedPill, { count: n(status.blockedAttemptsCount) })}
            </span>
          </button>
        </li>
      </ul>

      <section className="ss-glass ss-protection-card" aria-label={t.protectionCard.title}>
        <ul>
          <li>
            <button
              type="button"
              className="ss-status-row ss-status-btn"
              onClick={onOpenWizard}
            >
              <Accessibility size={18} strokeWidth={1.75} aria-hidden="true" />
              <span className="ss-status-text">
                <span>{t.protectionCard.accessibility}</span>
                <span className="ss-caption">{t.protectionCard.accessibilityHint}</span>
              </span>
              <span
                className="ss-status-badge"
                data-tone={status.accessibilityEnabled ? 'ok' : 'warn'}
              >
                {status.accessibilityEnabled ? (
                  <>
                    <Check size={14} strokeWidth={2.5} aria-hidden="true" />
                    {t.protectionCard.stateOn}
                  </>
                ) : (
                  <>
                    {t.protectionCard.stateSetup}
                    <ChevronRight size={15} strokeWidth={2} className="ss-flip" aria-hidden="true" />
                  </>
                )}
              </span>
            </button>
          </li>

          <li>
            <button
              type="button"
              className="ss-status-row ss-status-btn"
              onClick={onOpenWizard}
            >
              <Smartphone size={18} strokeWidth={1.75} aria-hidden="true" />
              <span className="ss-status-text">
                <span>{t.protectionCard.deviceAdmin}</span>
                <span className="ss-caption">{t.protectionCard.deviceAdminHint}</span>
              </span>
              <span
                className="ss-status-badge"
                data-tone={status.deviceAdminEnabled ? 'ok' : 'warn'}
              >
                {status.deviceAdminEnabled ? (
                  <>
                    <Check size={14} strokeWidth={2.5} aria-hidden="true" />
                    {t.protectionCard.stateOn}
                  </>
                ) : (
                  <>
                    {t.protectionCard.stateSetup}
                    <ChevronRight size={15} strokeWidth={2} className="ss-flip" aria-hidden="true" />
                  </>
                )}
              </span>
            </button>
          </li>

          <li>
            <button
              type="button"
              className="ss-status-row ss-status-btn"
              onClick={() => onNavigateTab('settings')}
            >
              <EyeOff size={18} strokeWidth={1.75} aria-hidden="true" />
              <span className="ss-status-text">
                <span>{t.protectionCard.incognito}</span>
                <span className="ss-caption">{t.protectionCard.incognitoHint}</span>
              </span>
              <span
                className="ss-status-badge"
                data-tone={status.blockIncognito ? 'ok' : 'muted'}
              >
                {status.blockIncognito ? (
                  <>
                    <Check size={14} strokeWidth={2.5} aria-hidden="true" />
                    {t.protectionCard.stateBlocked}
                  </>
                ) : (
                  t.protectionCard.stateOff
                )}
              </span>
            </button>
          </li>

          <li>
            <button
              type="button"
              className="ss-status-row ss-status-btn"
              onClick={() => onNavigateTab('locks')}
            >
              <KeyRound size={18} strokeWidth={1.75} aria-hidden="true" />
              <span className="ss-status-text">
                <span>{t.protectionCard.activeLock}</span>
                <span className="ss-caption">{lockHint}</span>
              </span>
              <span
                className="ss-status-badge"
                data-tone={status.lockEngaged ? 'action' : 'muted'}
              >
                {t.protectionCard.stateManage}
                <ChevronRight size={15} strokeWidth={2} className="ss-flip" aria-hidden="true" />
              </span>
            </button>
          </li>
        </ul>
      </section>
    </main>
  );
}
