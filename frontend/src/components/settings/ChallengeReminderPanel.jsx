import { useEffect, useState } from 'react';
import { notifications } from '../../services/api';
import { t } from '../../i18n';

// Settings > Notifications > Challenge Reminder.
//
// At the chosen time each evening, if any challenge is not yet checked in for
// today, one notification lists them (in the bell, on the phone through the
// Android app, and on Telegram when its challenge messages are on). Nothing
// is sent when everything is done. Kept on the account, with this browser's
// timezone, because the server decides when the evening has come.
const CHOICES = [
  { value: '20:00', label: () => t('8:00 PM') },
  { value: '21:00', label: () => t('9:00 PM') },
  { value: '22:00', label: () => t('10:00 PM') },
  { value: 'off', label: () => t('Off') },
];

function browserTimezone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
}

export default function ChallengeReminderPanel({ toast }) {
  const [choice, setChoice] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    notifications.preferences()
      .then((data) => {
        if (!alive) return;
        setChoice(data.challengeReminder || '21:00');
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
      const data = await notifications.savePreferences({ challengeReminder: value, timezone: browserTimezone() });
      setChoice(data.challengeReminder || value);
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
      <div className="form-section-title">{t('Challenge Reminder')}</div>

      <div className="tg-row tg-row-head">
        <div>
          <div className="tg-title">{t('Remind me to check in')}</div>
          <div className="tg-sub">{t('If a challenge is not checked in by this time, you get a reminder: one listing your own, and one for each friend challenge saying how your friends are doing. Nothing is sent when all are done.')}</div>
        </div>
      </div>

      <div className="tg-modules">
        {CHOICES.map((entry) => (
          <div className="tg-module" key={entry.value}>
            <label className="tg-row tg-row-module tg-row-wide">
              <input type="radio" name="challenge-reminder" checked={choice === entry.value}
                     disabled={!choice || busy || saved}
                     onChange={() => choose(entry.value)} />
              <span className="tg-check material-symbols-rounded" aria-hidden="true"></span>
              <span>
                <strong>{entry.label()}</strong>
              </span>
            </label>
          </div>
        ))}
      </div>
    </>
  );
}
