import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../services/api';
import GoogleSignIn from '../components/GoogleSignIn';
import Loader from '../components/Loader';
import { appReturnUrl, clearPendingSignIn, pendingVerifier } from '../services/appSignIn';
import { t, tx } from '../i18n';

// The two halves of Google sign-in for the Android app. services/appSignIn.js
// explains the whole round trip.

const MESSAGES = {
  'google-unavailable': t('Google sign-in is not available right now. Please use your email and password in the app.'),
  'google-invalid': t('That Google sign-in could not be verified. Please try again.'),
  'google-account-conflict': t('This email is already linked to a different Google account. Sign in with your email and password instead.'),
  'account-suspended': 'This account has been suspended. If you think this is a mistake, write to support@hasanath.app.',
  'app-sign-in-invalid': 'That sign-in has expired or was already used. In the app, tap "Continue with Google" again.',
  'signups-closed': 'Hasanath is in early access and is not open for new signups yet. To ask for early access, write to support@hasanath.app.',
  'signup-daily-limit': t('Hasanath is in early access and has reached its signup limit for today. Please try again tomorrow.'),
  'signup-weekly-limit': t('Hasanath is in early access and has reached its signup limit for this week. Please try again later.'),
};

function messageFor(err, fallback) {
  if (err?.body?.error === 'rate-limited') return t('Too many sign-in attempts. Please wait a few minutes and try again.');
  return MESSAGES[err?.body?.error] || fallback;
}

function Card({ icon = 'mosque', title, sub, error, children }) {
  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="auth-logo material-symbols-rounded">{icon}</span>
          <h1 className="auth-title">{title}</h1>
          {sub && <p className="auth-sub">{sub}</p>}
        </div>
        {error && (
          <div className="auth-alert" role="alert">
            <span className="material-symbols-rounded">error</span>
            <span>{error}</span>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

// In the phone's browser: sign in with Google, then hand the code to the app.
export function AppLoginPage() {
  const [params] = useSearchParams();
  const challenge = params.get('c') || '';
  const valid = /^[A-Za-z0-9_-]{43}$/.test(challenge);
  const [clientId, setClientId] = useState(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [returnUrl, setReturnUrl] = useState(null);

  useEffect(() => {
    if (!valid) return undefined;
    let cancelled = false;
    api.get('/auth/config')
      .then((data) => { if (!cancelled) setClientId(data?.googleClientId || null); })
      .catch(() => { if (!cancelled) setClientId(null); });
    return () => { cancelled = true; };
  }, [valid]);

  async function submit(credential) {
    setBusy(true); setError('');
    try {
      const { code } = await api.post('/auth/google/app-code', { credential, challenge });
      const urls = appReturnUrl(code);
      setReturnUrl(urls);
      // Straight back to the app. Some browsers only follow an app link after
      // a tap, so the button below stays as the way back.
      window.location.href = urls.intent;
    } catch (err) {
      setError(messageFor(err, t('Could not sign you in with Google. Please try again.')));
    } finally {
      setBusy(false);
    }
  }

  if (!valid) {
    return (
      <Card title={t('Sign in from the app')} sub={t('Open Hasanath on your phone and tap "Continue with Google" on the sign-in screen.')}>
        <Link className="btn btn-primary auth-submit" to="/login">{t('Sign in on the website instead')}</Link>
      </Card>
    );
  }

  if (returnUrl) {
    return (
      <Card icon="check_circle" title={t('Signed in')} sub={t('Return to the Hasanath app to finish.')}>
        <a className="btn btn-primary auth-submit" href={returnUrl.intent}>{t('Open Hasanath')}</a>
        <p className="auth-note">{t('You can close this browser tab afterwards.')}</p>
      </Card>
    );
  }

  return (
    <Card title="Hasanath" sub={t('Continue with Google, and you will be taken back to the app.')} error={error}>
      {clientId === undefined && <Loader label={t('Loading')} />}
      {clientId === null && !error && (
        <p className="auth-note">{t('Google sign-in is not available right now. Please use your email and password in the app.')}</p>
      )}
      {clientId && (
        <>
          <GoogleSignIn clientId={clientId} onCredential={submit} disabled={busy} />
          <p className="auth-note auth-google-consent">
            {tx('By continuing with Google, you agree to the {link} and the {link2}.', {
  link: <Link to="/terms" target="_blank" rel="noopener">{t('Terms of Use')}</Link>,
  link2: <Link to="/privacy" target="_blank" rel="noopener">{t('Privacy Policy')}</Link>,
})}
          </p>
        </>
      )}
    </Card>
  );
}

// Back in the app: trade the one-time code (plus the secret only this app
// holds) for a session.
export function AppLoginDonePage() {
  const [params] = useSearchParams();
  const code = params.get('code') || '';
  const [error, setError] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const verifier = pendingVerifier();
    if (!code || !verifier) {
      setError(typeof window !== 'undefined' && window.HasanathAndroid
        ? MESSAGES['app-sign-in-invalid']
        : t('Open this link in the Hasanath app to finish signing in.'));
      return;
    }
    api.post('/auth/app-code', { code, verifier })
      .then(() => {
        clearPendingSignIn();
        // A full load, like every other sign-in: the shell rereads the session.
        window.location.replace('/');
      })
      .catch((err) => {
        clearPendingSignIn();
        setError(messageFor(err, t('Could not finish signing in. Please try again.')));
      });
  }, [code]);

  if (!error) return <Loader variant="page" label={t('Signing you in')} />;
  return (
    <Card title={t('Sign-in not finished')} error={error}>
      <Link className="btn btn-primary auth-submit" to="/login">{t('Back to sign in')}</Link>
    </Card>
  );
}
