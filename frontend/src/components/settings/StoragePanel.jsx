import { useEffect, useState } from 'react';
import * as device from '../../services/device';
import { useConfirm } from '../ConfirmProvider';
import { t, tn } from '../../i18n';

// Settings > Storage and sync (Android app only).
//
// Whole sentences go to t(), never pieces of one: "Synced 5 minutes ago." is
// one sentence because another language orders those words differently.
//
// Two switches, both off until the reader turns them on:
//
//   Keep my data on this phone   the private modules are saved on the phone
//                                and work without a connection
//   Cloud sync                   a copy also goes to the account, a few
//                                minutes after each change
//
// With the first on and the second off, nothing private is sent anywhere, and
// the phone holds the only copy. The page says so plainly, because that is the
// one thing a reader must know before choosing it.

function ago(time) {
  if (!time) return '';
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 1) return t('Synced just now.');
  if (minutes < 60) return tn(minutes, 'Synced {n} minute ago.', 'Synced {n} minutes ago.');
  const hours = Math.round(minutes / 60);
  if (hours < 24) return tn(hours, 'Synced {n} hour ago.', 'Synced {n} hours ago.');
  const days = Math.round(hours / 24);
  return tn(days, 'Synced {n} day ago.', 'Synced {n} days ago.');
}

function problem(err) {
  if (err && err.status === 401) return t('Sign in again, then try once more.');
  if (err && err.message === 'storage') return t('Could not save on this phone. Free some storage and try again.');
  if (err && err.message === 'engine') return t('Could not load this part of the app. Check your connection and try again.');
  return t('Could not reach your account. Check your connection and try again.');
}

export default function StoragePanel({ toast }) {
  const ask = useConfirm();
  const [status, setStatus] = useState(device.status());
  const [busy, setBusy] = useState('');
  // Set when both this phone and the account have changes and the app cannot
  // tell which the reader wants: 'sync', 'off' or 'now' is what they were
  // doing when it came up.
  const [choiceFor, setChoiceFor] = useState('');

  useEffect(() => device.subscribe(() => setStatus(device.status())), []);
  // "5 minutes ago" should not sit still while the page is open.
  useEffect(() => {
    const tick = setInterval(() => setStatus(device.status()), 30000);
    return () => clearInterval(tick);
  }, []);

  if (!status.available) {
    return (
      <div className="wa-status wa-status-bad">
        <span className="material-symbols-rounded">info</span>
        {t('This is available in the Hasanath Android app, when you are signed in.')}
      </div>
    );
  }

  const say = (text, kind) => { if (toast) toast(text, kind ? { kind } : undefined); };

  async function run(name, work, done) {
    setBusy(name);
    try {
      const outcome = await work();
      if (outcome === 'choice') {
        setChoiceFor(name);
      } else {
        setChoiceFor('');
        if (done) say(done);
      }
    } catch (err) {
      say(problem(err), 'delete');
    } finally {
      setBusy('');
      setStatus(device.status());
    }
  }

  async function toggleDevice(on) {
    if (on) {
      const yes = await ask({
        title: t('Keep your data on this phone?'),
        message: t('Your Salah log, personal challenges, charity and dua bookmarks will be saved on this phone and will work without a connection. They will not be backed up unless you also turn on Cloud sync: if you uninstall the app, clear its data or lose this phone, they are lost.'),
        confirmLabel: t('Keep on this phone'),
      });
      if (!yes) return;
      await run('on', async () => { await device.turnOn(); return 'done'; }, t('Your data is now kept on this phone'));
      return;
    }
    const yes = await ask({
      title: t('Move your data back to your account?'),
      message: t('What is on this phone will be uploaded to your account and kept there, as before.'),
      confirmLabel: t('Move to my account'),
    });
    if (!yes) return;
    await run('off', () => device.turnOff(), t('Your data is back in your account'));
  }

  async function toggleSync(on) {
    await run('sync', () => device.setSync(on), on ? t('Cloud sync is on') : t('Cloud sync is off'));
  }

  async function choose(keep) {
    const yes = await ask(keep === 'phone'
      ? {
        title: t('Keep this phone’s data?'),
        message: t('The copy in your account will be replaced with what is on this phone.'),
        confirmLabel: t('Keep this phone’s'),
        danger: true,
      }
      : {
        title: t('Keep your account’s data?'),
        message: t('What is on this phone will be replaced with the copy in your account. Changes made only on this phone will be lost.'),
        confirmLabel: t('Keep my account’s'),
        danger: true,
      });
    if (!yes) return;
    const doing = choiceFor || 'now';
    if (doing === 'off') await run('off', () => device.turnOff(keep), t('Your data is back in your account'));
    else if (doing === 'sync') await run('sync', () => device.setSync(true, keep), t('Cloud sync is on'));
    else await run('now', () => device.syncNow(keep), t('Synced'));
  }

  const needsChoice = Boolean(choiceFor) || status.needsChoice;

  let line = '';
  if (status.on && status.sync) {
    if (status.syncing || busy === 'now') line = t('Syncing…');
    else if (status.changed) line = t('Changes are waiting and will sync in a few minutes.');
    else if (status.syncedAt) line = ago(status.syncedAt);
    else line = t('Nothing to sync yet.');
  }

  return (
    <>
      <div className="form-section-title">{t('On this phone')}</div>

      <div className="tg-row tg-row-head">
        <div>
          <div className="tg-title">{t('Keep my data on this phone')}</div>
          <div className="tg-sub">
            {t('Your Salah log, personal challenges, charity and dua bookmarks are saved on this phone and work without a connection. Friends’ challenges and posts stay online.')}
          </div>
        </div>
        <label className="tg-switch">
          <input type="checkbox" checked={status.on} disabled={Boolean(busy)}
                 onChange={(e) => toggleDevice(e.target.checked)}
                 aria-label={t('Keep my data on this phone')} />
          <span className="tg-slider"></span>
        </label>
      </div>

      {busy === 'on' && <p className="tg-sub storage-note">{t('Copying your data to this phone…')}</p>}
      {busy === 'off' && <p className="tg-sub storage-note">{t('Moving your data to your account…')}</p>}

      {status.on && (
        <>
          <div className="tg-row tg-row-head">
            <div>
              <div className="tg-title">{t('Cloud sync')}</div>
              <div className="tg-sub">
                {t('Keeps a copy in your account, sent a few minutes after you change something, and brings in changes from your other devices.')}
              </div>
            </div>
            <label className="tg-switch">
              <input type="checkbox" checked={status.sync} disabled={Boolean(busy)}
                     onChange={(e) => toggleSync(e.target.checked)}
                     aria-label={t('Cloud sync')} />
              <span className="tg-slider"></span>
            </label>
          </div>

          {!status.sync && !needsChoice && (
            <div className="wa-status wa-status-bad">
              <span className="material-symbols-rounded">warning</span>
              {t('Not backed up. This phone holds the only copy: if you uninstall the app, clear its data or lose the phone, your data is lost. Turn on Cloud sync to keep a copy in your account.')}
            </div>
          )}

          {needsChoice && (
            <div className="wa-status wa-status-bad storage-choice">
              <span className="material-symbols-rounded">warning</span>
              <div>
                {t('This phone and your account both have changes, and they cannot be combined. Which should be kept?')}
                <div className="storage-choice-actions">
                  <button type="button" className="btn btn-outline btn-sm" disabled={Boolean(busy)}
                          onClick={() => choose('phone')}>
                    {t('Keep this phone’s')}
                  </button>
                  <button type="button" className="btn btn-outline btn-sm" disabled={Boolean(busy)}
                          onClick={() => choose('cloud')}>
                    {t('Keep my account’s')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {status.sync && !needsChoice && (
            <div className={`wa-status ${status.error ? 'wa-status-bad' : 'wa-status-ok'}`}>
              <span className="material-symbols-rounded">{status.error ? 'warning' : 'check_circle'}</span>
              <span>{status.error || line}</span>
              <button type="button" className="btn btn-outline btn-sm" disabled={Boolean(busy) || status.syncing}
                      onClick={() => run('now', () => device.syncNow(), t('Synced'))}>
                <span className="material-symbols-rounded" aria-hidden="true">refresh</span>
                {t('Sync now')}
              </button>
            </div>
          )}

          <p className="tg-sub storage-note">
            {t('While your data is kept on this phone, hasanath.app in a browser shows the copy in your account, and Telegram messages about your Salah log and challenges are not sent from this phone.')}
          </p>
        </>
      )}
    </>
  );
}
