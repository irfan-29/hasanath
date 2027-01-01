import { useCallback, useLayoutEffect, useRef } from 'react';

// A screen whose content is short (the day's prayers, a counter, a compass)
// should end where the screen ends: stopping two thirds of the way down
// leaves a band of empty page above the tab bar, and a design that happens to
// fit one phone exactly leaves that band on every taller one.
//
// This gives an element the height that takes it from where it starts to the
// foot of the page's content area, as the CSS variable --fill-height on the
// element itself. The stylesheet decides what to do with it (a min-height on
// a phone, nothing on a wide screen), and how the room inside is shared out.
// Nothing is forced: content taller than the screen is taller than
// --fill-height too, and the page scrolls as it always did.
//
//   const fill = useFillScreen();
//   <div ref={fill} className="...">
//
// A page that has to decide something from that height (the Salah ring: fill,
// give a little, or keep its size and let the page scroll) passes a function;
// it is called with the element and the room, in pixels, after every
// measurement:
//
//   const fill = useFillScreen(fitRing);
//
// The "foot" is read from the page, not assumed: the room the shell keeps
// under the content for the tab bar, the audio bar and a pinned announcement
// is the bottom padding of .main-content, so it is right with any of them
// showing and at any text size.

// Everything between the element's bottom edge and the end of the page's
// content: its own bottom margin, what its ancestors add under it, whatever
// follows it, and the shell's bottom padding.
function spaceBelow(el, main) {
  const px = (value) => parseFloat(value) || 0;
  let below = px(getComputedStyle(main).paddingBottom);
  for (let node = el; node && node !== main; node = node.parentElement) {
    const style = getComputedStyle(node);
    below += px(style.marginBottom);
    if (node !== el) below += px(style.paddingBottom) + px(style.borderBottomWidth);
    for (let next = node.nextElementSibling; next; next = next.nextElementSibling) {
      const other = getComputedStyle(next);
      if (other.position === 'fixed' || other.position === 'absolute' || other.display === 'none') continue;
      below += next.getBoundingClientRect().height + px(other.marginTop) + px(other.marginBottom);
    }
  }
  return below;
}

export default function useFillScreen(onMeasure) {
  const node = useRef(null);
  const watch = useRef(null);
  // The latest function, without making the measuring depend on it.
  const after = useRef(onMeasure);
  after.current = onMeasure;

  const measure = useCallback(() => {
    const el = node.current;
    if (!el) return;
    const main = el.closest('.main-content');
    if (!main) return;
    const top = el.getBoundingClientRect().top + window.scrollY;
    const room = Math.floor(document.documentElement.clientHeight - top - spaceBelow(el, main));
    // Too little to be worth shaping (a keyboard is open, or the page is
    // already taller than the screen above this element): leave it alone.
    const next = room > 160 ? `${room}px` : '';
    if (el.style.getPropertyValue('--fill-height') !== next) {
      if (next) el.style.setProperty('--fill-height', next);
      else el.style.removeProperty('--fill-height');
    }
    if (typeof after.current === 'function') after.current(el, room);
  }, []);

  // A ref callback, so the measuring starts when the element appears (after a
  // loader, say) and stops when it goes.
  const ref = useCallback((el) => {
    if (watch.current) { watch.current(); watch.current = null; }
    node.current = el;
    if (!el) return;
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    // What is above or below can change height without the window changing:
    // a banner arrives, the audio bar opens, the text size is changed, a font
    // loads. The shell and the page are watched for that.
    let observer = null;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(measure);
      const main = el.closest('.main-content');
      if (main) observer.observe(main);
      observer.observe(document.body);
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure).catch(() => {});
    watch.current = () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
      if (observer) observer.disconnect();
    };
  }, [measure]);

  // Once more after every render of the page that uses it: rows added or
  // removed change what is below.
  useLayoutEffect(() => { measure(); });

  return ref;
}
