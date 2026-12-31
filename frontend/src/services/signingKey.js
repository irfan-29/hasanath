// The Android app tells the server which key it is signed with.
//
// Hasanath links open in the app only while the site lists the key the app is
// signed with. Google Play holds that key and can come to use a new one; if
// the site's list is not brought up to date, links open in the browser and
// nothing says why. So each copy of the app, from 1.2.3 (which added
// HasanathAndroid.signingKeys), says which key it carries, and the admin page
// warns when one is missing from the list (api/services/signingKeys.js).
//
// It is sent once, and again after a week or when the key or the app's
// version changes. Only the key and the version go: nothing about the reader
// or the phone. A browser sends nothing, and neither does an older app.

const STORE_KEY = 'hasanath-signing-key';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// What the app says about itself, or null: not the app, an app too old to
// say, or a phone that would not tell it.
function fromApp() {
  try {
    const bridge = window.HasanathAndroid;
    if (!bridge || typeof bridge.signingKeys !== 'function') return null;
    const data = JSON.parse(String(bridge.signingKeys() || ''));
    if (!data || !Array.isArray(data.keys) || data.keys.length === 0) return null;
    return {
      keys: data.keys.map(String),
      versionCode: Number(data.versionCode) || 0,
      versionName: String(data.versionName || ''),
    };
  } catch {
    return null;
  }
}

// Whether this same report reached the server within the last week.
function alreadySent(stamp) {
  try {
    const last = JSON.parse(window.localStorage.getItem(STORE_KEY) || 'null');
    if (!last || last.stamp !== stamp) return false;
    const age = Date.now() - Number(last.at);
    return age >= 0 && age < WEEK_MS;
  } catch {
    return false;
  }
}

// Never throws and never waits: the app must open the same whether or not
// this reaches the server.
export function reportSigningKey() {
  if (typeof window === 'undefined') return;
  const report = fromApp();
  if (!report) return;
  const stamp = `${report.keys.join(',')}@${report.versionCode}`;
  if (alreadySent(stamp)) return;
  try {
    fetch('/api/app/signing-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(report),
      // No cookies: the report is about the app, not about who is using it.
      credentials: 'omit',
      cache: 'no-store',
      keepalive: true,
    }).then((response) => {
      // Remembered only once the server has it. A report that did not arrive
      // (no connection, a busy server) goes again the next time the app opens.
      if (!response.ok) return;
      try {
        window.localStorage.setItem(STORE_KEY, JSON.stringify({ stamp, at: Date.now() }));
      } catch { /* nowhere to remember it: it is sent again next time */ }
    }).catch(() => {});
  } catch { /* no fetch: nothing to do */ }
}
