import { useRef, useState, type PointerEvent } from 'react';
import { ChartNoAxesColumn, Globe, House, Lock, SlidersHorizontal } from 'lucide-react';
import type { AppLocale } from '@/i18n/locales';
import type { Messages } from '@/i18n/format';

export type TabId = 'dashboard' | 'locks' | 'stats' | 'settings';

export function ShieldMark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" aria-hidden="true">
      <defs>
        <linearGradient id="ss-brand-mark" x1="4" y1="3" x2="24" y2="25" gradientUnits="userSpaceOnUse">
          <stop stopColor="#38BDF8" />
          <stop offset="1" stopColor="#818CF8" />
        </linearGradient>
      </defs>
      <path
        d="M13.2 2.6 5 5.7a1.6 1.6 0 0 0-1 1.5v6.3c0 3 1.1 5.6 2.9 7.7L17.6 4.3l-3.2-1.7a1.7 1.7 0 0 0-1.2 0Z"
        fill="url(#ss-brand-mark)"
      />
      <path
        d="M20.2 5.3 9 23.1c1.3 1.1 2.8 1.9 4.4 2.4.4.1.8.1 1.2 0C20.3 23.7 24 19.3 24 13.5V7.2a1.6 1.6 0 0 0-1-1.5l-2.8-.4Z"
        fill="url(#ss-brand-mark)"
        opacity=".5"
      />
    </svg>
  );
}

export function AppHeader({
  locale,
  t,
  title,
  showBrandMark,
  onToggleLocale,
}: {
  locale: AppLocale;
  t: Messages;
  title?: string;
  showBrandMark?: boolean;
  onToggleLocale: () => void;
}) {
  return (
    <header className="ss-header">
      {showBrandMark ? <ShieldMark /> : null}
      <h1 className="ss-header-title">{title ?? t.app.name}</h1>
      <button
        type="button"
        className="ss-locale-pill ss-press"
        onClick={onToggleLocale}
      >
        <Globe size={18} strokeWidth={1.75} aria-hidden="true" />
        <span className="sr-only">{t.app.switchLocale} </span>
        <bdi className="ltr-token" dir="ltr">
          {locale === 'fa' ? 'EN' : 'FA'}
        </bdi>
      </button>
    </header>
  );
}

const SCRUB_START_PX = 10;

function triggerLightHaptic() {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(8);
    } catch {
      // Vibration unsupported or blocked by WebView policy.
    }
  }
}

/**
 * Teamoverse-inspired floating glass dock: tap a tab or slide a thumb across the shelf
 * and lift to choose. Lens tracks RTL/LTR direction and hides during keyboard/full-focus flows.
 */
export function FloatingDock({
  activeTab,
  rtl,
  t,
  hidden,
  onSelectTab,
}: {
  activeTab: TabId;
  rtl: boolean;
  t: Messages;
  hidden: boolean;
  onSelectTab: (tab: TabId) => void;
}) {
  const items: ReadonlyArray<{ id: TabId; label: string; Icon: typeof House }> = [
    { id: 'dashboard', label: t.tabs.dashboard, Icon: House },
    { id: 'locks', label: t.tabs.locks, Icon: Lock },
    { id: 'stats', label: t.tabs.stats, Icon: ChartNoAxesColumn },
    { id: 'settings', label: t.tabs.settings, Icon: SlidersHorizontal },
  ];

  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.id === activeTab),
  );
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const gesture = useRef({ startX: 0, startY: 0, down: false, scrubbed: false });

  if (hidden) {
    return null;
  }

  const lensIndex = previewIndex ?? activeIndex;

  const indexAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return activeIndex;
    const ratio = (event.clientX - box.left) / box.width;
    const along = rtl ? 1 - ratio : ratio;
    return Math.min(items.length - 1, Math.max(0, Math.floor(along * items.length)));
  };

  const commitTab = (tab: TabId) => {
    if (tab !== activeTab) {
      triggerLightHaptic();
      onSelectTab(tab);
    }
  };

  const handleMove = (event: PointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g.down) return;
    if (!g.scrubbed) {
      const dx = Math.abs(event.clientX - g.startX);
      if (dx < SCRUB_START_PX || dx < Math.abs(event.clientY - g.startY)) return;
      g.scrubbed = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const hovered = indexAt(event);
    if (hovered !== previewIndex) {
      triggerLightHaptic();
      setPreviewIndex(hovered);
    }
  };

  const finish = (event: PointerEvent<HTMLElement>, commit: boolean) => {
    const g = gesture.current;
    g.down = false;
    if (!g.scrubbed) return;
    const target = items[indexAt(event)]?.id;
    if (commit && target) {
      commitTab(target);
    }
    setPreviewIndex(null);
  };

  return (
    <nav
      className="ss-tabs"
      aria-label={t.tabs.ariaLabel}
      onPointerDown={(event) => {
        gesture.current = {
          startX: event.clientX,
          startY: event.clientY,
          down: true,
          scrubbed: false,
        };
      }}
      onPointerMove={handleMove}
      onPointerUp={(event) => finish(event, true)}
      onPointerCancel={(event) => finish(event, false)}
      onPointerLeave={() => {
        if (!gesture.current.scrubbed) gesture.current.down = false;
      }}
    >
      <span
        className="ss-lens"
        data-scrubbing={previewIndex !== null || undefined}
        style={{ transform: `translateX(calc(${rtl ? -lensIndex : lensIndex} * (100% + 4px)))` }}
        aria-hidden="true"
      />
      {items.map(({ id, label, Icon }, i) => (
        <button
          key={id}
          type="button"
          className="ss-tab"
          data-lit={i === lensIndex || undefined}
          aria-current={i === activeIndex ? 'page' : undefined}
          onClick={() => {
            if (!gesture.current.scrubbed) {
              commitTab(id);
            }
          }}
        >
          <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}
