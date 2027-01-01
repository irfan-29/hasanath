import { useCallback, useEffect, useState } from 'react';
import PageSettings from '../components/PageSettings';
import { Link } from 'react-router-dom';
import { api as http, salah as api } from '../services/api';
import { useSession } from '../hooks/useSession.jsx';
import { useToast, useErrorToast } from '../components/ToastProvider';
import Loader from '../components/Loader';
import DateField from '../components/DateField';
import FormSelect from '../components/FormSelect';
import { localDateKey, shiftDateKey } from '../utils/date';
import { t, dayLabel, dirIcon } from '../i18n';
import useFillScreen from '../hooks/useFillScreen';

const CORE_PRAYERS = ['Fajr', 'Zuhur', 'Asar', 'Magrib', 'Isha'];

// Drawn before the first response arrives, so the card does not jump from an
// empty box to five rows. The server's list replaces it, custom salah included.
const FALLBACK_PRAYERS = CORE_PRAYERS.map((name) => ({ name, core: true }));

// Same idea for the status menu. These are the four standard values the server
// always offers plus the seeded "Others"; the real list arrives with the day.
const FALLBACK_OPTIONS = [
  { value: 'In Jamath', label: t('In Jamath'), bucket: 'good', locked: true },
  { value: 'On Time', label: t('On Time'), bucket: 'good', locked: true },
  { value: 'Late', label: t('Late'), bucket: 'late', locked: true },
  { value: 'Not Prayed', label: t('Not Prayed'), bucket: 'missed', locked: true },
  { value: 'Others', label: t('Others'), bucket: 'good', locked: false },
];

// The timings page says "Asr" and "Maghrib"; the tracker stores "Asar" and
// "Magrib". Both sides name the same prayer when the active one is looked up.
const PRAYER_KEYS = {
  Fajr: 'fajr',
  Zuhur: 'dhuhr',
  Asar: 'asr',
  Magrib: 'maghrib',
  Isha: 'isha',
};

// The stored values predate the landing page's transliterations. Keep the
// stored API names and show the familiar English spellings.
const PRAYER_LABELS = {
  Fajr: 'Fajr',
  Zuhur: 'Dhuhr',
  Asar: 'Asr',
  Magrib: 'Maghrib',
  Isha: 'Isha',
};

// Where each fard prayer's opening time appears in the timings payload. The
// tracker stores "Zuhur" while the timings page says "Dhuhr", or "Jummah" on a
// Friday, so both names are looked up.
const OPENING_TYPES = {
  fajr: ['Fajr'],
  dhuhr: ['Jummah', 'Dhuhr'],
  asr: ['Asr'],
  maghrib: ['Maghrib'],
  isha: ['Isha'],
};

// Opening times in the reader's chosen clock ("5:12 PM" or "17:12"), taken
// ready-made from the timings payload so both pages show the same time.
function openingTimes(details) {
  const byType = new Map((details.prayerTimes || []).map((row) => [row.timeType, row.time]));
  const out = {};
  Object.entries(OPENING_TYPES).forEach(([key, types]) => {
    const found = types.map((type) => byType.get(type)).find(Boolean);
    if (found) out[key] = found;
  });
  return out;
}

// Friday's midday prayer is Jumu'ah. The stored name stays "Zuhur" so history
// and counts are unaffected; only the label shown to the reader changes.
function prayerLabel(prayer, dateKey) {
  if (prayer === 'Zuhur') {
    const [y, m, d] = String(dateKey).split('-').map(Number);
    if (new Date(y, m - 1, d).getDay() === 5) return t('Jummah');
  }
  // t() knows the five prayers; a salah the reader named themselves comes
  // back as they wrote it.
  return t(PRAYER_LABELS[prayer] || prayer);
}

// Drives the row's icon and colour. The displayed text is always the exact
// value the reader logged ("In Jamath" stays "In Jamath"), never a paraphrase.
// Custom values get their look from what they mean to the stats, not from
// their name, so adding "Others" needs no code change here.
const EMPTY_STATUS = { key: 'empty', icon: 'radio_button_unchecked' };

function statusMeta(option) {
  if (!option) return EMPTY_STATUS;
  if (option.value === 'In Jamath') return { key: 'jamah', icon: 'groups' };
  switch (option.bucket) {
    case 'good': return { key: 'ontime', icon: 'check_circle' };
    case 'late': return { key: 'late', icon: 'schedule' };
    case 'missed': return { key: 'missed', icon: 'cancel' };
    default: return { key: 'other', icon: 'more_horiz' };
  }
}

function SalahRing({ completed, total }) {
  const radius = 46;
  const circumference = 2 * Math.PI * radius;
  const safeTotal = Math.max(Number(total) || 0, 1);
  const progress = Math.min(Math.max(Number(completed) || 0, 0), safeTotal) / safeTotal;

  return (
    <div className="salah-ring" role="img" aria-label={t('{done} of {total} prayers logged', { done: completed, total })}>
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <defs>
          <linearGradient id="salah-ring-gradient" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="var(--accent-fill-2)" />
            <stop offset="1" stopColor="#e6bd74" />
          </linearGradient>
        </defs>
        <circle className="salah-ring-track" cx="60" cy="60" r={radius} />
        <circle
          className="salah-ring-fill" cx="60" cy="60" r={radius}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - progress)}
        />
      </svg>
      <div className="salah-ring-label">
        <strong>{completed}</strong>
        <span>/ {total}</span>
        <em>{t('prayers')}</em>
      </div>
    </div>
  );
}

// Salah is account-only. Its overview shows the selected day's report, and
// choosing a status writes that prayer immediately - there is no second form.
// The ring on a phone (see "Salah: down to the foot of the screen" in
// styles.css). It has its regular size, and grows when the screen has room
// to spare. When the day is a little too tall for the screen, the ring gives
// up to a third of its size so that nothing scrolls. When it is much too
// tall (prayers of one's own added to the five), shrinking the ring would
// not save the scrolling, so it keeps its regular size: it used to drop to
// its smallest there, a coin above a long list.
const RING_REGULAR = 156;
const RING_LEAST = 100;
function fitRing(el, room) {
  const body = el.querySelector('.salah-overview-body');
  const list = body ? body.querySelector('.salah-prayer-statuses') : null;
  if (!body || !list) return;
  const gap = parseFloat(getComputedStyle(body).rowGap) || 0;
  // Everything in the day except the ring's own row.
  const ringRow = body.clientHeight - list.offsetHeight - gap;
  const other = el.offsetHeight - ringRow;
  const next = room >= other + RING_LEAST && room < other + RING_REGULAR ? 'tight' : '';
  if ((el.getAttribute('data-ring') || '') !== next) {
    if (next) el.setAttribute('data-ring', next);
    else el.removeAttribute('data-ring');
  }
}

export default function SalahPage() {
  const { isLoggedIn } = useSession();
  const toast = useToast();
  // On a phone the day's ring and prayers reach the foot of the screen.
  const fill = useFillScreen(fitRing);

  // Local calendar day, not UTC: a reader east of UTC was opening the tracker
  // on yesterday's date until their offset had passed.
  const [findDate, setFindDate] = useState(localDateKey);
  // Salah records what has already happened. The selector stops at today so a
  // prayer cannot be filed against a day that has not begun. Held in state and
  // refreshed just after midnight, so a page left open overnight does not keep
  // the new day's prayers locked out.
  const [todayKey, setTodayKey] = useState(() => localDateKey());
  useEffect(() => {
    let timer;
    const schedule = () => {
      const now = new Date();
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
      timer = window.setTimeout(() => {
        setTodayKey(localDateKey());
        schedule();
      }, midnight.getTime() - now.getTime());
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, []);

  // One day, one row: prayers, the account's values, and one status per prayer.
  const [history, setHistory] = useState({
    loading: true,
    label: '',
    prayers: FALLBACK_PRAYERS,
    options: FALLBACK_OPTIONS,
    values: [],
  });
  const [savingName, setSavingName] = useState('');
  // A day that could not be loaded is said in the page, where the day would
  // be. What a tap could not do is a popup, in view wherever the page is
  // scrolled to (it used to be a strip above the ring).
  const [loadError, setLoadError] = useState('');
  const setError = useErrorToast();
  // Today's prayer times, from the source the timings page uses: which window
  // is open now (the highlight), which fard prayers have begun at the saved
  // place, and when the next one opens. Null until they arrive, and for any day
  // that is not today - a past day is a record, not a clock.
  const [clock, setClock] = useState(null);

  const load = useCallback(async (forDate) => {
    setHistory((h) => ({ ...h, loading: true }));
    try {
      const data = await api.list(forDate);
      setHistory({
        loading: false,
        label: data.date,
        prayers: data.prayers || FALLBACK_PRAYERS,
        options: data.options || FALLBACK_OPTIONS,
        values: data.values || [],
      });
      setLoadError('');
    } catch (err) {
      setHistory((h) => ({ ...h, loading: false, label: '' }));
      setLoadError(t('Could not load your salah history.'));
    }
  }, []);

  useEffect(() => { load(findDate); }, [findDate, load]);

  // The active prayer and the opening times come from the same times the
  // timings page shows, so the two surfaces cannot disagree. A marker is
  // trusted only for the day its times were calculated for: close to midnight
  // the saved place and the browser can be on different days.
  useEffect(() => {
    if (!isLoggedIn || findDate !== todayKey) {
      setClock(null);
      return undefined;
    }
    let cancelled = false;
    let timer;
    const read = async () => {
      try {
        const payload = await http.get('/salah-timings');
        if (cancelled) return;
        const details = payload && payload.details;
        if (!details || details.dateKey !== findDate) {
          setClock(null);
          return;
        }
        setClock({
          dateKey: details.dateKey,
          activePrayer: details.activePrayer || '',
          started: details.started || null,
          opens: openingTimes(details),
        });
        // Ask again when the next prayer opens, so its row unlocks on its own
        // time and the highlight moves on. Nothing polls between prayers.
        const wait = Number(details.nextChangeInMinutes);
        if (details.started && Number.isFinite(wait) && wait >= 0) {
          timer = window.setTimeout(read, (wait + 1) * 60000);
        }
      } catch (err) {
        // Times are a courtesy: if they cannot be read, no row is closed.
        if (!cancelled) setClock(null);
      }
    };
    read();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isLoggedIn, findDate, todayKey]);

  const activePrayer = clock && clock.dateKey === findDate ? clock.activePrayer : '';
  const started = clock && clock.dateKey === findDate ? clock.started : null;

  const prayers = history.prayers.length ? history.prayers : FALLBACK_PRAYERS;
  const options = history.options.length ? history.options : FALLBACK_OPTIONS;
  const values = prayers.map((_, index) => history.values[index] || '');
  const statusByName = new Map(prayers.map((prayer, index) => [prayer.name, values[index]]));
  const optionByValue = new Map(options.map((option) => [option.value, option]));
  const loggedCount = prayers.filter((prayer) => {
    const option = optionByValue.get(statusByName.get(prayer.name));
    return Boolean(option) && option.bucket !== 'missed';
  }).length;

  // One tap per prayer. A real status is written through the record route;
  // "Not logged" clears the slot. The API returns the whole day, which keeps
  // the ring and badge in step without a second GET.
  async function updateStatus(prayer, nextValue) {
    if (savingName || history.loading) return;
    if (findDate > todayKey) {
      setError(t('A prayer cannot be logged for a future day.'));
      return;
    }
    if (nextValue === (statusByName.get(prayer) || '')) return;

    setSavingName(prayer);
    setError('');
    try {
      const payload = { date: findDate, name: prayer };
      const data = nextValue
        ? await api.record({ ...payload, value: nextValue })
        : await api.clear(payload);
      setHistory((h) => ({
        ...h,
        label: data.date,
        prayers: data.prayers || h.prayers,
        options: data.options || h.options,
        values: data.values || [],
      }));
      toast(nextValue
        ? t('{prayer} logged', { prayer: prayerLabel(prayer, findDate) })
        : t('{prayer} cleared', { prayer: prayerLabel(prayer, findDate) }));
    } catch (err) {
      const code = err?.body?.error;
      setError(code === 'future-date'
        ? t('A prayer cannot be logged for a future day.')
        : code === 'not-started'
          ? t('{prayer} has not started yet.', { prayer: prayerLabel(prayer, findDate) })
          : code === 'unknown-value' || code === 'unknown-prayer'
            ? t('That prayer or status is no longer available. Reload the page.')
            : t('Could not save that change.'));
    } finally {
      setSavingName('');
    }
  }

  if (isLoggedIn === null) {
    return <Loader variant="page" label={t('Loading Salah Tracker')} />;
  }

  // Guests get the same page header + single gate as Challenges, Charity and
  // Notifications. The logging card belongs to the form only; wrapping the
  // gate in it produced a card inside a card under a "Log Salah" heading that
  // had nothing to do with the message.
  if (isLoggedIn === false) {
    return (
      <>
        <div className="page-header">
          <h1>{t('Salah Tracker')}</h1>
          <p>{t('Log and review your daily prayers')}</p>
        </div>
        <div className="gate-notice">
          <span className="gate-icon material-symbols-rounded" aria-hidden="true">lock</span>
          <div className="gate-body">
            <h2 className="gate-title">{t('Sign in to log your prayers')}</h2>
            <p className="gate-text">
              {t('Recording which prayers you kept is personal, so it needs an account to keep your history safe. Everything else stays open.')}
            </p>
            <div className="gate-actions">
              <a href="/login" className="btn btn-primary">
                <span className="material-symbols-rounded" aria-hidden="true">login</span>
                {t('Sign in to continue')}
              </a>
              <a href="/register" className="btn btn-outline">
                <span className="material-symbols-rounded" aria-hidden="true">person_add</span>
                {t('Create account')}
              </a>
            </div>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="page-header">
        <h1>{t('Salah Tracker')}</h1>
        <p>{t('Log and review your daily prayers')}</p>
      </div>

      {isLoggedIn && (
        <div ref={fill} className="container1 salah-overview is-flat">
          <div className="salah-overview-head">
            {/*
              The date is the selector, centred between the two arrows: the
              arrows step one day at a time, and the date itself still opens
              the app's own calendar for a jump to any day. The stats line sits
              below, so the day stays the one thing in the middle of the card.
            */}
            <div className="salah-overview-day">
              <span className="salah-overview-kicker">{t('Selected day')}</span>
              <div className="day-nav">
                <button
                  type="button"
                  className="day-nav-arrow"
                  aria-label={t('Previous day')}
                  onClick={() => setFindDate(shiftDateKey(findDate, -1))}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('chevron_left')}</span>
                </button>
                <DateField
                  id="selected-day"
                  className="salah-day-picker"
                  triggerIcon={null}
                  valueLabel={history.loading ? t('Loading…') : (dayLabel(findDate, history.label) || t('Choose a date'))}
                  value={findDate}
                  max={todayKey}
                  onChange={setFindDate}
                />
                <button
                  type="button"
                  className="day-nav-arrow"
                  aria-label={t('Next day')}
                  disabled={findDate >= todayKey}
                  onClick={() => setFindDate(shiftDateKey(findDate, 1))}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('chevron_right')}</span>
                </button>
              </div>
              {/* At the end of the day's line, as on the Quran reader. */}
              <PageSettings section="salah" className="is-inline" onClose={() => load(findDate)} />
            </div>
            <div className="salah-overview-meta">
              <span className="salah-overview-badge">{t('{done} of {total} logged', { done: loggedCount, total: prayers.length })}</span>
              <Link className="btn btn-outline btn-sm" to="/stats">
                <span className="material-symbols-rounded" aria-hidden="true" data-icon="bar_chart">bar_chart</span>
                {t('View stats')}
              </Link>
            </div>
          </div>

          {loadError && (
            <div className="auth-alert" role="alert">
              <span className="material-symbols-rounded">error</span>
              {loadError}
            </div>
          )}

          <div className="salah-overview-body">
            <SalahRing completed={loggedCount} total={prayers.length} />
            <div className="salah-prayer-statuses">
              {prayers.map((prayer) => {
                const status = statusByName.get(prayer.name) || '';
                const meta = statusMeta(optionByValue.get(status));
                const key = PRAYER_KEYS[prayer.name];
                const isNow = Boolean(key) && activePrayer === key;
                // A fard prayer waits for its own time. A custom salah has no
                // timetable we can trust, and a value already recorded keeps
                // its control so it can still be seen and corrected.
                const waiting = Boolean(key) && started !== null
                  && started[key] === false && !status;
                return (
                  <div
                    className={`salah-status is-${meta.key}${isNow ? ' is-now' : ''}${waiting ? ' is-waiting' : ''}`}
                    key={prayer.name}
                  >
                    <span className="salah-status-icon material-symbols-rounded" aria-hidden="true">{meta.icon}</span>
                    <span className="salah-status-name">
                      {prayerLabel(prayer.name, findDate)}
                      {isNow && <span className="sr-only">{' '}{t('(now)')}</span>}
                    </span>
                    {waiting ? (
                      /* Nothing to press until the prayer's time. The row still
                         shows where it sits, and says when it opens. */
                      <span className="salah-status-start">
                        {clock && clock.opens[key] ? t('Starts {time}', { time: clock.opens[key] }) : t('Not started')}
                      </span>
                    ) : (
                      /* The value is the control: picking a status writes it
                         immediately, and "Not logged" clears the slot. */
                      <FormSelect
                        id={`salah-status-${prayer.name}`}
                        className="salah-status-select"
                        ariaLabel={t('{prayer} status', { prayer: prayerLabel(prayer.name, findDate) })}
                        value={status}
                        options={[{ value: '', label: t('Not logged') }, ...options.map((option) => ({ value: option.value, label: t(option.label) }))]}
                        onChange={(nextValue) => updateStatus(prayer.name, nextValue)}
                        disabled={Boolean(savingName) || history.loading}
                        compact
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
