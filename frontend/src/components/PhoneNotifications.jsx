import { useCallback, useEffect, useState } from 'react';
import { t, tx } from '../i18n';

// Phone notifications, shown only inside the Hasanath Android app.
//
// The settings live on the phone, not on the server: prayer reminders are
// alarms the app schedules itself (they fire on the minute, even offline), and
// friend / announcement alerts come from the app checking the in-app
// notification list in the background. So this panel talks to the native
// bridge (window.HasanathAndroid) instead of the API, and renders nothing in a
// browser, where none of it applies.

const PRAYERS = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];
// Older versions of the app know one choice of three.
const TIMINGS = [
  { value: 'at', label: t('At prayer time') },
  { value: 'before', label: t('10 minutes before') },
  { value: 'both', label: t('10 minutes before and at prayer time') },
];
// From app 1.8: any mix of these, and the two gaps can be set.
const MOMENTS = [
  { key: 'before', minutes: 'beforeMin', label: t('Before prayer time'), hint: t('Time to get ready') },
  { key: 'at', label: t('At prayer time'), hint: t('When the time begins') },
  { key: 'after', minutes: 'afterMin', label: t('After prayer time'), hint: t('A nudge to log it') },
];
const MIN_STEP = 5;
const MIN_LOW = 5;
const MIN_HIGH = 60;

function bridge() {
  const b = typeof window !== 'undefined' ? window.HasanathAndroid : null;
  return b && typeof b.getNotificationSettings === 'function' ? b : null;
}

function read(b) {
  try {
    return JSON.parse(b.getNotificationSettings());
  } catch (err) {
    return null;
  }
}

export default function PhoneNotifications({ toast }) {
  const b = bridge();
  const [state, setState] = useState(() => (b ? read(b) : null));

  // Permissions can change in Android's own settings while the app is in the
  // background, so re-read whenever the page becomes visible again.
  const reload = useCallback(() => { if (b) setState(read(b)); }, [b]);
  useEffect(() => {
    if (!b) return undefined;
    const onVisible = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [b, reload]);

  if (!b || !state) return null;
  const s = state.settings;

  const save = (patch, { quiet = false } = {}) => {
    const next = { ...s, ...patch };
    try {
      b.setNotificationSettings(JSON.stringify(next));
    } catch (err) {
      if (toast) toast(t('Couldn\'t save notification settings'), { kind: 'delete' });
      return;
    }
    reload();
    if (toast && !quiet) toast(t('Notification settings updated'));
  };

  // The app reports `after` once it can remind at any mix of the three moments.
  const flexible = typeof s.after === 'boolean';
  const toggleMoment = (key) => {
    const next = { before: s.before, at: s.at, after: s.after, [key]: !s[key] };
    if (!next.before && !next.at && !next.after) {
      if (toast) toast(t('Keep at least one reminder time, or switch prayer reminders off'));
      return;
    }
    save(next);
  };
  // Tapping + or - several times in a row should not stack up messages.
  const stepMinutes = (field, by) => {
    const now = Number(s[field]) || 10;
    const snapped = by > 0 ? Math.floor(now / MIN_STEP) * MIN_STEP : Math.ceil(now / MIN_STEP) * MIN_STEP;
    const value = Math.max(MIN_LOW, Math.min(MIN_HIGH, snapped + by));
    if (value !== now) save({ [field]: value }, { quiet: true });
  };

  const togglePrayer = (name) => save({ prayers: { ...s.prayers, [name]: !s.prayers[name] } });

  return (
    <>
      <div className="form-section-title">{t('Phone Notifications')}</div>

      {!state.permission && (
        <div className="wa-status wa-status-bad">
          <span className="material-symbols-rounded">notifications_off</span>
          Notifications are turned off for Hasanath on this phone.{' '}
          <button type="button" className="btn btn-outline btn-sm"
                  onClick={() => { b.requestNotificationPermission(); setTimeout(reload, 1500); }}>
            <span className="material-symbols-rounded" aria-hidden="true">notifications_active</span>
            {t('Turn on')}
          </button>
        </div>
      )}

      <div className="tg-row tg-row-head">
        <div>
          <div className="tg-title">{t('Prayer reminders')}</div>
          <div className="tg-sub">{t('On the minute, from your Salah Timings location. Works offline.')}</div>
        </div>
        <label className="tg-switch">
          <input type="checkbox" checked={s.prayer} onChange={(e) => save({ prayer: e.target.checked })} />
          <span className="tg-slider"></span>
        </label>
      </div>

      {s.prayer && (
        <div className="tg-modules">
          <div className="tg-title tg-title-sm">{t('Remind me for')}</div>
          {PRAYERS.map((name) => (
            <div className="tg-module" key={name}>
              <label className="tg-row tg-row-module">
                <input type="checkbox" checked={Boolean(s.prayers[name])} onChange={() => togglePrayer(name)} />
                <span className="tg-check material-symbols-rounded" aria-hidden="true"></span>
                <span><strong>{t(name)}</strong></span>
              </label>
            </div>
          ))}

          <div className="tg-title tg-title-sm">{t('When')}</div>
          {flexible ? MOMENTS.map((moment) => {
            const on = Boolean(s[moment.key]);
            const minutes = moment.minutes ? Number(s[moment.minutes]) || 10 : 0;
            return (
              <div className="tg-module" key={moment.key}>
                <label className={`tg-row tg-row-module${moment.minutes ? ' tg-row-minutes' : ''}`}>
                  <input type="checkbox" checked={on} onChange={() => toggleMoment(moment.key)} />
                  <span className="tg-check material-symbols-rounded" aria-hidden="true"></span>
                  <span>
                    <strong>{moment.label}</strong>
                    <em>{moment.hint}</em>
                  </span>
                </label>
                {moment.minutes && on && (
                  <div className="tg-minutes" role="group" aria-label={moment.key === 'after' ? t('Minutes after prayer time') : t('Minutes before prayer time')}>
                    <button type="button" className="tg-minutes-btn" aria-label={t('Fewer minutes')}
                            disabled={minutes <= MIN_LOW} onClick={() => stepMinutes(moment.minutes, -MIN_STEP)}>
                      &minus;
                    </button>
                    <span className="tg-minutes-value">{tx('{minutes} min', {
  minutes: minutes,
})}</span>
                    <button type="button" className="tg-minutes-btn" aria-label={t('More minutes')}
                            disabled={minutes >= MIN_HIGH} onClick={() => stepMinutes(moment.minutes, MIN_STEP)}>
                      +
                    </button>
                  </div>
                )}
              </div>
            );
          }) : TIMINGS.map((opt) => (
            <div className="tg-module" key={opt.value}>
              <label className="tg-row tg-row-module">
                <input type="radio" name="prayer-timing" checked={s.timing === opt.value}
                       onChange={() => save({ timing: opt.value })} />
                <span className="tg-check material-symbols-rounded" aria-hidden="true"></span>
                <span><strong>{opt.label}</strong></span>
              </label>
            </div>
          ))}

          {!state.exactAlarms && (
            <div className="wa-status wa-status-bad">
              <span className="material-symbols-rounded">schedule</span>
              Reminders may arrive a few minutes late.{' '}
              <button type="button" className="btn btn-outline btn-sm"
                      onClick={() => b.requestExactAlarms()}>
                <span className="material-symbols-rounded" aria-hidden="true">alarm</span>
                {t('Allow exact timing')}
              </button>
            </div>
          )}

          {state.nextReminder && (
            <div className="wa-status wa-status-ok">
              <span className="material-symbols-rounded">alarm</span>
              {tx('Next reminder: {nextReminder}', {
  nextReminder: state.nextReminder,
})}
            </div>
          )}
          {state.needsLocation && (
            <div className="wa-status wa-status-bad">
              <span className="material-symbols-rounded">location_off</span>
              {t('Choose your location in Salah Timings to get prayer reminders.')}
            </div>
          )}
        </div>
      )}

      <div className="tg-row tg-row-head">
        <div>
          <div className="tg-title">{t('Friends & challenges')}</div>
          <div className="tg-sub">{t('Friend requests, challenge invites and replies. May take up to 15 minutes.')}</div>
        </div>
        <label className="tg-switch">
          <input type="checkbox" checked={s.social} onChange={(e) => save({ social: e.target.checked })} />
          <span className="tg-slider"></span>
        </label>
      </div>

      {/* Ayah of the Day at a chosen time: shown when the app reports `ayah` in its settings. */}
      {typeof s.ayah === 'boolean' && (
        <>
          <div className="tg-row tg-row-head">
            <div>
              <div className="tg-title">{t('Ayah of the Day')}</div>
              <div className="tg-sub">{t('One ayah a day in your translation, at the time you choose')}</div>
            </div>
            <label className="tg-switch">
              <input type="checkbox" checked={s.ayah} onChange={(e) => save({ ayah: e.target.checked })} />
              <span className="tg-slider"></span>
            </label>
          </div>
          {s.ayah && (
            <div className="tg-modules">
              <div className="form-floating tg-time">
                <input className="form-control" type="time" id="phone-ayah-time" value={s.ayahTime || '05:30'}
                       onChange={(e) => { if (e.target.value) save({ ayahTime: e.target.value }); }} />
                <label htmlFor="phone-ayah-time">{t('Send at')}</label>
              </div>
            </div>
          )}
        </>
      )}

      <div className="tg-row tg-row-head">
        <div>
          <div className="tg-title">{t('Announcements')}</div>
          <div className="tg-sub">{t('News and updates from Hasanath')}</div>
        </div>
        <label className="tg-switch">
          <input type="checkbox" checked={s.announcements} onChange={(e) => save({ announcements: e.target.checked })} />
          <span className="tg-slider"></span>
        </label>
      </div>

      <div className="wa-test-form tg-panel">
        <button type="button" className="btn btn-outline" onClick={() => b.testNotification()}>
          <span className="material-symbols-rounded">notifications_active</span>
          {t('Send a test notification')}
        </button>
        <button type="button" className="btn btn-outline" onClick={() => b.openSystemNotificationSettings()}>
          <span className="material-symbols-rounded">settings</span>
          {t('Phone settings')}
        </button>
      </div>
    </>
  );
}
