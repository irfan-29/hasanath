import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Loader from '../components/Loader';
import GuestNote from '../components/GuestNote';
import { salah as api } from '../services/api';
import { useSession } from '../hooks/useSession.jsx';
import { useToast, useErrorToast } from '../components/ToastProvider';
import { prayerLabel } from '../utils/prayers';
import { t, tn, tx, locale, dirIcon } from '../i18n';

// Qaza: the prayers still to be made up.
//
// Every one of the five logged as "Not Prayed" is here, the newest first,
// until it is marked as made up, which writes "Qaza" for that prayer on that
// day (an ordinary POST /api/salah). Nothing else is kept: the list is the
// log, read by api/services/stats.js (buildSalahOwed).

const QAZA = 'Qaza';

const dayTitle = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12).toLocaleDateString(locale('en-GB'), {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
};
const dayShort = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12).toLocaleDateString(locale('en-GB'), { day: 'numeric', month: 'short' });
};

export default function QazaPage() {
  const { isLoggedIn } = useSession();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  // The prayer being marked ("2027-01-01 Fajr"), so its button cannot be
  // pressed twice.
  const [saving, setSaving] = useState('');
  const toast = useToast();
  const fail = useErrorToast();

  const load = useCallback(async () => {
    try {
      setData(await api.owed());
      setError('');
    } catch (err) {
      setError(t('Could not load your salah history.'));
    }
  }, []);

  // Not before the shell knows who answers: the server for an account in a
  // browser, this device for a guest and for the app.
  useEffect(() => { if (isLoggedIn !== null) load(); }, [isLoggedIn, load]);

  async function madeUp(item) {
    const key = `${item.date} ${item.name}`;
    if (saving) return;
    setSaving(key);
    try {
      await api.record({ date: item.date, name: item.name, value: QAZA });
      toast(t('{prayer} of {day} marked as made up', { prayer: prayerLabel(item.name, item.date), day: dayShort(item.date) }));
      await load();
    } catch (err) {
      fail(t('Could not save that change.'));
    } finally {
      setSaving('');
    }
  }

  const header = (
    <div className="page-header">
      <Link to="/salah" className="settings-back-link">
        <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_back')}</span>
        {t('Salah Tracker')}
      </Link>
      <h1>{t('Qaza')}</h1>
      <p>{t('The prayers you logged as not prayed, to make up when you can.')}</p>
    </div>
  );

  if (isLoggedIn === null || (!data && !error)) {
    return <>{header}<Loader variant="page" label={t('Loading…')} /></>;
  }

  // A heading for each day, its prayers under it.
  const days = [];
  for (const item of (data && data.items) || []) {
    const last = days[days.length - 1];
    if (last && last.date === item.date) last.items.push(item);
    else days.push({ date: item.date, items: [item] });
  }
  const counts = ((data && data.prayers) || []).filter((prayer) => prayer.count > 0);

  return (
    <>
      {header}

      {error && <div className="auth-alert" role="alert"><span className="material-symbols-rounded">error</span>{error}</div>}

      {data && (
        <div className="qaza-page">
          <section className="container1 qaza-summary">
            <div className="qaza-total">
              <strong>{data.total}</strong>
              <span>{tn(data.total, 'prayer to make up', 'prayers to make up')}</span>
            </div>
            {counts.length > 0 && (
              <div className="qaza-counts">
                {counts.map((prayer) => (
                  <span className="qaza-count" key={prayer.name}>
                    {prayerLabel(prayer.name)}
                    <strong>{prayer.count}</strong>
                  </span>
                ))}
              </div>
            )}
            {/* What the button does, said once: the page's own heading is
                not shown on a phone. */}
            {data.total > 0 && (
              <p className="qaza-made">{t('When you have prayed one, press Made up. It is then logged as Qaza for that day.')}</p>
            )}
            {data.made > 0 && (
              <p className="qaza-made">{tx('Made up so far: {count}', { count: <strong>{data.made}</strong> })}</p>
            )}
          </section>

          {days.length === 0 ? (
            <section className="container1 qaza-empty">
              <span className="material-symbols-rounded" aria-hidden="true">task_alt</span>
              <p>{t('Nothing to make up.')}</p>
              <small>{t('A prayer logged as Not Prayed is listed here until you mark it as made up.')}</small>
            </section>
          ) : (
            <section className="container1 qaza-list">
              {days.map((day) => (
                <div className="qaza-day" key={day.date}>
                  {/* The day opens in the tracker, where anything about it can
                      be changed. */}
                  <Link className="qaza-day-title" to={`/salah?date=${day.date}`}>{dayTitle(day.date)}</Link>
                  {day.items.map((item) => {
                    const key = `${item.date} ${item.name}`;
                    return (
                      <div className="qaza-row" key={key}>
                        <span className="qaza-row-name">{prayerLabel(item.name, item.date)}</span>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={Boolean(saving)}
                          onClick={() => madeUp(item)}
                        >
                          {saving === key ? t('Saving…') : t('Made up')}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
              {data.more > 0 && (
                <p className="qaza-more">{tn(data.more, 'And {n} older one, shown once these are made up.', 'And {n} older ones, shown once these are made up.')}</p>
              )}
            </section>
          )}
        </div>
      )}

      <GuestNote />
    </>
  );
}
