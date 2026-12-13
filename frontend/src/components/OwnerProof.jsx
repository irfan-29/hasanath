import { useEffect, useState } from 'react';
import { api, ApiError } from '../services/api';
import { t, tn, tx } from '../i18n';

// "Prove it is you" for the account page: the password, or a 6-digit code
// mailed to the account's own address.
//
// An account made with "Continue with Google" has no password its owner knows,
// so the code is the only proof it can give; for everyone else the code is the
// way through when the password has been forgotten. The server accepts either
// (api/services/ownerProof.js).
//
// The parent keeps the value so its own Submit button can tell when the proof
// is ready, and sends it with proofBody().

export function startProof(hasPassword) {
  return { mode: hasPassword ? 'password' : 'code', value: '', sent: false };
}

export function proofReady(proof) {
  return proof.mode === 'code' ? /^\d{6}$/.test(proof.value) : Boolean(proof.value);
}

// The proof as the request body carries it. `field` is the name the route
// gives the password ("currentPassword" on the change-password route).
export function proofBody(proof, field = 'password') {
  return proof.mode === 'code' ? { code: proof.value } : { [field]: proof.value };
}

// What the server says about a code, as sentences. The parent adds its own
// wording for the password.
export const PROOF_ERRORS = {
  'no-code': t('Ask for a code first.'),
  'code-expired': t('That code has expired. Ask for a new one.'),
  'invalid-code': t('That code is not correct.'),
  'too-many-attempts': t('Too many incorrect attempts. Please request a new code.')
};

export default function OwnerProof({ proof, onChange, email, hasPassword, placeholder, autoComplete = 'current-password' }) {
  const [sending, setSending] = useState(false);
  const [wait, setWait] = useState(0);
  const [note, setNote] = useState('');

  // Counts the wait before another code can be asked for.
  useEffect(() => {
    if (wait <= 0) return undefined;
    const id = setTimeout(() => setWait((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  async function send() {
    if (sending || wait > 0) return;
    setSending(true);
    setNote('');
    try {
      await api.post('/account/confirm-code');
      onChange({ mode: 'code', value: '', sent: true });
      setWait(30);
    } catch (err) {
      const body = err instanceof ApiError ? err.body : null;
      if (body?.error === 'cooldown') {
        // A code went out a moment ago and is still good.
        onChange({ mode: 'code', value: proof.mode === 'code' ? proof.value : '', sent: true });
        setWait(Number(body.wait) || 30);
      } else if (body?.error === 'rate-limited') {
        const minutes = Math.max(1, Math.ceil((Number(body.retryAfter) || 0) / 60));
        setNote(tn(minutes, 'Too many emails requested. Try again in {n} minute.', 'Too many emails requested. Try again in {n} minutes.'));
      } else {
        setNote(t('We could not send the email. Please try again shortly.'));
      }
    } finally {
      setSending(false);
    }
  }

  const address = <bdi className="owner-proof-email">{email}</bdi>;

  if (proof.mode === 'password') {
    return (
      <div className="owner-proof">
        <input
          className="form-control"
          type="password"
          name="password"
          value={proof.value}
          autoComplete={autoComplete}
          placeholder={placeholder}
          autoFocus
          onChange={(e) => onChange({ ...proof, value: e.target.value })}
        />
        <button type="button" className="owner-proof-link" onClick={send} disabled={sending}>
          {sending ? t('Sending…') : t('Email me a code instead')}
        </button>
        {note && <p className="confirm-message owner-proof-error" role="alert">{note}</p>}
      </div>
    );
  }

  return (
    <div className="owner-proof">
      {proof.sent ? (
        <>
          <input
            className="form-control owner-proof-code"
            type="text"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={proof.value}
            placeholder={t('6-digit code')}
            autoFocus
            onChange={(e) => onChange({ ...proof, value: e.target.value.replace(/\D/g, '').slice(0, 6) })}
          />
          <p className="confirm-message owner-proof-note">
            {tx('Enter the code we emailed to {email}. It expires in 10 minutes.', { email: address })}
          </p>
          <button type="button" className="owner-proof-link" onClick={send} disabled={sending || wait > 0}>
            {wait > 0 ? t('Send another code in {cooldown}s', { cooldown: wait }) : t('Didn\'t get it? Send another code')}
          </button>
        </>
      ) : (
        <>
          <p className="confirm-message owner-proof-note">
            {tx('We will email a 6-digit code to {email}.', { email: address })}
          </p>
          <button type="button" className="btn btn-outline owner-proof-send" onClick={send} disabled={sending}>
            <span className="material-symbols-rounded" aria-hidden="true">mail</span>
            {sending ? t('Sending…') : t('Email me a code')}
          </button>
        </>
      )}
      {hasPassword && (
        <button type="button" className="owner-proof-link" onClick={() => onChange({ mode: 'password', value: '', sent: proof.sent })}>
          {t('Use my password instead')}
        </button>
      )}
      {note && <p className="confirm-message owner-proof-error" role="alert">{note}</p>}
    </div>
  );
}
