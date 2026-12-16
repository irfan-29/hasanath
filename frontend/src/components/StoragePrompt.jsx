import { useEffect, useState } from 'react';
import * as device from '../services/device';
import { useToast } from './ToastProvider';
import { t } from '../i18n';

// Asked once per account on a phone, after the app has taken its first copy of
// the account's private data (services/device): whether to keep Cloud sync on.
//
// Cloud sync starts on, so the reader's data is backed up from the first
// minute; this says so and lets them choose otherwise. It is its own dialog
// rather than the app's confirm box because both answers are real choices:
// tapping outside it decides nothing, and it comes back on the next start
// until one of the two buttons has been pressed.
// `hold` keeps it back while something else is asking the reader a question.
export default function StoragePrompt({ hold = false }) {
  const toast = useToast();
  const [status, setStatus] = useState(device.status());
  const [busy, setBusy] = useState(false);
  const [later, setLater] = useState(false);

  useEffect(() => device.subscribe(() => setStatus(device.status())), []);

  if (!status.ask || later || hold) return null;

  async function answer(keepOn) {
    setBusy(true);
    try {
      const outcome = await device.answerAsk(keepOn);
      if (!keepOn && outcome === 'done') toast(t('Cloud sync is off'));
    } catch (err) {
      // Could not be written: ask again next time rather than guess.
      setLater(true);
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
        <div className="confirm-actions confirm-actions-stack">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => answer(true)}>
            <span className="material-symbols-rounded" aria-hidden="true">check</span>
            {t('Keep Cloud sync on')}
          </button>
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => answer(false)}>
            {t('Turn Cloud sync off')}
          </button>
        </div>
      </div>
    </div>
  );
}
