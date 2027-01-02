import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import DateField from '../DateField';
import FormSelect from '../FormSelect';
import { salah as api } from '../../services/api';
import { useErrorToast } from '../ToastProvider';
import { shiftDateKey } from '../../utils/date';
import { prayerLabel } from '../../utils/prayers';
import { t, tn, dirIcon } from '../../i18n';

// Marking several prayers in one go, from the Salah tracker: the rest of a
// day, or a run of days that were left empty.
//
// One value for the chosen prayers on every day from one date to another.
// As it opens it is set for the day on screen and the five daily prayers, so
// the usual use is two taps: choose a value, press Mark. It only fills the
// prayers that have no entry unless "Also change…" is ticked; with that
// ticked, "Not logged" can be chosen too, which clears them.
//
// The server does the writing (POST /api/salah/bulk) and answers with the
// day on screen as it now is; `onDone` gets that answer.

// The most days one go may cover; the server has the same limit.
const MAX_DAYS = 92;

const daysBetween = (from, to) => {
  const at = (key) => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((at(to) - at(from)) / 86400000) + 1;
};

export default function MarkSheet({ date, today, prayers, options, onClose, onDone }) {
  const [from, setFrom] = useState(date);
  const [to, setTo] = useState(date);
  // The five daily prayers to begin with. One the person added themselves is
  // theirs to tick.
  const [names, setNames] = useState(() => prayers.filter((prayer) => prayer.core).map((prayer) => prayer.name));
  const [value, setValue] = useState(null);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const fail = useErrorToast();
  const closeButton = useRef(null);
  // The page hands a new function at every render; the sheet is set up once.
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    // Escape closes the sheet on top: while the list of values or a calendar
    // is open over this one, the key is theirs.
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      if (document.querySelectorAll('.bottom-sheet, .app-date-menu').length > 1) return;
      close.current();
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (closeButton.current) closeButton.current.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, []);

  const count = daysBetween(from, to);
  const tooMany = count > MAX_DAYS;
  const ranges = [
    { label: t('This day'), from: date, to: date },
    { label: t('Last 7 days'), from: shiftDateKey(today, -6), to: today },
    { label: t('Last 30 days'), from: shiftDateKey(today, -29), to: today },
  ];
  const values = [
    ...options.map((option) => ({ value: option.value, label: t(option.label) })),
    // Clearing is a change to what is logged, so it is only offered with that.
    ...(replace ? [{ value: '', label: t('Not logged') }] : []),
  ];
  const ready = value !== null && names.length > 0 && !tooMany && !busy && (value !== '' || replace);

  const toggle = (name) => setNames((current) => (
    current.includes(name) ? current.filter((entry) => entry !== name) : [...current, name]
  ));
  // The two dates keep their order: moving one past the other takes it along.
  const changeFrom = (next) => { setFrom(next); if (next > to) setTo(next); };
  const changeTo = (next) => { setTo(next); if (next < from) setFrom(next); };

  async function submit(event) {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    try {
      onDone(await api.bulk({ from, to, names, value, fill: !replace, date }));
    } catch (err) {
      const code = err && err.body && err.body.error;
      fail(code === 'future-date'
        ? t('A prayer cannot be logged for a future day.')
        : code === 'too-many-days'
          ? t('Choose {max} days or fewer.', { max: MAX_DAYS })
          : code === 'unknown-value' || code === 'unknown-prayer'
            ? t('That prayer or status is no longer available. Reload the page.')
            : t('Could not save that change.'));
      setBusy(false);
    }
  }

  return createPortal(
    <>
      <div className="sheet-scrim" aria-hidden="true" onPointerDown={onClose} />
      <form className="bottom-sheet picker-sheet mark-sheet" role="dialog" aria-modal="true" aria-labelledby="mark-sheet-title" onSubmit={submit}>
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-head">
          <div className="sheet-heading">
            <h2 className="sheet-title" id="mark-sheet-title">{t('Mark prayers')}</h2>
          </div>
          <button ref={closeButton} type="button" className="sheet-close" aria-label={t('Close')} onClick={onClose}>
            <span className="material-symbols-rounded" aria-hidden="true">close</span>
          </button>
        </div>

        <div className="mark-sheet-body">
          <div className="mark-row">
            <span className="mark-label" id="mark-days">{t('Days')}</span>
            <div className="mark-chips" role="group" aria-labelledby="mark-days">
              {ranges.map((range) => {
                const on = range.from === from && range.to === to;
                return (
                  <button
                    key={range.label}
                    type="button"
                    className={`mark-chip${on ? ' is-on' : ''}`}
                    aria-pressed={on}
                    onClick={() => { setFrom(range.from); setTo(range.to); }}
                  >
                    {range.label}
                  </button>
                );
              })}
            </div>
            <div className="mark-dates">
              <DateField id="mark-from" label={t('From')} value={from} max={today} onChange={changeFrom} />
              <DateField id="mark-to" label={t('To')} value={to} max={today} onChange={changeTo} />
            </div>
          </div>

          <div className="mark-row">
            <span className="mark-label" id="mark-prayers">{t('Prayers')}</span>
            <div className="mark-chips" role="group" aria-labelledby="mark-prayers">
              {prayers.map((prayer) => {
                const on = names.includes(prayer.name);
                return (
                  <button
                    key={prayer.name}
                    type="button"
                    className={`mark-chip${on ? ' is-on' : ''}`}
                    aria-pressed={on}
                    onClick={() => toggle(prayer.name)}
                  >
                    {prayerLabel(prayer.name)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mark-row">
            <FormSelect
              id="mark-value"
              label={t('Mark as')}
              value={value === null ? undefined : value}
              options={values}
              onChange={setValue}
              placeholder={t('Choose…')}
            />
          </div>

          <label className="salah-settings-check mark-replace">
            <input
              type="checkbox"
              checked={replace}
              onChange={(event) => {
                setReplace(event.target.checked);
                // "Not logged" goes with the tick.
                if (!event.target.checked && value === '') setValue(null);
              }}
            />
            {t('Also change prayers that already have an entry')}
          </label>

          <p className={`mark-note${tooMany ? ' is-wrong' : ''}`} role="status">
            {tooMany
              ? t('Choose {max} days or fewer.', { max: MAX_DAYS })
              : replace
                ? tn(count, 'What is logged on this day will be replaced.', 'What is logged on these {n} days will be replaced.')
                : tn(count, 'Only the prayers with no entry on this day will be marked.', 'Only the prayers with no entry on these {n} days will be marked.')}
          </p>
        </div>

        <div className="mark-sheet-foot">
          {/* The prayers logged as not prayed have a page of their own. */}
          <Link to="/salah/qaza" className="mark-qaza-link" onClick={onClose}>
            {t('Prayers to make up')}
            <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('chevron_right')}</span>
          </Link>
          <button type="submit" className="btn btn-primary" disabled={!ready}>
            {busy ? t('Saving…') : t('Mark')}
          </button>
        </div>
      </form>
    </>,
    document.body,
  );
}
