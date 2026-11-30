// The "glass" look: frosted, translucent cards and bars.
//
// The look itself lives in styles.css, in rules that begin with
// html[data-glass="on"]. This module only switches that attribute and mirrors
// the choice into storage, so the pre-paint script in index.html can replay it
// before the app loads and a reload does not flash the solid look first. The
// storage key is duplicated there because that inline script cannot import
// from the bundle it races, exactly like the accent's key.
//
// It is off unless someone turns it on in Settings: blurring what is behind a
// surface is one of the more demanding things for a phone to draw, and on an
// older device it can make scrolling less smooth.

export const GLASS_STORAGE_KEY = 'hasanath-glass';

export function applyGlass(on, { persist = true } = {}) {
  const enabled = on === true;
  const root = document.documentElement;
  if (enabled) root.setAttribute('data-glass', 'on');
  else root.removeAttribute('data-glass');

  if (persist) {
    try {
      if (enabled) localStorage.setItem(GLASS_STORAGE_KEY, 'on');
      else localStorage.removeItem(GLASS_STORAGE_KEY);
    } catch (err) {
      // Private mode: the look still applies to this page.
    }
  }
  return enabled;
}
