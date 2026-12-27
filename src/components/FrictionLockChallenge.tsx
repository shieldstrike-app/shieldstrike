import { useEffect, useId, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import { Check, LockOpen, RefreshCw } from 'lucide-react';
import { formatNumber, interpolate, type Messages } from '@/i18n/format';
import type { AppLocale } from '@/i18n/locales';
import {
  createPromiseChallenge,
  firstMismatch,
  isSingleKeystroke,
  normalizePromiseText,
} from '@/lib/lock-challenge';

const BLOCKED_INPUT = /^insertFrom|^insertReplacementText$|^insertTranspose$/;

const prevent = (event: SyntheticEvent) => event.preventDefault();

export interface FrictionLockChallengeProps {
  locale: AppLocale;
  t: Messages;
  length: number;
  submitLabel: string;
  onVerified: () => void | Promise<void>;
}

interface SentenceSpan {
  readonly index: number;
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/**
 * Mindful Self-Commitment Promise Lock (BlockerHero-inspired, numbered promise rows).
 * Renders curated bilingual self-promises that tick off as typed while strictly blocking
 * paste, drop, context menu, clipboard chips, autocorrect replacement, and spellcheck.
 */
export function FrictionLockChallenge({
  locale,
  t,
  length,
  submitLabel,
  onVerified,
}: FrictionLockChallengeProps) {
  const inputId = useId();
  const msgId = useId();
  const [challenge, setChallenge] = useState(() => createPromiseChallenge(length, locale));
  const [typed, setTyped] = useState('');
  const [pasteTried, setPasteTried] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const guard = (event: InputEvent) => {
      if (BLOCKED_INPUT.test(event.inputType)) {
        event.preventDefault();
        setPasteTried(true);
      }
    };
    input.addEventListener('beforeinput', guard);
    return () => input.removeEventListener('beforeinput', guard);
  }, []);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const atEnd = input.selectionEnd === input.value.length;
    if (atEnd || document.activeElement !== input) {
      input.scrollTop = input.scrollHeight;
    }
  }, [typed]);

  const spans = useMemo<SentenceSpan[]>(() => {
    const result: SentenceSpan[] = [];
    let offset = 0;
    challenge.sentences.forEach((text, index) => {
      const start = offset;
      const end = start + text.length;
      result.push({ index, text, start, end });
      offset = end + 1; // single joining space between sentences
    });
    return result;
  }, [challenge.sentences]);

  const n = (v: number) => formatNumber(locale, v);
  const target = challenge.fullText;
  const total = target.length;
  const wrongAt = firstMismatch(target, typed);
  const complete = typed === target;
  const matched = wrongAt === -1 ? typed.length : wrongAt;
  const isFa = challenge.locale === 'fa';

  const currentSentenceIndex = useMemo(() => {
    const found = spans.findIndex((span) => matched <= span.end);
    return found === -1 ? Math.max(0, spans.length - 1) : found;
  }, [spans, matched]);

  const rejectPaste = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    setPasteTried(true);
  };

  const handleChange = (raw: string) => {
    if (unlocked) return;
    const next = normalizePromiseText(raw).replace(/^\s+/, '').slice(0, total);
    // Allow up to 2 inserted chars for normal IME letter+space commit, block paste/suggestion dumps.
    if (!isSingleKeystroke(typed, next, 2)) {
      setPasteTried(true);
      return;
    }
    setPasteTried(false);
    setTyped(next);
  };

  const handleRegenerate = () => {
    setChallenge(createPromiseChallenge(length, locale));
    setTyped('');
    setPasteTried(false);
    setUnlocked(false);
  };

  const handleSubmit = async () => {
    if (!complete || unlocked) return;
    setUnlocked(true);
    await onVerified();
  };

  const wrongChar = wrongAt !== -1 ? typed.charAt(wrongAt) : '';
  const wrongKeyboard =
    wrongAt !== -1 &&
    (isFa ? /[A-Za-z]/.test(wrongChar) : /[\u0600-\u06FF]/.test(wrongChar));

  const message = pasteTried
    ? t.locks.pasteBlocked
    : wrongAt !== -1
      ? wrongKeyboard
        ? t.locks.wrongKeyboard
        : interpolate(t.locks.mismatch, { pos: n(wrongAt + 1) })
      : complete
        ? t.locks.ready
        : interpolate(t.locks.remaining, { left: n(total - typed.length) });
  const tone = pasteTried || wrongAt !== -1 ? 'error' : complete ? 'ok' : 'idle';

  return (
    <div className="ss-stack-md">
      <div className="ss-row-between" style={{ alignItems: 'center' }}>
        <p className="ss-caption">{t.locks.intro}</p>
        <button
          type="button"
          className="ss-btn-secondary ss-btn-compact ss-press"
          onClick={handleRegenerate}
        >
          <RefreshCw size={14} aria-hidden="true" />
          <span>{t.locks.newString}</span>
        </button>
      </div>

      <section className="ss-glass ss-lock-card">
        <div
          dir={isFa ? 'rtl' : 'ltr'}
          role="group"
          aria-label={t.locks.challengeLabel}
          className="ss-promise-list"
          onCopy={prevent}
          onCut={prevent}
          onContextMenu={prevent}
          onDragStart={prevent}
        >
          {spans.map((span) => {
            const rowComplete =
              typed.length >= span.end &&
              typed.slice(span.start, span.end) === span.text &&
              (wrongAt === -1 || wrongAt >= span.end);
            const isCurrent = span.index === currentSentenceIndex && !complete;

            const doneCount = Math.max(0, Math.min(span.text.length, matched - span.start));
            const hasErrorHere = wrongAt >= span.start && wrongAt < span.end;
            const okPart = span.text.slice(0, doneCount);
            const badChar = hasErrorHere ? span.text.charAt(wrongAt - span.start) : '';
            const nextOffset = hasErrorHere ? wrongAt - span.start + 1 : doneCount;
            const showNextHighlight =
              !hasErrorHere &&
              wrongAt === -1 &&
              matched >= span.start &&
              matched < span.end;
            const nextChar = showNextHighlight ? span.text.charAt(doneCount) : '';
            const restPart = span.text.slice(
              showNextHighlight ? doneCount + 1 : nextOffset,
            );

            const needsJoinSpace =
              span.index < spans.length - 1 &&
              wrongAt === -1 &&
              matched === span.end;

            return (
              <div
                key={span.index}
                className="ss-promise-row"
                data-current={isCurrent || undefined}
                data-done={rowComplete || undefined}
              >
                <span className="ss-promise-no" aria-hidden="true">
                  {rowComplete ? <Check size={13} strokeWidth={3} /> : n(span.index + 1)}
                </span>
                <p className="ss-promise-text">
                  {okPart ? <span className="ss-promise-ok">{okPart}</span> : null}
                  {badChar ? <span className="ss-promise-bad">{badChar}</span> : null}
                  {nextChar ? <span className="ss-promise-next">{nextChar}</span> : null}
                  {restPart ? <span>{restPart}</span> : null}
                  {needsJoinSpace ? <span className="ss-promise-space" aria-hidden="true">␣</span> : null}
                </p>
              </div>
            );
          })}
        </div>

        <div className="ss-lock-progress tabular-nums">
          <div
            role="progressbar"
            aria-label={t.locks.challengeLabel}
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={matched}
          >
            <span style={{ transform: `scaleX(${total > 0 ? matched / total : 0})` }} />
          </div>
          <span>{interpolate(t.locks.progress, { done: n(matched), total: n(total) })}</span>
        </div>
      </section>

      <div className="ss-field">
        <label htmlFor={inputId}>{t.locks.inputLabel}</label>
        <textarea
          id={inputId}
          ref={inputRef}
          dir={isFa ? 'rtl' : 'ltr'}
          rows={3}
          className="ss-textarea ss-textarea-promise"
          value={typed}
          readOnly={unlocked}
          data-tone={tone}
          aria-invalid={tone === 'error'}
          aria-describedby={msgId}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="sentences"
          spellCheck={false}
          enterKeyHint="done"
          data-gramm="false"
          onChange={(event) => handleChange(event.target.value)}
          onPaste={rejectPaste}
          onDrop={rejectPaste}
          onDragOver={prevent}
          onCopy={prevent}
          onCut={prevent}
          onContextMenu={prevent}
        />
        <p
          id={msgId}
          className="ss-field-msg tabular-nums"
          data-tone={tone}
          role={tone === 'error' ? 'alert' : undefined}
        >
          {message}
        </p>
      </div>

      <button
        type="button"
        className="ss-btn-primary ss-press"
        disabled={!complete}
        data-done={unlocked || undefined}
        onClick={() => void handleSubmit()}
      >
        {unlocked ? <LockOpen size={18} strokeWidth={2} aria-hidden="true" /> : null}
        <span>{unlocked ? t.locks.unlocked : submitLabel}</span>
      </button>
    </div>
  );
}
