import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Activity, Check, Plus, X } from 'lucide-react';
import {
  formatNumber,
  formatShortIsoDate,
  interpolate,
  type Messages,
} from '@/i18n/format';
import type { AppLocale } from '@/i18n/locales';
import { pushBackOverlay } from '@/lib/android-back';
import type { StabilityEntry } from '@/lib/app-storage';
import {
  HALT_TRIGGERS,
  aggregateHighRiskWindows,
  type HaltEntry,
  type HaltEntryKind,
  type HaltTrigger,
} from '@/lib/halt';
import { formatIsoLocalDate } from '@/lib/streak';
import { useScrub } from '@/lib/use-scrub';
import type { DailyBlockedCount } from '@/plugins/blocker-core';

const VIEW_W = 300;
const VIEW_H = 56;
const CHECK_IN_SCORES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

interface CurvePoint {
  x: number;
  y: number;
}

function buildCurvePoints(entries: readonly StabilityEntry[]): CurvePoint[] {
  if (entries.length < 2) return [];
  const last = entries.length - 1;
  return entries.map((entry, i) => ({
    x: (i / last) * VIEW_W,
    y: VIEW_H - 6 - ((entry.score - 1) / 9) * (VIEW_H - 12),
  }));
}

/** Monotone Hermite tangent prevents overshoot at local peaks and valleys. */
function monotoneTangent(points: readonly CurvePoint[], i: number): number {
  const a = points[i - 1];
  const b = points[i];
  const c = points[i + 1];
  if (!a || !b || !c) return 0;
  const before = (b.y - a.y) / (b.x - a.x);
  const after = (c.y - b.y) / (c.x - b.x);
  return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
}

function buildMonotonePath(points: readonly CurvePoint[]): string {
  return points.reduce((path, point, i) => {
    const prev = points[i - 1];
    if (!prev) return `M${point.x.toFixed(2)} ${point.y.toFixed(2)}`;
    const third = (point.x - prev.x) / 3;
    const c1x = prev.x + third;
    const c1y = prev.y + monotoneTangent(points, i - 1) * third;
    const c2x = point.x - third;
    const c2y = point.y - monotoneTangent(points, i) * third;
    return `${path}C${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`;
  }, '');
}

export interface StatsTabProps {
  locale: AppLocale;
  rtl: boolean;
  t: Messages;
  dailyBlockedCounts: readonly DailyBlockedCount[];
  stabilityLog: readonly StabilityEntry[];
  haltLogs: readonly HaltEntry[];
  onLogStability: (score: number) => void;
  onLogHalt: (trigger: HaltTrigger, kind: HaltEntryKind) => void;
}

export function StatsTab({
  locale,
  rtl,
  t,
  dailyBlockedCounts,
  stabilityLog,
  haltLogs,
  onLogStability,
  onLogHalt,
}: StatsTabProps) {
  const [haltSheetOpen, setHaltSheetOpen] = useState(false);
  const [selectedTrigger, setSelectedTrigger] = useState<HaltTrigger | null>(null);
  const [justLoggedHalt, setJustLoggedHalt] = useState(false);

  const n = (v: number) => formatNumber(locale, v);
  const todayIso = formatIsoLocalDate();

  useEffect(() => {
    if (!haltSheetOpen) return;
    const unregister = pushBackOverlay(() => {
      setHaltSheetOpen(false);
      setSelectedTrigger(null);
      return true;
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHaltSheetOpen(false);
        setSelectedTrigger(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unregister();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [haltSheetOpen]);

  // 28-day blocked strip
  const daysCount = Math.max(1, dailyBlockedCounts.length);
  const blockedScrub = useScrub(daysCount, rtl);
  const totalBlocked28 = dailyBlockedCounts.reduce((acc, item) => acc + item.count, 0);
  const maxDailyBlocked = Math.max(1, ...dailyBlockedCounts.map((item) => item.count));
  const selectedDay = dailyBlockedCounts[blockedScrub.index];
  const selectedDayLabel = selectedDay
    ? selectedDay.date === todayIso
      ? t.stats.today
      : formatShortIsoDate(locale, selectedDay.date)
    : t.stats.blockedWindow;
  const selectedDayValue = selectedDay
    ? interpolate(t.stats.blockedCount, { count: n(selectedDay.count) })
    : interpolate(t.stats.blockedCount, { count: n(0) });

  // Steadiness trend (last 14 real entries, zero sample data)
  const recentStability = stabilityLog.slice(-14);
  const trendScrub = useScrub(Math.max(1, recentStability.length), rtl);
  const curvePoints = buildCurvePoints(recentStability);
  const curvePath = buildMonotonePath(curvePoints);
  const activeEntry = recentStability[trendScrub.index];
  const activePoint = curvePoints[trendScrub.index] ?? { x: VIEW_W / 2, y: VIEW_H / 2 };
  const todayEntry = stabilityLog.find((entry) => entry.date === todayIso);

  const activeEntryWhen = activeEntry
    ? activeEntry.date === todayIso
      ? t.stats.today
      : formatShortIsoDate(locale, activeEntry.date)
    : '';
  const activeEntryLevel = activeEntry
    ? interpolate(t.stats.level, { score: n(activeEntry.score) })
    : '';

  // HALT Time-of-Day High-Risk Windows (100% real local logs)
  const riskSummary = useMemo(() => aggregateHighRiskWindows(haltLogs), [haltLogs]);
  const riskScrub = useScrub(riskSummary.buckets.length, rtl);
  const maxBucketCount = Math.max(1, ...riskSummary.buckets.map((b) => b.count));
  const activeBucket = riskSummary.buckets[riskScrub.index] ?? riskSummary.buckets[0]!;

  const handleCompleteHaltLog = (kind: HaltEntryKind) => {
    if (!selectedTrigger) return;
    onLogHalt(selectedTrigger, kind);
    setHaltSheetOpen(false);
    setSelectedTrigger(null);
    setJustLoggedHalt(true);
    window.setTimeout(() => setJustLoggedHalt(false), 1800);
  };

  return (
    <main className="ss-main ss-main-scroll">
      {/* 28-Day Blocked Strip */}
      <section className="ss-glass ss-card-pad ss-stack-sm">
        <div className="ss-row-between" style={{ alignItems: 'baseline' }}>
          <div>
            <h2 className="ss-h2">{t.stats.blockedTitle}</h2>
            <span className="ss-caption">
              {blockedScrub.scrubbing ? selectedDayLabel : t.stats.blockedWindow}
            </span>
          </div>
          <span className="tabular-nums" style={{ fontSize: '15px', fontWeight: 600 }}>
            {blockedScrub.scrubbing
              ? selectedDayValue
              : interpolate(t.stats.blockedCount, { count: n(totalBlocked28) })}
          </span>
        </div>

        <div
          className="ss-bars"
          role="slider"
          tabIndex={0}
          aria-label={`${t.stats.blockedTitle}, ${t.stats.blockedWindow}`}
          aria-valuemin={0}
          aria-valuemax={Math.max(0, dailyBlockedCounts.length - 1)}
          aria-valuenow={blockedScrub.index}
          aria-valuetext={`${selectedDayLabel}: ${selectedDayValue}`}
          {...blockedScrub.handlers}
        >
          {dailyBlockedCounts.map((item, i) => {
            const heightPx =
              item.count === 0
                ? 4
                : Math.max(10, Math.round(6 + (item.count / maxDailyBlocked) * 52));
            return (
              <i
                key={item.date}
                data-hit={item.count > 0 || undefined}
                data-active={(blockedScrub.scrubbing && i === blockedScrub.index) || undefined}
                style={{ blockSize: `${heightPx}px` }}
              />
            );
          })}
        </div>

        {totalBlocked28 === 0 ? (
          <p className="ss-caption">{t.stats.blockedZeroHint}</p>
        ) : null}
      </section>

      {/* HALT & High-Risk Time-of-Day Windows */}
      <section className="ss-glass ss-card-pad ss-stack-md">
        <div className="ss-row-between" style={{ alignItems: 'center' }}>
          <div style={{ display: 'grid', gap: '2px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
              <Activity size={17} style={{ color: '#fb7185' }} aria-hidden="true" />
              <h2 className="ss-h2">{t.stats.haltTitle}</h2>
            </div>
            <p className="ss-caption">{t.stats.haltSubtitle}</p>
          </div>
          <button
            type="button"
            className="ss-btn-secondary ss-btn-compact ss-press"
            onClick={() => {
              setSelectedTrigger(null);
              setHaltSheetOpen(true);
            }}
          >
            {justLoggedHalt ? (
              <>
                <Check size={15} aria-hidden="true" />
                <span>{t.stats.haltSaved}</span>
              </>
            ) : (
              <>
                <Plus size={15} aria-hidden="true" />
                <span>{t.stats.haltLogButton}</span>
              </>
            )}
          </button>
        </div>

        {riskSummary.totalCount === 0 ? (
          <p className="ss-caption">{t.stats.haltEmpty}</p>
        ) : (
          <>
            <p className="ss-caption tabular-nums" style={{ color: '#cbd5e1' }}>
              {riskScrub.scrubbing
                ? interpolate(t.stats.haltWindowReadout, {
                    window: activeBucket.label,
                    count: n(activeBucket.count),
                    urges: n(activeBucket.urgeCount),
                    relapses: n(activeBucket.relapseCount),
                  })
                : riskSummary.peakBucket && riskSummary.topTrigger
                  ? interpolate(t.stats.haltPeakSummary, {
                      window: riskSummary.peakBucket.label,
                      trigger: t.stats.haltTriggers[riskSummary.topTrigger],
                    })
                  : ''}
            </p>

            <div
              className="ss-risk-bars"
              role="slider"
              tabIndex={0}
              aria-label={t.stats.haltTitle}
              aria-valuemin={0}
              aria-valuemax={riskSummary.buckets.length - 1}
              aria-valuenow={riskScrub.index}
              aria-valuetext={interpolate(t.stats.haltWindowReadout, {
                window: activeBucket.label,
                count: n(activeBucket.count),
                urges: n(activeBucket.urgeCount),
                relapses: n(activeBucket.relapseCount),
              })}
              {...riskScrub.handlers}
            >
              {riskSummary.buckets.map((bucket, idx) => {
                const heightPx =
                  bucket.count === 0
                    ? 4
                    : Math.max(10, Math.round((bucket.count / maxBucketCount) * 52));
                const isPeak = riskSummary.peakBucket?.index === bucket.index && bucket.count > 0;
                return (
                  <div key={bucket.label} className="ss-risk-col">
                    <div className="ss-risk-track">
                      <span
                        className="ss-risk-bar"
                        data-peak={isPeak ? 'true' : undefined}
                        data-active={riskScrub.scrubbing && idx === riskScrub.index ? 'true' : undefined}
                        style={{ blockSize: `${heightPx}px` }}
                      />
                    </div>
                    <bdi className="ss-risk-label tabular-nums ltr-token" dir="ltr">
                      {bucket.label}
                    </bdi>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Steadiness Trend + Quick Daily Check-in + Approved Wave Note */}
      <section className="ss-glass ss-card-pad ss-stack-md">
        <div className="ss-row-between">
          <div>
            <h2 className="ss-h2">{t.stats.steadinessTitle}</h2>
            <p className="ss-caption">{t.stats.steadinessSubtitle}</p>
          </div>
          {activeEntry ? (
            <div className="ss-readout tabular-nums" aria-hidden="true">
              <b>{activeEntryLevel}</b>
              <span className="ss-caption">{activeEntryWhen}</span>
            </div>
          ) : null}
        </div>

        {/* 1-tap Daily Stability Check-in */}
        <div className="ss-stack-sm">
          <span className="ss-caption">
            {todayEntry
              ? interpolate(t.stats.checkInSaved, { score: n(todayEntry.score) })
              : t.stats.checkInPrompt}
          </span>
          <div className="ss-score-grid" role="group" aria-label={t.stats.checkInPrompt}>
            {CHECK_IN_SCORES.map((score) => (
              <button
                key={score}
                type="button"
                className="ss-score-btn ss-press"
                aria-pressed={todayEntry?.score === score}
                onClick={() => onLogStability(score)}
              >
                {n(score)}
              </button>
            ))}
          </div>
        </div>

        {/* Trend Curve or Honest Empty/Single-Entry State */}
        {recentStability.length === 0 ? (
          <p className="ss-caption">{t.stats.trendEmpty}</p>
        ) : recentStability.length === 1 ? (
          <p className="ss-caption">{t.stats.trendSingle}</p>
        ) : (
          <div
            className="ss-spark"
            role="slider"
            tabIndex={0}
            aria-label={t.stats.steadinessSubtitle}
            aria-valuemin={0}
            aria-valuemax={recentStability.length - 1}
            aria-valuenow={trendScrub.index}
            aria-valuetext={`${activeEntryWhen}${rtl ? '، ' : ', '}${activeEntryLevel}`}
            {...trendScrub.handlers}
          >
            <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id="ss-spark-stroke" x1="0" x2={VIEW_W} y1="0" y2="0" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#818CF8" stopOpacity=".55" />
                  <stop offset="1" stopColor="#38BDF8" />
                </linearGradient>
                <linearGradient id="ss-spark-fill" x1="0" x2="0" y1="0" y2="1">
                  <stop stopColor="#38BDF8" stopOpacity=".16" />
                  <stop offset="1" stopColor="#38BDF8" stopOpacity="0" />
                </linearGradient>
              </defs>
              <g transform={rtl ? `translate(${VIEW_W} 0) scale(-1 1)` : undefined}>
                <path d={`${curvePath}L${VIEW_W} ${VIEW_H}L0 ${VIEW_H}Z`} fill="url(#ss-spark-fill)" />
                <path d={curvePath} className="ss-spark-line" stroke="url(#ss-spark-stroke)" />
              </g>
            </svg>
            <span
              className="ss-spark-dot"
              data-active={trendScrub.scrubbing || undefined}
              style={{
                insetInlineStart: `${(activePoint.x / VIEW_W) * 100}%`,
                insetBlockStart: `${(activePoint.y / VIEW_H) * 100}%`,
              }}
            />
          </div>
        )}

        <p className="ss-note">
          <strong>{t.stats.waveNoteTitle}</strong>
          {t.stats.waveNoteBody}
        </p>
      </section>

      {/* 2-Tap HALT & Trigger Log Modal */}
      {haltSheetOpen
        ? createPortal(
            <div
              className="ss-dialog-backdrop"
              role="dialog"
              aria-modal="true"
              aria-labelledby="ss-halt-dialog-title"
              onClick={(event) => {
                if (event.target === event.currentTarget) {
                  setHaltSheetOpen(false);
                  setSelectedTrigger(null);
                }
              }}
            >
              <div className="ss-dialog ss-stack-md">
                <div className="ss-row-between" style={{ alignItems: 'center' }}>
                  <h2 id="ss-halt-dialog-title" className="ss-h2" style={{ fontSize: '16px' }}>
                    {t.stats.haltTitle}
                  </h2>
                  <button
                    type="button"
                    className="ss-icon-btn ss-press"
                    aria-label={t.app.close}
                    onClick={() => {
                      setHaltSheetOpen(false);
                      setSelectedTrigger(null);
                    }}
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>

                <div className="ss-stack-sm">
                  <span className="ss-caption">{t.stats.haltStep1}</span>
                  <div className="ss-chip-row" role="group" aria-label={t.stats.haltStep1}>
                    {HALT_TRIGGERS.map((trigger) => (
                      <button
                        key={trigger}
                        type="button"
                        className="ss-chip ss-press"
                        aria-pressed={selectedTrigger === trigger}
                        onClick={() => setSelectedTrigger(trigger)}
                      >
                        {t.stats.haltTriggers[trigger]}
                      </button>
                    ))}
                  </div>
                </div>

                {selectedTrigger ? (
                  <div className="ss-stack-sm">
                    <span className="ss-caption">{t.stats.haltStep2}</span>
                    <button
                      type="button"
                      className="ss-btn-primary ss-press"
                      onClick={() => handleCompleteHaltLog('urge')}
                    >
                      {t.stats.haltKindUrge}
                    </button>
                    <button
                      type="button"
                      className="ss-btn-danger-outline ss-press"
                      style={{ inlineSize: '100%' }}
                      onClick={() => handleCompleteHaltLog('relapse')}
                    >
                      {t.stats.haltKindRelapse}
                    </button>
                  </div>
                ) : null}
              </div>
            </div>,
            document.body,
          )
        : null}
    </main>
  );
}
