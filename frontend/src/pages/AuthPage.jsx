import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../services/api';
import GoogleSignIn, { GoogleMark } from '../components/GoogleSignIn';
import { appCanSignInWithGoogle, startAppGoogleSignIn } from '../services/appSignIn';
import Loader from '../components/Loader';
import { t, tx, tn } from '../i18n';

// One component for login / register / verify, because they are three steps of
// one flow and splitting them meant duplicating the form markup and the error
// handling three times.
//
// Markup mirrors views/login.ejs and views/verify-email.ejs (.auth-wrap,
// .auth-card, .auth-alert, .form-floating) so the shared stylesheet applies.

const MESSAGES = {
  'invalid-email': t('Enter a valid email address.'),
  'weak-password': t('Password must be at least 8 characters.'),
  'mismatch': t('Passwords do not match.'),
  duplicate: t('That email is already registered.'),
  'invalid-credentials': t('Invalid email, username or password.'),
  'invalid-code': t('That code is not correct.'),
  expired: t('That code has expired. Please start again.'),
  'no-pending': t('That request has expired. Please start again.'),
  'too-many-attempts': t('Too many incorrect attempts. Please request a new code.'),
  'email-not-sent': t('We could not send the email. Please try again shortly.'),
  'account-suspended': 'This account has been suspended. If you think this is a mistake, write to support@hasanath.app.',
  'google-unavailable': t('Google sign-in is not available right now. Please use your email and password.'),
  'google-invalid': t('That Google sign-in could not be verified. Please try again.'),
  'google-account-conflict': t('This email is already linked to a different Google account. Sign in with your email and password instead.'),
  // Early access wording (temporary, until the public launch): a refused
  // signup is told why, and how to ask to be let in.
  'signups-closed': 'Hasanath is in early access and is not open for new signups yet. To ask for early access, write to support@hasanath.app.',
  'signup-daily-limit': 'Hasanath is in early access and has reached its signup limit for today. To ask for early access, write to support@hasanath.app.',
  'signup-weekly-limit': 'Hasanath is in early access and has reached its signup limit for this week. To ask for early access, write to support@hasanath.app.',
  'terms-required': t('Please tick the box to confirm that you agree to the Terms of Use and the Privacy Policy.'),
  'same-password': t('Choose a password different from the current one.')
};

// A code-email request that trips the server-side address or IP limit answers
// with the seconds to wait. One sentence covers sign-up, resend and reset.
function rateLimitedMessage(err) {
  if (err?.body?.error !== 'rate-limited') return '';
  const seconds = Number(err.body.retryAfter) || 0;
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return tn(minutes, 'Too many emails requested. Try again in {n} minute.', 'Too many emails requested. Try again in {n} minutes.');
}

// A same-site path, or null. Rejects full addresses ("https://..."), addresses
// that borrow the current scheme ("//elsewhere.example"), and backslash tricks
// that some browsers treat as a slash ("/\\elsewhere.example").
function safeReturnPath(value) {
  const path = String(value || '');
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return null;
  if (/[\u0000-\u001f]/.test(path)) return null;
  return path;
}

// A message that names the support address shows it as a link that opens a
// new email, so asking for early access is one tap.
const SUPPORT_ADDRESS = 'support@hasanath.app';
function withSupportLink(message) {
  const text = String(message || '');
  const at = text.indexOf(SUPPORT_ADDRESS);
  if (at === -1) return text;
  return (
    <>
      {text.slice(0, at)}
      <a href={`mailto:${SUPPORT_ADDRESS}?subject=${encodeURIComponent('Early access to Hasanath')}`}>{SUPPORT_ADDRESS}</a>
      {text.slice(at + SUPPORT_ADDRESS.length)}
    </>
  );
}

// The Android app's Google button: opens the phone's browser, where Google
// allows its sign-in, and comes back signed in. services/appSignIn.js has the
// whole round trip. It looks exactly like the website's button.
function AppGoogleButton({ disabled, onError }) {
  const [opening, setOpening] = useState(false);
  async function start() {
    setOpening(true);
    try {
      await startAppGoogleSignIn();
    } catch {
      onError(t('Could not open Google sign-in. Please use your email and password.'));
    } finally {
      // The browser is on top now; re-enable for when the person comes back.
      setTimeout(() => setOpening(false), 1500);
    }
  }
  return (
    <div className="google-signin">
      <div className="google-signin-control">
        <button type="button" className="btn btn-outline auth-google-button" disabled={disabled || opening} onClick={start}>
          <GoogleMark />
          <span>{t('Continue with Google')}</span>
        </button>
      </div>
    </div>
  );
}

export default function AuthPage({ mode: initialMode = 'login' }) {
  const [mode, setMode] = useState(initialMode); // login | register | verify | forgot | reset
  const [email, setEmail] = useState('');
  // Sign-in takes an email or a username. Kept apart from `email` so switching
  // to the register form does not carry a username into its address field.
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  // The tick box on the sign-up form: agreement to the two documents.
  const [agree, setAgree] = useState(false);
  const [code, setCode] = useState('');
  const [verifyEmail, setVerifyEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [params] = useSearchParams();
  // The public Google client ID, fetched only on the two screens that offer
  // Google. Null means the feature is not configured (or this is the Android
  // app), and the button is not shown at all.
  const [googleClientId, setGoogleClientId] = useState(null);
  const inApp = appCanSignInWithGoogle();

  useEffect(() => {
    if (mode !== 'login' && mode !== 'register') return undefined;
    // Google blocks its sign-in page inside an embedded browser, which is what
    // the Android app is. An app new enough to sign in through the phone's
    // browser gets its own button (AppGoogleButton); an older one gets none,
    // because a button that cannot work would be worse than the email form.
    if (typeof window !== 'undefined' && window.HasanathAndroid && !appCanSignInWithGoogle()) return undefined;

    let cancelled = false;
    api.get('/auth/config')
      .then((data) => {
        if (!cancelled) setGoogleClientId(data?.googleClientId || null);
      })
      // A failed config read just means no Google button. Signing in with an
      // email address must not depend on it.
      .catch(() => {});
    return () => { cancelled = true; };
  }, [mode]);

  // Where to go after signing in, if the link asked for somewhere. Only a path
  // inside this site is accepted: it must start with a single "/" and contain
  // no backslash. Without this check a link such as
  // /login?returnTo=https://elsewhere.example would send a person who has just
  // typed their password to another site, which is how phishing pages are fed.
  const returnTo = safeReturnPath(params.get('returnTo'));

  function go(target, nextMode) {
    setMode(nextMode);
    setError('');
    window.history.replaceState(null, '', target);
  }

  function done() {
    if (returnTo) { window.location.href = returnTo; return; }
    // "/" is the one place that knows the user's configured home. Sending
    // everyone to /account ignored that setting and made sign-in feel like a
    // detour. A full load is deliberate: the shell reads /api/app/meta, and the
    // session cookie only exists on a real navigation the browser has accepted.
    window.location.href = '/';
  }

  async function submitLogin(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await api.post('/auth/login', { identifier, password });
      done();
    } catch (err) {
      // The API answers 429 once the per-account or per-IP limit trips. Saying
      // how long to wait is friendlier than "try again later" and stops the
      // visitor from retrying immediately.
      if (err.body?.error === 'rate-limited') {
        const seconds = Number(err.body.retryAfter) || 0;
        const minutes = Math.max(1, Math.ceil(seconds / 60));
        setError(tn(minutes, 'Too many sign-in attempts. Try again in {n} minute.', 'Too many sign-in attempts. Try again in {n} minutes.'));
      } else {
        setError(MESSAGES[err.body?.error] || t('Could not sign you in.'));
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitGoogle(credential) {
    setBusy(true); setError('');
    try {
      await api.post('/auth/google', { credential });
      done();
    } catch (err) {
      if (err.body?.error === 'rate-limited') {
        const seconds = Number(err.body.retryAfter) || 0;
        const minutes = Math.max(1, Math.ceil(seconds / 60));
        setError(tn(minutes, 'Too many sign-in attempts. Try again in {n} minute.', 'Too many sign-in attempts. Try again in {n} minutes.'));
      } else {
        setError(MESSAGES[err.body?.error] || t('Could not sign you in with Google.'));
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitRegister(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const result = await api.post('/auth/register', { email, password, cpassword: confirm, agree });
      setVerifyEmail(result.email);
      setCode('');
      go('/verify-email', 'verify');
    } catch (err) {
      setError(rateLimitedMessage(err) || MESSAGES[err.body?.error] || t('Could not create the account.'));
    } finally {
      setBusy(false);
    }
  }

  async function submitVerify(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await api.post('/auth/verify', { code });
      done();
    } catch (err) {
      const left = err.body?.attemptsLeft;
      setError(MESSAGES[err.body?.error] || t('Could not verify that code.') +
        (left ? ' ' + tn(left, '{n} attempt left.', '{n} attempts left.') : ''));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setBusy(true); setError('');
    try {
      // The reset screen resends through its own endpoint; the signup screen
      // uses the pending-signup one.
      if (mode === 'reset') await api.post('/auth/forgot', { email: verifyEmail });
      else await api.post('/auth/resend', {});
      setCooldown(30);
    } catch (err) {
      const limited = rateLimitedMessage(err);
      if (limited) setError(limited);
      else if (err.body?.wait) setCooldown(err.body.wait);
      else setError(MESSAGES[err.body?.error] || t('Could not send another code.'));
    } finally {
      setBusy(false);
    }
  }

  // Step one of a reset: ask for the code. The server answers the same way for
  // unknown addresses, so the next screen always says "if that address has an
  // account" rather than confirming whether it does.
  async function submitForgot(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await api.post('/auth/forgot', { email });
      setVerifyEmail(email);
      setCode('');
      setPassword('');
      setConfirm('');
      setCooldown(30);
      go('/reset-password', 'reset');
    } catch (err) {
      setError(rateLimitedMessage(err) || MESSAGES[err.body?.error] || t('Could not send the reset code.'));
    } finally {
      setBusy(false);
    }
  }

  // Step two: the code plus the new password. Success signs the reader in,
  // because owning the mailbox is the same proof the login form asks for.
  async function submitReset(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await api.post('/auth/reset', { code, password, cpassword: confirm });
      done();
    } catch (err) {
      const left = err.body?.attemptsLeft;
      setError((MESSAGES[err.body?.error] || t('Could not set that password.')) +
        (left ? ' ' + tn(left, '{n} attempt left.', '{n} attempts left.') : ''));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="auth-logo material-symbols-rounded">
            {mode === 'verify' ? 'mark_email_read' : mode === 'forgot' || mode === 'reset' ? 'lock' : 'mosque'}
          </span>
          <h1 className="auth-title">
            {mode === 'verify' ? t('Check your email') : mode === 'forgot' || mode === 'reset' ? t('Reset password') : 'Hasanath'}
          </h1>
          <p className="auth-sub">
            {mode === 'login' ? t('Welcome back')
              : mode === 'register' ? t('Create your account')
              : mode === 'forgot' ? t('Enter your email and we will send a 6-digit code.')
              : mode === 'reset' ? (verifyEmail
                  ? <>{tx('If {strong} has an account, a code is on its way.', {
  strong: <strong>{verifyEmail}</strong>,
})}</>
                  : t('Enter the code we emailed you, then choose a new password.'))
              : <>{tx('We sent a 6-digit code to {strong}', {
  strong: <strong>{verifyEmail}</strong>,
})}</>}
          </p>
        </div>

        {error && (
          <div className="auth-alert" role="alert">
            <span className="material-symbols-rounded">error</span>
            <span>{withSupportLink(error)}</span>
          </div>
        )}

        {mode === 'login' && (
          <form onSubmit={submitLogin} className="auth-form">
            <div className="form-floating">
              <input className="form-control" type="text" id="identifier" name="identifier" required
                     autoComplete="username" placeholder={t('you@example.com or username')}
                     value={identifier} onChange={(e) => setIdentifier(e.target.value)} />
              <label htmlFor="identifier">{t('Email or username')}</label>
            </div>

            <div className="form-floating">
              <input className="form-control" type="password" id="password" name="password" required
                     autoComplete="current-password" placeholder="••••••••"
                     value={password} onChange={(e) => setPassword(e.target.value)} />
              <label htmlFor="password">{t('Password')}</label>
            </div>

            <p className="auth-hint auth-forgot">
              <a href="/forgot-password" onClick={(e) => { e.preventDefault(); setError(''); go('/forgot-password', 'forgot'); }}>
                {t('Forgot password?')}
              </a>
            </p>

            <button type="submit" className="btn btn-primary auth-submit" disabled={busy}>
              <span className="material-symbols-rounded" aria-hidden="true">login</span>
              {busy ? t('Signing in…') : t('Sign in')}
            </button>
          </form>
        )}

        {mode === 'register' && (
          <form onSubmit={submitRegister} className="auth-form">
            {/* Stated before the fields, so nobody fills the form without
                knowing the app is still before its public release. */}
            <div className="auth-early" role="note">
              <span className="material-symbols-rounded" aria-hidden="true">info</span>
              <p>
                {tx('{strong} Hasanath is not officially released yet. New accounts may be limited while we finish it.', {
                  strong: <strong>{t('Early access.')}</strong>,
                })}
              </p>
            </div>
            <div className="form-floating">
              <input className="form-control" type="email" id="email" name="email" required
                     autoComplete="email" placeholder="you@example.com"
                     value={email} onChange={(e) => setEmail(e.target.value)} />
              <label htmlFor="email">{t('Email address')}</label>
            </div>
            <div className="form-floating">
              <input className="form-control" type="password" id="password" name="password" required minLength={8}
                     autoComplete="new-password" placeholder="••••••••"
                     value={password} onChange={(e) => setPassword(e.target.value)} />
              <label htmlFor="password">{t('Password')}</label>
            </div>
            <div className="form-floating">
              <input className="form-control" type="password" id="cpassword" name="cpassword" required minLength={8}
                     autoComplete="new-password" placeholder="••••••••"
                     value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              <label htmlFor="cpassword">{t('Confirm password')}</label>
            </div>
            <p className="auth-hint">{t('At least 8 characters.')}</p>
            <label className="auth-agree">
              <input
                type="checkbox"
                checked={agree}
                onChange={(e) => setAgree(e.target.checked)}
                required
              />
              <span>
                {tx('I agree to the {link} and the {link2}.', {
  link: <Link to="/terms" target="_blank" rel="noopener">{t('Terms of Use')}</Link>,
  link2: <Link to="/privacy" target="_blank" rel="noopener">{t('Privacy Policy')}</Link>,
})}
              </span>
            </label>
            <button type="submit" className="btn btn-primary auth-submit" disabled={busy || !agree}>
              <span className="material-symbols-rounded" aria-hidden="true">person_add</span>
              {busy ? t('Creating…') : t('Create account')}
            </button>
          </form>
        )}

        {mode === 'verify' && (
          <form onSubmit={submitVerify} className="auth-form">
            <div className="form-floating">
              <input className="form-control" type="text" id="code" name="code" required
                     inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoFocus
                     autoComplete="one-time-code" placeholder="000000"
                     value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
              <label htmlFor="code">{t('Verification code')}</label>
            </div>
            <p className="auth-hint">{t('The code expires in 10 minutes.')}</p>
            <button type="submit" className="btn btn-primary auth-submit" disabled={busy || code.length !== 6}>
              <span className="material-symbols-rounded" aria-hidden="true">verified</span>
              {busy ? t('Verifying…') : t('Verify and continue')}
            </button>
          </form>
        )}

        {mode === 'forgot' && (
          <form onSubmit={submitForgot} className="auth-form">
            <div className="form-floating">
              <input className="form-control" type="email" id="forgot-email" name="email" required
                     autoComplete="email" placeholder="you@example.com" autoFocus
                     value={email} onChange={(e) => setEmail(e.target.value)} />
              <label htmlFor="forgot-email">{t('Email address')}</label>
            </div>
            <p className="auth-hint">{t('We will email a 6-digit code so you can choose a new password.')}</p>
            <button type="submit" className="btn btn-primary auth-submit" disabled={busy}>
              <span className="material-symbols-rounded" aria-hidden="true">mail</span>
              {busy ? t('Sending…') : t('Send reset code')}
            </button>
          </form>
        )}

        {mode === 'reset' && (
          <form onSubmit={submitReset} className="auth-form">
            <div className="form-floating">
              <input className="form-control" type="text" id="reset-code" name="code" required
                     inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoFocus
                     autoComplete="one-time-code" placeholder="000000"
                     value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
              <label htmlFor="reset-code">{t('Reset code')}</label>
            </div>
            <div className="form-floating">
              <input className="form-control" type="password" id="new-password" name="password" required minLength={8}
                     autoComplete="new-password" placeholder="••••••••"
                     value={password} onChange={(e) => setPassword(e.target.value)} />
              <label htmlFor="new-password">{t('New password')}</label>
            </div>
            <div className="form-floating">
              <input className="form-control" type="password" id="confirm-password" name="cpassword" required minLength={8}
                     autoComplete="new-password" placeholder="••••••••"
                     value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              <label htmlFor="confirm-password">{t('Confirm new password')}</label>
            </div>
            <p className="auth-hint">{t('At least 8 characters. The code expires in 10 minutes.')}</p>
            <button type="submit" className="btn btn-primary auth-submit" disabled={busy || code.length !== 6}>
              <span className="material-symbols-rounded" aria-hidden="true">check</span>
              {busy ? t('Saving…') : t('Set new password')}
            </button>
          </form>
        )}

        {mode === 'reset' && (
          <>
            {verifyEmail && (
              <button type="button" className="auth-switch" style={{ background: 'none', border: 'none', cursor: cooldown ? 'not-allowed' : 'pointer' }}
                      onClick={resend} disabled={busy || cooldown > 0}>
                {cooldown > 0 ? t('Send another code in {cooldown}s', { cooldown }) : t('Didn\'t get it? Send another code')}
              </button>
            )}
            <p className="auth-switch">
              <a href="/forgot-password" onClick={(e) => { e.preventDefault(); setError(''); go('/forgot-password', 'forgot'); }}>
                {t('Use a different email')}
              </a>
            </p>
          </>
        )}

        {mode === 'forgot' && (
          <p className="auth-switch">
            {tx('Remembered it? {link}', {
  link: <a href="/login" onClick={(e) => { e.preventDefault(); setError(''); go('/login', 'login'); }}>{t('Back to sign in')}</a>,
})}
          </p>
        )}

        {mode === 'verify' && (
          <>
            <button type="button" className="auth-switch" style={{ background: 'none', border: 'none', cursor: cooldown ? 'not-allowed' : 'pointer' }}
                    onClick={resend} disabled={busy || cooldown > 0}>
              {cooldown > 0 ? t('Send another code in {cooldown}s', { cooldown }) : t('Didn\'t get it? Send another code')}
            </button>
            <p className="auth-switch">
              <a href="/register" onClick={(e) => { e.preventDefault(); go('/register', 'register'); }}>{t('Use a different account')}</a>
            </p>
          </>
        )}

        {mode === 'login' && (
          <>
            <p className="auth-switch">{tx('New here? {link}', {
  link: <a href="/register" onClick={(e) => { e.preventDefault(); go('/register', 'register'); }}>{t('Create an account')}</a>,
})}</p>
            <div className="auth-divider"><span>{t('or')}</span></div>
            {googleClientId && (
              <>
                {inApp
                  ? <AppGoogleButton disabled={busy} onError={setError} />
                  : <GoogleSignIn clientId={googleClientId} onCredential={submitGoogle} disabled={busy} />}
                <p className="auth-note auth-google-consent">
                  {tx('By continuing with Google, you agree to the {link} and the {link2}.', {
  link: <Link to="/terms" target="_blank" rel="noopener">{t('Terms of Use')}</Link>,
  link2: <Link to="/privacy" target="_blank" rel="noopener">{t('Privacy Policy')}</Link>,
})}
                </p>
              </>
            )}
            <Link className="auth-guest" to="/quran">{t('Continue without an account')}</Link>
            <p className="auth-note">{t('Your progress is kept in this browser and carried over the moment you sign in.')}</p>
          </>
        )}

        {mode === 'register' && (
          <>
            {googleClientId && (
              <>
                <div className="auth-divider"><span>{t('or')}</span></div>
                {inApp
                  ? <AppGoogleButton disabled={busy} onError={setError} />
                  : <GoogleSignIn clientId={googleClientId} onCredential={submitGoogle} disabled={busy} />}
                <p className="auth-note auth-google-consent">
                  {tx('By continuing with Google, you agree to the {link} and the {link2}.', {
  link: <Link to="/terms" target="_blank" rel="noopener">{t('Terms of Use')}</Link>,
  link2: <Link to="/privacy" target="_blank" rel="noopener">{t('Privacy Policy')}</Link>,
})}
                </p>
              </>
            )}
            <p className="auth-switch">{tx('Already have an account? {link}', {
  link: <a href="/login" onClick={(e) => { e.preventDefault(); go('/login', 'login'); }}>{t('Sign in')}</a>,
})}</p>
          </>
        )}
      </div>
    </div>
  );
}

export function LoginPage() { return <AuthPage mode="login" />; }
export function RegisterPage() { return <AuthPage mode="register" />; }
export function VerifyPage() { return <AuthPage mode="verify" />; }
export function ForgotPasswordPage() { return <AuthPage mode="forgot" />; }
export function ResetPasswordPage() { return <AuthPage mode="reset" />; }
