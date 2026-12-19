import { useEffect } from 'react';

// Turning by swiping. direction 'mushaf' (the page view): the reader moves
// on by swiping to the right (the next page lies to the left, as in a printed
// mushaf), the same in every app language. direction 'app' (the one-ayah
// view, which may show only a translation): the app's own way, swiping left
// for the next, or right in a right-to-left language such as Urdu.
//
// Only a clear, quick, mostly sideways stroke counts, so scrolling down the
// page never turns it. Strokes that start on something that moves sideways
// itself (a slider, a row of chips, a text field) or inside a sheet over the
// page are left alone.

const MIN_DISTANCE = 60;
const MAX_TIME = 700;
const IGNORE = 'input, textarea, select, [contenteditable="true"], .scrollable-container, .browse-tabs, .otb-media-strip, .bottom-sheet, .app-select-menu, [data-no-swipe]';

export function useSwipe(ref, { onNext, onPrevious, enabled = true, direction = 'mushaf' }) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return undefined;
    let start = null;

    const down = (event) => {
      if (event.touches && event.touches.length > 1) { start = null; return; }
      const point = event.touches ? event.touches[0] : event;
      if (event.target.closest && event.target.closest(IGNORE)) { start = null; return; }
      start = { x: point.clientX, y: point.clientY, at: performance.now() };
    };
    const up = (event) => {
      if (!start) return;
      const point = event.changedTouches ? event.changedTouches[0] : event;
      const dx = point.clientX - start.x;
      const dy = point.clientY - start.y;
      const quick = performance.now() - start.at < MAX_TIME;
      start = null;
      if (!quick || Math.abs(dx) < MIN_DISTANCE || Math.abs(dx) < Math.abs(dy) * 1.6) return;
      // A text selection being made is not a swipe.
      const selection = window.getSelection && window.getSelection();
      if (selection && String(selection).length > 0) return;
      const rtlApp = document.documentElement.dir === 'rtl';
      const forward = direction === 'mushaf' || rtlApp ? dx > 0 : dx < 0;
      if (forward) { if (onNext) onNext(); } else if (onPrevious) onPrevious();
    };
    const cancel = () => { start = null; };

    el.addEventListener('touchstart', down, { passive: true });
    el.addEventListener('touchend', up, { passive: true });
    el.addEventListener('touchcancel', cancel, { passive: true });
    return () => {
      el.removeEventListener('touchstart', down);
      el.removeEventListener('touchend', up);
      el.removeEventListener('touchcancel', cancel);
    };
  }, [ref, onNext, onPrevious, enabled, direction]);
}
