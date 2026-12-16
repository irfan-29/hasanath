import { useEffect, useState } from 'react';
import { notifications } from '../../services/api';
import { t } from '../../i18n';

// Settings > Notifications > Post Notifications.
//
// Whose new posts this account is told about: everyone (the default), only
// its friends, or nobody. The choice is kept on the account, because the
// server decides who gets a notification when a post is published; so it
// applies on every device, and to the phone's notification shade as well as
// the bell in the app.
const CHOICES = [
  { value: 'everyone', label: () => t('From everyone'), hint: () => t('Any post or video shared in Hasanath') },
  { value: 'friends', label: () => t('Only from my friends'), hint: () => t('Posts and videos shared by your friends') },
  { value: 'off', label: () => t('Off'), hint: () => t('No notifications about new posts') },
];

export default function PostNotificationsPanel({ toast }) {
  // `choice` is empty until the account's own choice has been read: nothing is
  // shown as chosen that might not be.
  const [choice, setChoice] = useState('');
  // The list came from the copy kept on this device (no connection): it can
  // be read, but a change could not reach the server.
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    notifications.preferences()
      .then((data) => {
        if (!alive) return;
        setChoice(data.posts || 'everyone');
        setSaved(Boolean(data.fromKeptAnswer));
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const choose = async (value) => {
    if (busy || value === choice) return;
    const before = choice;
    setChoice(value);
    setBusy(true);
    try {
      const data = await notifications.savePreferences({ posts: value });
      setChoice(data.posts || value);
      setSaved(false);
    } catch {
      setChoice(before);
      if (toast) toast(t('Could not save that change.'), { kind: 'delete' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="form-section-title">{t('Post Notifications')}</div>

      <div className="tg-row tg-row-head">
        <div>
          <div className="tg-title">{t('New posts')}</div>
          <div className="tg-sub">{t('Choose whose new posts and videos you are told about.')}</div>
        </div>
      </div>

      <div className="tg-modules">
        {CHOICES.map((entry) => (
          <div className="tg-module" key={entry.value}>
            <label className="tg-row tg-row-module tg-row-wide">
              <input type="radio" name="post-notifications" checked={choice === entry.value}
                     disabled={!choice || busy || saved}
                     onChange={() => choose(entry.value)} />
              <span className="tg-check material-symbols-rounded" aria-hidden="true"></span>
              <span>
                <strong>{entry.label()}</strong>
                <em>{entry.hint()}</em>
              </span>
            </label>
          </div>
        ))}
      </div>
    </>
  );
}
