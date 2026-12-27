import { useEffect } from 'react';
import { BookOpen, CheckCircle2, X } from 'lucide-react';
import { formatNumber, interpolate, type Messages } from '@/i18n/format';
import type { AppLocale } from '@/i18n/locales';
import { pushBackOverlay } from '@/lib/android-back';
import type { MicroLesson } from '@/lib/offline-lessons';

export interface MicroLessonModalProps {
  locale: AppLocale;
  t: Messages;
  lesson: MicroLesson;
  onClose: () => void;
}

export function MicroLessonModal({ locale, t, lesson, onClose }: MicroLessonModalProps) {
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
      aria-labelledby="ss-lesson-title"
    >
      <header className="ss-header">
        <h1 id="ss-lesson-title" className="ss-header-title">
          {t.lesson.modalTitle}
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
        <article className="ss-glass ss-card-pad ss-stack-md">
          <div className="ss-row-between" style={{ alignItems: 'center' }}>
            <span className="ss-status-badge" data-tone="action">
              <BookOpen size={15} aria-hidden="true" />
              {interpolate(t.lesson.dayBadge, { day: formatNumber(locale, lesson.day) })}
            </span>
            <span className="ss-caption">
              <bdi className="ltr-token" dir="ltr">
                {lesson.cohort}
              </bdi>
            </span>
          </div>

          <h2 style={{ fontSize: '18px', fontWeight: 700, lineHeight: 1.5 }}>{lesson.title}</h2>
          <p style={{ fontSize: '15px', lineHeight: 1.8, color: '#cbd5e1' }}>{lesson.body}</p>

          <div className="ss-lesson-action ss-stack-sm">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#2dd4bf' }}>
              <CheckCircle2 size={16} aria-hidden="true" />
              <strong style={{ fontSize: '13.5px' }}>{t.lesson.actionTitle}</strong>
            </div>
            <p style={{ fontSize: '14px', lineHeight: 1.7, color: '#f8fafc' }}>{lesson.action}</p>
          </div>
        </article>

        <button type="button" className="ss-btn-primary ss-press" onClick={onClose}>
          {t.app.done}
        </button>
      </div>
    </div>
  );
}
