// Bring a linked item (an ayah, a hadith, a dua) to the top of the screen:
// its first line just under whatever bars are fixed across the top, not in
// the middle of the screen, where a long hadith started far above the fold.
//
// A page often moves after it is first drawn: a font arrives and lines
// rewrap, a progress strip above loads, a sticky bar appears once the page
// has scrolled. So after the first jump the item is held in place for a
// short while, corrected whenever it drifts, until the page is still or the
// reader starts scrolling themselves.

const SETTLE_MS = 1600;
const GAP = 10;

// The bottom edge of the bars fixed across the top of the screen right now
// (the app's header, the surah's sticky bar). Bars that only cover part of
// the width, and anything reaching below the top third, are not bars.
export function coveredTop() {
  const width = window.innerWidth;
  const limit = window.innerHeight * 0.35;
  let bottom = 0;
  const candidates = document.querySelectorAll('header, aside, nav, [class*="sticky"], [class*="header"], [class*="topbar"], [class*="-bar"]');
  for (const el of candidates) {
    const style = window.getComputedStyle(el);
    if (style.position !== 'fixed' && style.position !== 'sticky') continue;
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
    const box = el.getBoundingClientRect();
    if (box.height === 0 || box.top > 2 || box.bottom > limit || box.width < width * 0.5) continue;
    bottom = Math.max(bottom, box.bottom);
  }
  return bottom;
}

function wantedTop(el) {
  return Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY - coveredTop() - GAP));
}

let current = null;

// `smooth` glides there (for a jump the reader asked for on this page); a
// link arriving from elsewhere goes there at once.
export function scrollToTarget(el, { smooth = false } = {}) {
  if (!el) return;
  if (current) current();

  let stopped = false;
  let frame = 0;
  const started = performance.now();
  let stillSince = started;
  const stop = () => {
    stopped = true;
    window.cancelAnimationFrame(frame);
    ['wheel', 'touchstart', 'pointerdown', 'keydown'].forEach((type) => window.removeEventListener(type, stop, true));
    if (current === stop) current = null;
  };
  current = stop;
  ['wheel', 'touchstart', 'pointerdown', 'keydown'].forEach((type) => window.addEventListener(type, stop, { capture: true, passive: true }));

  window.scrollTo({ top: wantedTop(el), behavior: smooth ? 'smooth' : 'auto' });

  // A smooth glide is left to finish before it is corrected.
  const hold = (now) => {
    if (stopped) return;
    if (!el.isConnected || now - started > SETTLE_MS + (smooth ? 700 : 0)) { stop(); return; }
    if (!smooth || now - started > 650) {
      const target = wantedTop(el);
      if (Math.abs(window.scrollY - target) > 2) {
        window.scrollTo({ top: target, behavior: 'auto' });
        stillSince = now;
      } else if (now - stillSince > 500 && now - started > 700) {
        stop();
        return;
      }
    }
    frame = window.requestAnimationFrame(hold);
  };
  frame = window.requestAnimationFrame(hold);
}
