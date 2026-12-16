import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as device from '../services/device';
import { useToast } from './ToastProvider';
import { t } from '../i18n';

// Asked once per account on a phone, after the app has taken its first copy of
// the account's private data (services/device): whether to keep a backup in
// the account, which is what Cloud sync is.
//
// For a new copy Cloud sync is already on, so the reader's data is backed up
// from the first minute; this says so and lets them choose otherwise. For a
// copy made when keeping data on the phone was still a switch, Cloud sync may
// be off, and the same question offers to turn it on. It is its own dialog
// rather than the app's confirm box because both answers are real choices:
// tapping outside it decides nothing, and it comes back on the next start
// until one of the two buttons has been pressed.
export default function StoragePrompt({ hold = false }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [status, setStatus] = useState(device.status());
  const [busy, setBusy] = useState(false);
  const [later, setLater] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => device.subscribe(() => setStatus(device.status())), []);

  // `hold` keeps it back while something else is asking the reader a question.
  if (!status.ask || later || hold) return null;

  async function answer(wantSync) {
    setBusy(true);
    setError('');
    try {
      const outcome = await device.answerAsk(wantSync);
      if (outcome === 'choice') {
        // The phone and the account hold different data: the Storage page
        // asks which to keep.
        navigate('/settings/storage');
      } else if (wantSync !== status.sync) {
        toast(wantSync ? t('Cloud sync is on') : t('Cloud sync is off'));
      }
    } catch (err) {
      if (wantSync && !status.sync) {
        // Turning it on needs the account; say so and leave the question up.
        setError(err && err.status === 401
          ? t('Sign in again, then try once more.')
          : t('Could not reach your account. Check your connection and try again.'));
      } else {
        // Could not be written: ask again next time rather than guess.
        setLater(true);
      }
    } finally {
      setBusy(false);
      setStatus(device.status());
    }
  }

  return (
    <div className="confirm-overlay" role="presentation">
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-label={t('Keep a backup in your account?')}>
        <h3 className="confirm-title">{t('Keep a backup in your account?')}</h3>
        <p className="confirm-message">
          {t('Your Salah log, personal challenges, charity and dua bookmarks are now saved on this phone, so they work without a connection. Cloud sync also keeps a copy in your account, so they are not lost if you change or lose your phone.')}
        </p>
        <p className="confirm-message">
          {t('You can change this later in Settings > Storage and sync.')}
        </p>
        {error && <p className="confirm-message owner-proof-error" role="alert">{error}</p>}
        <div className="confirm-actions confirm-actions-stack">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => answer(true)}>
            <span className="material-symbols-rounded" aria-hidden="true">check</span>
            {status.sync ? t('Keep Cloud sync on') : t('Turn Cloud sync on')}
          </button>
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => answer(false)}>
            {status.sync ? t('Turn Cloud sync off') : t('Keep Cloud sync off')}
          </button>
        </div>
      </div>
    </div>
  );
}
