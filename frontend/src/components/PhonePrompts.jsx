import { useEffect, useState } from 'react';
import * as prompts from '../services/phonePrompts';
import { t } from '../i18n';

// What the Android app asks about the phone itself, in the app's own dialog:
// may it send notifications, may it remind exactly on time, should Hasanath
// links open in the app. The app raises the question (services/phonePrompts)
// and this asks it, one at a time, when nothing else is asking. Like the
// backup question (StoragePrompt) both answers are real choices, so tapping
// outside decides nothing.
//
// `hold` keeps it back: the first-time setup asks about notifications on a
// page of its own, in its own time, so the question must not come up over
// its first page as Android's dialog used to.

function phoneState() {
  try {
    const b = window.HasanathAndroid;
    const state = b && typeof b.getNotificationSettings === 'function' ? JSON.parse(b.getNotificationSettings()) : null;
    return state && typeof state === 'object' ? state : null;
  } catch {
    return null;
  }
}

// A question that answered itself while it waited is not put to the reader:
// true or false is the answer to give, null means ask.
function settled(kind) {
  const state = phoneState();
  if (kind === 'notifications') {
    // Allowed on the setup's own page: "yes", so the app goes on to the timing.
    if (state && state.permission === true) return true;
    // Asked there, and the reader said not now.
    if (prompts.wasAskedInSetup('notifications')) return false;
  }
  if (kind === 'exactAlarms' && state) {
    // Nothing to ask once it is allowed, or with prayer reminders off.
    if (state.exactAlarms === true) return false;
    if (state.settings && state.settings.prayer === false) return false;
  }
  return null;
}

function words(kind) {
  if (kind === 'notifications') {
    return {
      title: t('Prayer reminders'),
      message: t('Get a notification at each prayer time, plus friend requests and challenge invites. You can choose exactly which ones in Settings.'),
      yes: t('Turn on'),
      icon: 'notifications_active',
    };
  }
  if (kind === 'exactAlarms') {
    return {
      title: t('On-time reminders'),
      message: t('To remind you exactly at each prayer time, Hasanath needs the “Alarms & reminders” permission. Without it, reminders can arrive several minutes late.'),
      yes: t('Allow exact timing'),
      icon: 'alarm',
    };
  }
  return {
    title: t('Open Hasanath links here?'),
    message: t('Some Hasanath links still open in the browser. On the next screen, turn on “Open supported links” and tick every address under “Supported web addresses”.'),
    yes: t('Turn on'),
    icon: 'link',
  };
}

export default function PhonePrompts({ hold = false }) {
  const [waiting, setWaiting] = useState(prompts.pending());
  useEffect(() => prompts.subscribe(() => setWaiting(prompts.pending())), []);

  const kind = hold ? '' : waiting[0] || '';
  const already = kind ? settled(kind) : null;
  useEffect(() => {
    if (kind && already !== null) prompts.answer(kind, already);
  }, [kind, already]);

  if (!kind || already !== null) return null;
  const say = words(kind);

  return (
    <div className="confirm-overlay" role="presentation">
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-label={say.title}>
        <h3 className="confirm-title">{say.title}</h3>
        <p className="confirm-message">{say.message}</p>
        <div className="confirm-actions confirm-actions-stack">
          <button type="button" className="btn btn-primary" onClick={() => prompts.answer(kind, true)}>
            <span className="material-symbols-rounded" aria-hidden="true">{say.icon}</span>
            {say.yes}
          </button>
          <button type="button" className="btn btn-outline" onClick={() => prompts.answer(kind, false)}>
            {t('Not now')}
          </button>
        </div>
      </div>
    </div>
  );
}
