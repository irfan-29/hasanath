import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';

// Google's own button is an iframe, so its typeface, height and corners cannot
// be made to match the app. The iframe is still the thing that opens Google's
// account chooser, so it is kept and made invisible on top of a button drawn
// with the app's own .btn styles. The reader sees the app's button; the click
// goes to Google's.
//
// Loading the script only on the sign-in screens keeps accounts.google.com out
// of every other page.
const SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
let scriptPromise = null;

function loadGoogleScript() {
  if (typeof window === 'undefined') return Promise.reject(new Error('no window'));
  if (window.google?.accounts?.id) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = resolve;
    script.onerror = () => {
      // A failed load is not permanent: the next visit tries again.
      scriptPromise = null;
      reject(new Error('Google sign-in did not load'));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

// The official four-colour G, kept inline so no outside image is needed.
export function GoogleMark() {
  return (
    <svg className="auth-google-mark" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
      <path fill="none" d="M0 0h48v48H0z" />
    </svg>
  );
}

export default function GoogleSignIn({ clientId, onCredential, disabled = false }) {
  const holder = useRef(null);
  // The callback changes with every AuthPage render. Keeping it in a ref means
  // the button is initialised once, not rebuilt on every keystroke in the form.
  const callback = useRef(onCredential);
  const [state, setState] = useState('loading');

  useEffect(() => {
    callback.current = onCredential;
  });

  useEffect(() => {
    if (!clientId) return undefined;
    let cancelled = false;
    setState('loading');

    loadGoogleScript()
      .then(() => {
        if (cancelled || !holder.current || !window.google?.accounts?.id) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          // Google hands us a signed ID token. The server verifies it; the
          // browser never decides who the person is.
          callback: (response) => {
            if (response?.credential) callback.current(response.credential);
          },
          ux_mode: 'popup',
          auto_select: false,
          cancel_on_tap_outside: true,
        });
        holder.current.innerHTML = '';
        window.google.accounts.id.renderButton(holder.current, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'rectangular',
          logo_alignment: 'left',
          width: Math.min(400, Math.max(220, Math.round(holder.current.getBoundingClientRect().width || 320))),
        });
        setState('ready');
      })
      .catch(() => {
        if (!cancelled) setState('failed');
      });

    return () => { cancelled = true; };
  }, [clientId]);

  if (!clientId) return null;

  return (
    <div className="google-signin">
      <div className="google-signin-control">
        <button
          type="button"
          className="btn btn-outline auth-google-button"
          disabled={disabled || state === 'failed'}
          tabIndex={-1}
          aria-hidden="true"
        >
          <GoogleMark />
          <span>{t('Continue with Google')}</span>
        </button>
        {/* Invisible but clickable: this is Google's real button. It sits over
            the styled one so the account chooser still comes from Google. */}
        <div
          ref={holder}
          className={
            'google-signin-overlay' +
            (state === 'ready' && !disabled ? '' : ' is-inactive')
          }
        />
      </div>
      {state === 'failed' && (
        <p className="google-signin-note">{t('Google sign-in did not load. Use your email and password instead.')}</p>
      )}
    </div>
  );
}
