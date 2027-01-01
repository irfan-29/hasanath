// The theme a person chose, and the one to paint.
//
// The choice is 'light', 'dark' or 'system'. "System" follows the device: the
// phone's or computer's own light/dark setting, and changes with it. What is
// painted (the data-theme attribute) is always 'light' or 'dark'.
//
// index.html resolves the same choice in its inline script before any bundle
// loads, so the first paint is already right; keep the two in step.

export const THEME_CHOICES = ['system', 'light', 'dark'];

// Anything else is the default, "system": what a new reader starts on.
export function themeChoice(value) {
  return THEME_CHOICES.includes(value) ? value : 'system';
}

const QUERY = '(prefers-color-scheme: dark)';

// Is the device itself in dark mode? Inside the Android app the page cannot
// see the phone's setting (the app's window is a light one, and that is what
// the browser engine reports), so the app is asked directly when it can
// answer (app 1.2.1 and later).
export function deviceIsDark() {
  try {
    const bridge = window.HasanathAndroid;
    if (bridge && typeof bridge.nightMode === 'function') return String(bridge.nightMode()) === 'true';
  } catch {
    // Fall through to the browser's own answer.
  }
  try {
    return Boolean(window.matchMedia && window.matchMedia(QUERY).matches);
  } catch {
    return false;
  }
}

export function resolveTheme(choice) {
  const value = themeChoice(choice);
  if (value === 'system') return deviceIsDark() ? 'dark' : 'light';
  return value;
}

// Call `onChange` whenever the device's own setting may have changed: the
// browser's signal, and coming back to the app (the phone's setting is most
// often changed while the app is in the background). Returns the undo.
export function watchDevice(onChange) {
  let media = null;
  try {
    media = window.matchMedia ? window.matchMedia(QUERY) : null;
  } catch {
    media = null;
  }
  const visible = () => { if (document.visibilityState === 'visible') onChange(); };
  if (media && media.addEventListener) media.addEventListener('change', onChange);
  document.addEventListener('visibilitychange', visible);
  window.addEventListener('focus', onChange);
  // The Android app says so itself when the phone switches while it is open.
  window.addEventListener('hasanath:device-theme', onChange);
  return () => {
    window.removeEventListener('hasanath:device-theme', onChange);
    if (media && media.removeEventListener) media.removeEventListener('change', onChange);
    document.removeEventListener('visibilitychange', visible);
    window.removeEventListener('focus', onChange);
  };
}
