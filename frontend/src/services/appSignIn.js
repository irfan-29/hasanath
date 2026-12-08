// Google sign-in for the Android app.
//
// Google refuses to show its sign-in page inside an app's WebView, so the app
// signs in through the phone's browser instead:
//
//   1. In the app, startAppGoogleSignIn() makes a random secret (the verifier),
//      keeps it here, and opens hasanath.app/app-login?c=<challenge> in the
//      browser. The challenge is the secret's SHA-256; the secret stays put.
//   2. In the browser, AppLoginPage signs in with Google and the server answers
//      with a one-time code, which the browser hands back to the app
//      (hasanath.app/app-login/done?code=...).
//   3. In the app, AppLoginDonePage sends the code with the secret, and the
//      server signs the app in. A code without the secret is worthless.

const KEY = 'hasanath-app-signin';
// Long enough to pick an account and type a password; short enough that a
// forgotten attempt does not linger.
const MAX_AGE_MS = 15 * 60 * 1000;

function base64url(bytes) {
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256url(text) {
  const digest = await window.crypto.subtle.digest('SHA-256', new window.TextEncoder().encode(text));
  return base64url(new Uint8Array(digest));
}

/** True inside an Android app new enough to open the browser for sign-in. */
export function appCanSignInWithGoogle() {
  return typeof window !== 'undefined'
    && !!window.HasanathAndroid
    && typeof window.HasanathAndroid.openInBrowser === 'function'
    && !!window.crypto?.subtle;
}

export async function startAppGoogleSignIn() {
  const verifier = base64url(window.crypto.getRandomValues(new Uint8Array(32)));
  const challenge = await sha256url(verifier);
  try {
    localStorage.setItem(KEY, JSON.stringify({ verifier, at: Date.now() }));
  } catch {
    throw new Error('storage');
  }
  window.HasanathAndroid.openInBrowser(`${window.location.origin}/app-login?c=${challenge}`);
}

/** The secret from step 1, if this app started a sign-in recently. */
export function pendingVerifier() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!saved || !saved.verifier || Date.now() - Number(saved.at || 0) > MAX_AGE_MS) return null;
    return saved.verifier;
  } catch {
    return null;
  }
}

export function clearPendingSignIn() {
  try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ }
}

/** The address that reopens the app with the one-time code. */
export function appReturnUrl(code) {
  const host = window.location.host;
  const path = `/app-login/done?code=${encodeURIComponent(code)}`;
  // An intent: link names the app's package, so it opens Hasanath even when
  // the phone does not send hasanath.app links to the app by default.
  return {
    intent: `intent://${host}${path}#Intent;scheme=https;package=app.hasanath;end`,
    https: `https://${host}${path}`,
  };
}
