import { useState, type KeyboardEvent, type PointerEvent } from 'react';

/**
 * 1:1 finger, mouse, and keyboard arrow scrubbing over `count` evenly spaced readings.
 * Mirrors automatically in RTL layouts so scrubbing follows reading direction.
 */
export function useScrub(count: number, rtl: boolean) {
  const [active, setActive] = useState<number | null>(null);
  const last = Math.max(0, count - 1);
  const index = Math.min(last, active ?? last);

  const track = (event: PointerEvent<HTMLElement>) => {
    if (last === 0) {
      setActive(0);
      return;
    }
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    const ratio = (event.clientX - box.left) / box.width;
    const along = rtl ? 1 - ratio : ratio;
    setActive(Math.min(last, Math.max(0, Math.round(along * last))));
  };

  return {
    index,
    scrubbing: active !== null,
    handlers: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        track(event);
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        if (event.buttons > 0 || event.pointerType === 'mouse') {
          track(event);
        }
      },
      onPointerUp: (event: PointerEvent<HTMLElement>) => {
        if (event.pointerType !== 'mouse') setActive(null);
      },
      onPointerCancel: () => setActive(null),
      onPointerLeave: () => setActive(null),
      onBlur: () => setActive(null),
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
        const back = rtl ? 'ArrowRight' : 'ArrowLeft';
        const next =
          event.key === forward
            ? index + 1
            : event.key === back
              ? index - 1
              : event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? last
                  : null;
        if (next === null) return;
        event.preventDefault();
        setActive(Math.min(last, Math.max(0, next)));
      },
    },
  };
}
