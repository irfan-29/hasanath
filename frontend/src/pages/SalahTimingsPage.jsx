import { useCallback, useEffect, useRef, useState } from 'react';
import PageSettings from '../components/PageSettings';
import { api } from '../services/api';
import { useToast } from '../components/ToastProvider';
import Loader from '../components/Loader';
import FormSelect from '../components/FormSelect';
import DateField from '../components/DateField';
import LocationPicker from '../components/LocationPicker';
import SkyArc from '../components/SkyArc';
import { shiftDateKey } from '../utils/date';
import { t, dirIcon } from '../i18n';

// Aladhan names Friday's midday prayer "Jummah"; both are Dhuhr when asking
// which prayer's window is open now. Sunrise is shown but is never active.
const PRAYER_KEYS = {
  Fajr: 'fajr',
  Sunrise: 'sunrise',
  Dhuhr: 'dhuhr',
  Jummah: 'dhuhr',
  Asr: 'asr',
  Maghrib: 'maghrib',
  Isha: 'isha',
};

export default function SalahTimingsPage() {
  const toast = useToast();
  const [view, setView] = useState({
    loading: true,
    needsLocation: false,
    location: '',
    timezone: '',
    details: null,
    methods: [],
    asrSchools: [],
  });
  const [method, setMethod] = useState(3);
  const [school, setSchool] = useState(0);
  // The ISO day currently on screen. Empty means "whatever day the server
  // considers today at the saved place", which is the initial state.
  const [dateKey, setDateKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // The empty state can open the same picker as the heading, so a reader with
  // no place yet is not hunting for the control above.
  const [pickerOpen, setPickerOpen] = useState(false);
  // Date changes can overlap with the automatic re-fetch after a settings
  // save; only the newest response may update the page.
  const requestRef = useRef(0);

  const load = useCallback(async (forDate = '') => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setView((current) => ({ ...current, loading: true }));
    try {
      const target = forDate
        ? `/salah-timings?date=${encodeURIComponent(forDate)}`
        : '/salah-timings';
      const data = await api.get(target);
      if (requestId !== requestRef.current) return;
      setView({
        loading: false,
        needsLocation: Boolean(data.needsLocation),
        location: data.location || '',
        timezone: data.timezone || data.details?.timezone || '',
        details: data.details,
        methods: data.methods || [],
        asrSchools: data.asrSchools || [],
      });
      // The server answers with the settings actually in force, so the
      // selectors always show what the times above were computed with.
      setMethod(Number(data.method));
      setSchool(Number(data.school));
      setDateKey(data.dateKey || data.details?.dateKey || '');
      setError('');
    } catch (err) {
      if (requestId !== requestRef.current) return;
      setView((current) => ({ ...current, loading: false }));
      setError(t('Could not load prayer times.'));
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const busy = saving || view.loading;

  // Every change is saved before the times are re-fetched, so the setting and
  // the cards cannot disagree on the next visit. The chosen day rides along:
  // changing the method while looking at tomorrow keeps tomorrow on screen.
  async function save(patch, message) {
    setSaving(true);
    try {
      await api.post('/settings', patch);
      await load(dateKey);
      toast(message);
    } catch (err) {
      // The cards may still be showing, so the inline error slot below is not
      // always on screen; the toast is what the reader actually sees.
      toast(t('Could not save that change.'), { kind: 'error' });
    } finally {
      setSaving(false);
    }
  }

  async function changeLocation(place) {
    // Label, coordinates and zone travel together: times are computed from the
    // coordinates, so saving the name alone would point at the wrong place.
    await save({
      location: place.label,
      locationLat: place.latitude,
      locationLng: place.longitude,
      locationTimezone: place.timezone,
    }, t('Location updated'));
  }

  // Payload only: the day is never written to settings. The next visit opens
  // on whatever the server calls today again.
  function changeDate(value) {
    setDateKey(value);
    load(value);
  }

  // The same day-by-day move as the Salah tracker. The key is a local
  // calendar date, so stepping never drifts at a daylight-saving change.
  function stepDate(days) {
    if (!dateKey) return;
    changeDate(shiftDateKey(dateKey, days));
  }

  const details = view.details;

  // At the end of the page's first line (the day, or the place before there
  // is one), as on the Quran reader.
  const preferences = (
    <PageSettings section="preferences" title={t('Salah Timings')} className="is-inline"
      only={['location', 'calculationMethod', 'asrSchool', 'timeFormat', 'hijriAdjustment']}
      onClose={(changed) => { if (changed) load(dateKey); }} />
  );

  return (
    <>
      <div className="page-header">
        <h1>{t('Salah Timings')}</h1>
      </div>

      {/*
        Date, place and the two calculation choices are one context block for
        the times below. The day and the place are selectors the same way they
        are on the Salah tracker: heading size with no field chrome, and the
        date centred between its arrows, all on the cards' centre line.
      */}
      <div className="timings-context">
        {preferences}
        {/* Without a place there is no day to name yet, so the date heading and
            its Hijri line stay out of the way until one is picked. */}
        {!view.needsLocation && (
          <div className="prayer-meta">
            <div className="day-nav">
              <button
                type="button"
                className="day-nav-arrow"
                aria-label={t('Previous day')}
                disabled={!dateKey}
                onClick={() => stepDate(-1)}
              >
                <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('chevron_left')}</span>
              </button>
              <DateField
                id="timings-date"
                className="timings-date-picker"
                triggerIcon={null}
                value={dateKey}
                valueLabel={view.loading && !details ? 'Loading…' : (details ? details.date : t('Choose a date'))}
                onChange={changeDate}
              />
              <button
                type="button"
                className="day-nav-arrow"
                aria-label={t('Next day')}
                disabled={!dateKey}
                onClick={() => stepDate(1)}
              >
                <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('chevron_right')}</span>
              </button>
            </div>
            {details && <p dir="auto">{details.hijriDate}</p>}
          </div>
        )}

        <div className="timings-location">
          <span className="timings-location-kicker">{t('Location')}</span>
          <LocationPicker
            className="timings-location-picker"
            value={view.location}
            disabled={busy}
            open={pickerOpen}
            onOpenChange={setPickerOpen}
            onSelect={changeLocation}
          />
        </div>

        {view.methods.length > 0 && (
          <div className="timings-options">
            <div className="timings-option">
              <span className="timings-option-kicker">{t('Method')}</span>
              <FormSelect
                id="timings-method"
                className="timings-option-select"
                ariaLabel={t('Calculation method')}
                placeholder={busy ? t('Loading…') : t('Choose…')}
                value={String(method)}
                disabled={busy}
                onChange={(value) => save({ calculationMethod: Number(value) }, 'Calculation method updated')}
                options={view.methods.map((entry) => ({
                  value: String(entry.id),
                  label: entry.short || entry.label,
                }))}
                compact
              />
            </div>
            <div className="timings-option">
              <span className="timings-option-kicker">{t('Asr')}</span>
              <FormSelect
                id="timings-asr"
                className="timings-option-select"
                ariaLabel={t('Asr calculation')}
                placeholder={busy ? t('Loading…') : t('Choose…')}
                value={String(school)}
                disabled={busy}
                onChange={(value) => save({ asrSchool: Number(value) }, 'Asr calculation updated')}
                options={view.asrSchools.map((entry) => ({
                  value: String(entry.value),
                  label: entry.short || entry.label,
                }))}
                compact
              />
            </div>
          </div>
        )}
      </div>

      {view.loading && !details ? (
        <Loader variant="inline" label={t('Loading prayer times')} />
      ) : details ? (
        <>
        {/* The day drawn as a sky: sun or moon on an arc, the prayers at
            their places along it, and how long until the next one. */}
        <SkyArc
          prayerTimes={details.prayerTimes}
          dateKey={details.dateKey}
          timezone={view.timezone}
          hijriDay={details.hijri?.day}
        />
        <div className="prayer-grid">
          {details.prayerTimes.map((prayer, i) => {
            const isNow = Boolean(details.activePrayer)
              && PRAYER_KEYS[prayer.timeType] === details.activePrayer;
            return (
              <div
                className={`prayer-card${isNow ? ' is-now' : ''}`}
                key={`${prayer.timeType}-${i}`}
              >
                <div className="prayer-name">{t(prayer.timeType)}</div>
                <div className="prayer-time">{prayer.time}</div>
              </div>
            );
          })}
        </div>
        </>
      ) : view.needsLocation ? (
        /* A new reader has no saved place, so the page asks for one instead of
           calculating times for a city they never chose. */
        <div className="timings-empty">
          <span className="material-symbols-rounded timings-empty-icon" aria-hidden="true">location_on</span>
          <h2 className="timings-empty-title">{t('Choose your location')}</h2>
          <p className="timings-empty-text">
            {t('Prayer times are calculated for the exact place you pick, anywhere in the world.')}
          </p>
          <button
            type="button"
            className="btn btn-primary timings-empty-action"
            onClick={() => setPickerOpen(true)}
          >
            <span className="material-symbols-rounded" aria-hidden="true">location_on</span>
            {t('Choose location')}
          </button>
        </div>
      ) : (
        <div className="container1"><p className="post-empty">{error || t('No prayer times available.')}</p></div>
      )}
    </>
  );
}
