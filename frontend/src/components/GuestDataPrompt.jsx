import { useEffect, useRef, useState } from 'react';
import * as device from '../services/device';
import { useToast, useErrorToast } from './ToastProvider';
import { t } from '../i18n';

// The private modules work without an account, from a copy kept on the
// device (services/device). Two things follow, and both are here.
//
// 1. The first time a guest saves anything, they are told where it is kept
//    and how to keep it safe. Once per device, in a popup, not a question.
//
// 2. When somebody signs in on a device that holds a guest's copy, it is
//    added to their account. An account that holds nothing takes it without
//    a word more than "it is in your account now": that is a person who used
//    the app first and made an account after. An account that already holds
//    something is asked, because the device may have been someone else's;
//    "Not now" leaves the copy on the device, where it is offered again at
//    the next sign-in. Nothing the account holds is ever changed by it.
//
// `hold` keeps the question back while something else is asking. `onAdded`
// lets the shell show the pages afresh, since what they show has changed.
export default function GuestDataPrompt({ hold = false, onAdded }) {
  const toast = useToast();
  const fail = useErrorToast();
  const [status, setStatus] = useState(device.status());
  const [busy, setBusy] = useState(false);
  // Whether adding it has been tried since it started waiting.
  const tried = useRef(false);

  useEffect(() => device.subscribe(() => setStatus(device.status())), []);

  useEffect(() => {
    const told = () => toast(
      t('Saved on this device. Sign in any time to back it up and use it on your other devices.'),
      { duration: 7000 },
    );
    window.addEventListener('hasanath:guest-first-save', told);
    return () => window.removeEventListener('hasanath:guest-first-save', told);
  }, [toast]);

  async function add(agreed) {
    setBusy(true);
    try {
      const result = await device.carryGuest(agreed);
      if (result.outcome === 'done') {
        toast(t('What you saved on this device is now in your account.'), { duration: 6000 });
        if (onAdded) onAdded();
      }
    } catch (err) {
      fail(t('Could not add it to your account. It is still on this device.'));
    } finally {
      setBusy(false);
      setStatus(device.status());
    }
  }

  // Waiting, and nothing else asking: see whether the account can simply take
  // it. If it cannot, carryGuest leaves the state at 'asking'. Tried once:
  // after a failure the state goes back to 'waiting', and trying again there
  // and then would go round for ever. The next time the app opens is soon
  // enough.
  useEffect(() => {
    if (status.carry === '') tried.current = false;
  }, [status.carry]);
  useEffect(() => {
    if (status.carry !== 'waiting' || status.guest || hold || tried.current) return;
    tried.current = true;
    add(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.carry, status.guest, hold]);

  if (hold || status.carry !== 'asking') return null;

  return (
    <div className="confirm-overlay" role="presentation">
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-label={t('Add what is on this device to your account?')}>
        <h3 className="confirm-title">{t('Add what is on this device to your account?')}</h3>
        <p className="confirm-message">
          {t('Before you signed in, a Salah log, challenges, charity or saved duas were kept on this device. They can be added to your account.')}
        </p>
        <p className="confirm-message">
          {t('Nothing in your account is changed: where it already has an entry, that one is kept.')}
        </p>
        <div className="confirm-actions confirm-actions-stack">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => add(true)}>
            <span className="material-symbols-rounded" aria-hidden="true">check</span>
            {t('Add to my account')}
          </button>
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => device.carryLater()}>
            {t('Not now')}
          </button>
        </div>
      </div>
    </div>
  );
}
