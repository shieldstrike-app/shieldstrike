import { useEffect, useState } from 'react';
import { Check, Pause, Play, RotateCcw, X } from 'lucide-react';
import { formatNumber, interpolate, type Messages } from '@/i18n/format';
import type { AppLocale } from '@/i18n/locales';
import { pushBackOverlay } from '@/lib/android-back';

const BREATH_PHASES = ['inhale', 'hold', 'exhale', 'rest'] as const;
const PHASE_SECONDS = 4;
const URGE_TIMER_SECONDS = 180;

export interface PanicProtocolViewProps {
  locale: AppLocale;
  t: Messages;
  manifesto: string;
  onSaveManifesto: (next: string) => void;
  onClose: () => void;
}

export function PanicProtocolView({
  locale,
  t,
  manifesto,
  onSaveManifesto,
  onClose,
}: PanicProtocolViewProps) {
  const [breathingActive, setBreathingActive] = useState(true);
  const [breathTick, setBreathTick] = useState(0);

  const [timerRunning, setTimerRunning] = useState(true);
  const [secondsLeft, setSecondsLeft] = useState(URGE_TIMER_SECONDS);

  const [editingManifesto, setEditingManifesto] = useState(false);
  const [draftManifesto, setDraftManifesto] = useState(manifesto);
  const [savedFeedback, setSavedFeedback] = useState(false);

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

  useEffect(() => {
    if (!breathingActive) return;
    const id = window.setInterval(() => {
      setBreathTick((tick) => tick + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [breathingActive]);

  useEffect(() => {
    if (!timerRunning || secondsLeft <= 0) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning, secondsLeft]);

  const phaseIndex = Math.floor(breathTick / PHASE_SECONDS) % BREATH_PHASES.length;
  const phase = BREATH_PHASES[phaseIndex] ?? 'inhale';
  const phaseRemaining = PHASE_SECONDS - (breathTick % PHASE_SECONDS);

  const phaseLabel =
    phase === 'inhale'
      ? t.panic.phaseInhale
      : phase === 'hold'
        ? t.panic.phaseHold
        : phase === 'exhale'
          ? t.panic.phaseExhale
          : t.panic.phaseRest;

  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;
  const timerProgress = 1 - secondsLeft / URGE_TIMER_SECONDS;

  const handleSaveManifesto = () => {
    onSaveManifesto(draftManifesto.trim());
    setEditingManifesto(false);
    setSavedFeedback(true);
    window.setTimeout(() => setSavedFeedback(false), 1800);
  };

  return (
    <div
      className="ss-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ss-panic-title"
    >
      <header className="ss-header">
        <h1 id="ss-panic-title" className="ss-header-title">
          {t.panic.title}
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
        <p className="ss-caption">{t.panic.subtitle}</p>

        {/* 4-4-4-4 Box Breathing Ring */}
        <section className="ss-glass ss-card-pad ss-stack-md">
          <div className="ss-row-between" style={{ alignItems: 'center' }}>
            <h2 className="ss-h2">{t.panic.breathingTitle}</h2>
            <button
              type="button"
              className="ss-btn-secondary ss-btn-compact ss-press"
              onClick={() => setBreathingActive((active) => !active)}
            >
              {breathingActive ? (
                <>
                  <Pause size={14} aria-hidden="true" />
                  <span>{t.panic.breathingPause}</span>
                </>
              ) : (
                <>
                  <Play size={14} aria-hidden="true" />
                  <span>{t.panic.breathingResume}</span>
                </>
              )}
            </button>
          </div>

          <div className="ss-breath-stage" aria-live="polite">
            <div className="ss-breath-ring" data-phase={phase} aria-hidden="true" />
            <div className="ss-breath-readout">
              <span className="ss-breath-phase">{phaseLabel}</span>
              <span className="ss-breath-count tabular-nums">
                {formatNumber(locale, phaseRemaining)}
              </span>
            </div>
          </div>
        </section>

        {/* 3-Minute Urge Surfing Timer */}
        <section className="ss-glass ss-card-pad ss-stack-md">
          <div className="ss-row-between" style={{ alignItems: 'center' }}>
            <h2 className="ss-h2">{t.panic.timerTitle}</h2>
            <bdi
              className="ltr-token tabular-nums"
              dir="ltr"
              style={{ fontSize: '20px', fontWeight: 700, color: secondsLeft === 0 ? '#2dd4bf' : '#f8fafc' }}
            >
              {formatNumber(locale, mins, 2)}:{formatNumber(locale, secs, 2)}
            </bdi>
          </div>

          <div
            className="ss-timer-bar"
            role="progressbar"
            aria-label={t.panic.timerTitle}
            aria-valuemin={0}
            aria-valuemax={URGE_TIMER_SECONDS}
            aria-valuenow={URGE_TIMER_SECONDS - secondsLeft}
          >
            <span style={{ transform: `scaleX(${timerProgress})` }} />
          </div>

          {secondsLeft === 0 ? (
            <p className="ss-caption" style={{ color: '#2dd4bf', fontWeight: 600 }}>
              {t.panic.timerDone}
            </p>
          ) : null}

          <div className="ss-btn-row">
            <button
              type="button"
              className="ss-btn-secondary ss-press"
              onClick={() => {
                if (secondsLeft === 0) setSecondsLeft(URGE_TIMER_SECONDS);
                setTimerRunning((run) => !run);
              }}
            >
              {timerRunning && secondsLeft > 0 ? (
                <>
                  <Pause size={16} aria-hidden="true" />
                  <span>{t.panic.timerPause}</span>
                </>
              ) : (
                <>
                  <Play size={16} aria-hidden="true" />
                  <span>{t.panic.timerStart}</span>
                </>
              )}
            </button>
            <button
              type="button"
              className="ss-btn-secondary ss-press"
              onClick={() => {
                setSecondsLeft(URGE_TIMER_SECONDS);
                setTimerRunning(true);
              }}
            >
              <RotateCcw size={16} aria-hidden="true" />
              <span>{t.panic.timerReset}</span>
            </button>
          </div>
        </section>

        {/* Editable Personal Manifesto ("Why I Started") */}
        <section className="ss-glass ss-card-pad ss-stack-sm">
          <div className="ss-row-between" style={{ alignItems: 'center' }}>
            <h2 className="ss-h2">{t.panic.manifestoTitle}</h2>
            {!editingManifesto ? (
              <button
                type="button"
                className="ss-btn-secondary ss-btn-compact ss-press"
                onClick={() => {
                  setDraftManifesto(manifesto);
                  setEditingManifesto(true);
                }}
              >
                {savedFeedback ? (
                  <>
                    <Check size={14} aria-hidden="true" />
                    <span>{t.app.saved}</span>
                  </>
                ) : (
                  <span>{t.app.edit}</span>
                )}
              </button>
            ) : null}
          </div>

          {editingManifesto ? (
            <div className="ss-stack-sm">
              <textarea
                rows={4}
                className="ss-textarea"
                value={draftManifesto}
                placeholder={t.panic.manifestoPlaceholder}
                aria-label={t.panic.manifestoTitle}
                onChange={(event) => setDraftManifesto(event.target.value)}
              />
              <div className="ss-btn-row">
                <button
                  type="button"
                  className="ss-btn-primary ss-press"
                  onClick={handleSaveManifesto}
                >
                  {t.app.save}
                </button>
                <button
                  type="button"
                  className="ss-btn-secondary ss-press"
                  onClick={() => {
                    setDraftManifesto(manifesto);
                    setEditingManifesto(false);
                  }}
                >
                  {t.app.cancel}
                </button>
              </div>
            </div>
          ) : manifesto.trim().length > 0 ? (
            <p style={{ fontSize: '14.5px', color: '#e2e8f0', whiteSpace: 'pre-wrap' }}>
              {manifesto}
            </p>
          ) : (
            <p className="ss-caption">{t.panic.manifestoEmpty}</p>
          )}
        </section>

        <span className="ss-caption" style={{ textAlign: 'center' }}>
          {interpolate(t.panic.secondsUnit, { seconds: formatNumber(locale, PHASE_SECONDS) })} • 4-4-4-4
        </span>
      </div>
    </div>
  );
}
