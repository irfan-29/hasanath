import { useEffect } from 'react';

// Swipe a bottom sheet down to close it, as in most phone apps. Mounted once
// (App.jsx) and works for every `.bottom-sheet`: pickers, the tafsir, share,
// a page's preferences, the location search, and the footer's More sheet.
//
// The drag starts on the sheet's grip or heading, or anywhere in it while its
// list is scrolled to the top, and only for a downward pull (a sideways swipe
// on chips or a scroll up is left alone). The sheet follows the finger; let
// go far or fast enough and it slides away and closes through its own close
// button, so each sheet's usual closing (saving, focus) still runs.
// Otherwise it springs back.

const CLOSE_DISTANCE = 90;
const CLOSE_SPEED = 0.6; // px per ms
const START = 8;

function scrollParent(target, sheet) {
  for (let el = target; el && el !== sheet; el = el.parentElement) {
    const { overflowY } = window.getComputedStyle(el);
    if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1) return el;
  }
  return null;
}

function closeSheet(sheet) {
  const button = sheet.querySelector('.sheet-close');
  if (button) { button.click(); return; }
  const scrim = sheet.previousElementSibling;
  if (scrim && (scrim.classList.contains('sheet-scrim') || scrim.classList.contains('tabbar-sheet-scrim'))) {
    scrim.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    scrim.click();
    return;
  }
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
}

export function useSheetSwipe() {
  useEffect(() => {
    let drag = null;

    const reset = (sheet) => {
      sheet.style.transition = 'translate 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
      sheet.style.translate = '';
      window.setTimeout(() => { sheet.style.transition = ''; }, 240);
    };

    const onStart = (event) => {
      if (event.touches.length !== 1) { drag = null; return; }
      const target = event.target;
      const sheet = target.closest && target.closest('.bottom-sheet, .tabbar-sheet');
      if (!sheet) return;
      if (target.closest('input[type="range"], textarea, [data-no-sheet-swipe]')) return;
      const onHandle = Boolean(target.closest('.sheet-grip, .sheet-head, .tabbar-sheet-grip, .tabbar-sheet-head'));
      const scroller = onHandle ? null : scrollParent(target, sheet);
      if (scroller && scroller.scrollTop > 0) return;
      const touch = event.touches[0];
      drag = { sheet, scroller, x: touch.clientX, y: touch.clientY, t: event.timeStamp, dy: 0, active: false, lastY: touch.clientY, lastT: event.timeStamp, speed: 0 };
    };

    const onMove = (event) => {
      if (!drag) return;
      const touch = event.touches[0];
      const dx = touch.clientX - drag.x;
      const dy = touch.clientY - drag.y;
      if (!drag.active) {
        if (Math.abs(dx) > START && Math.abs(dx) > Math.abs(dy)) { drag = null; return; }
        if (dy < -START) { drag = null; return; }
        if (dy < START) return;
        if (drag.scroller && drag.scroller.scrollTop > 0) { drag = null; return; }
        drag.active = true;
        drag.sheet.style.transition = 'none';
      }
      event.preventDefault();
      const dt = Math.max(1, event.timeStamp - drag.lastT);
      drag.speed = (touch.clientY - drag.lastY) / dt;
      drag.lastY = touch.clientY;
      drag.lastT = event.timeStamp;
      drag.dy = Math.max(0, dy - START);
      drag.sheet.style.translate = `0 ${drag.dy}px`;
    };

    const onEnd = () => {
      if (!drag) return;
      const { sheet, active, dy, speed } = drag;
      drag = null;
      if (!active) return;
      // Far enough: 90px, or a quarter of a short sheet.
      const far = Math.min(CLOSE_DISTANCE, sheet.offsetHeight * 0.25);
      if (dy > far || (speed > CLOSE_SPEED && dy > 20)) {
        sheet.style.transition = 'translate 0.18s ease-in';
        sheet.style.translate = `0 ${sheet.offsetHeight + 40}px`;
        window.setTimeout(() => {
          closeSheet(sheet);
          // A sheet that stays open (closing was refused) comes back.
          window.setTimeout(() => { if (sheet.isConnected) reset(sheet); }, 60);
        }, 170);
      } else {
        reset(sheet);
      }
    };

    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd);
    document.addEventListener('touchcancel', onEnd);
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onEnd);
    };
  }, []);
}
