import { useState } from 'react';
import { Link } from 'react-router-dom';
import Loader from '../Loader';
import GuestNote from '../GuestNote';
import { useRememberedTab } from '../../hooks/useRememberedTab';
import { prayerLabel } from '../../utils/prayers';
import { t, tn, locale, language, dirIcon } from '../../i18n';
import { Flame, ModuleFilter, StatsHeader, statsModule } from './parts';
import { useAsked, useStatsReport } from './useStatsReport';

// The Salah stats: four views of the same log.
//
//   Overview  the streak, how today and the last weeks went, the last seven
//             days prayer by prayer, and a few tips
//   Month     a calendar, each day a ring of the five prayers
//   Year      every day of the year as a dot, and each month's rate
//   Prayers   each prayer on its own, and each day of the week
//
// Everything is worked out by the stats service (api/services/stats.js), on
// the server for an account and on this device for a guest and for the app;
// this file only draws it.

const VIEWS = [
  { id: 'overview', label: t('Overview') },
  { id: 'month', label: t('Month') },
  { id: 'year', label: t('Year') },
  { id: 'prayers', label: t('Prayers') },
];

// How a prayer went. The words are the tracker's own, so a ring here and a row
// there say the same thing. "On Time" takes in jamath, and any value of the
// reader's own that counts as on time.
const KINDS = [
  { key: 'good', label: t('On Time'), icon: 'check' },
  { key: 'late', label: t('Late'), icon: 'schedule' },
  // Made up after its time: prayed, and not on time.
  { key: 'qaza', label: t('Qaza'), icon: 'history' },
  { key: 'missed', label: t('Not Prayed'), icon: 'close' },
  { key: 'other', label: t('Others'), icon: 'more_horiz' },
  // Not owed: it is drawn and counted, and is part of no rate.
  { key: 'excused', label: t('Excused'), icon: 'pause' },
  { key: 'none', label: t('Not logged'), icon: '' },
];
// A day of the five with every owed prayer on time, as the streak counts it:
// excused ones aside, and at least one prayed.
const allOnTime = (kinds) => kinds.every((kind) => kind === 'good' || kind === 'excused')
  && kinds.some((kind) => kind === 'good');
const kindOf = (key) => KINDS.find((kind) => kind.key === key) || KINDS[KINDS.length - 1];

const RANGES = [7, 30, 90, 365];

// --- Dates, in the reader's language ---------------------------------------

const dateOf = (key) => {
  const [y, m, d] = String(key).split('-').map(Number);
  return new Date(y, m - 1, d || 1, 12);
};
const said = (key, options) => dateOf(key).toLocaleDateString(locale('en-GB'), options);
const dayTitle = (key) => said(key, { weekday: 'long', day: 'numeric', month: 'long' });
const monthTitle = (monthKey) => said(`${monthKey}-01`, { month: 'long', year: 'numeric' });
const monthShort = (month) => said(`2027-${String(month).padStart(2, '0')}-01`, { month: 'short' });
// Urdu has no one-letter weekdays of its own in the browser's tables, which
// answer with the English letters: these are the first letters of اتوار, پیر,
// منگل, بدھ, جمعرات, جمعہ and ہفتہ.
const URDU_LETTERS = ['ا', 'پ', 'م', 'ب', 'ج', 'ج', 'ہ'];
// 0 is Sunday. 3 January 2027 is a Sunday.
const weekdayName = (day, width) => (width === 'narrow' && language() === 'ur'
  ? URDU_LETTERS[day]
  : said(`2027-01-${String(3 + day).padStart(2, '0')}`, { weekday: width }));
const weekdayLetter = (key) => weekdayName(dateOf(key).getDay(), 'narrow');
const shiftMonth = (monthKey, by) => {
  const [y, m] = monthKey.split('-').map(Number);
  const moved = new Date(y, m - 1 + by, 1, 12);
  return `${moved.getFullYear()}-${String(moved.getMonth() + 1).padStart(2, '0')}`;
};

// A value as the tracker shows it: the standard ones are translated, one
// the reader added is theirs and stays as written.
const valueLabel = (value) => (value ? t(value) : t('Not logged'));

// --- Small shared pieces ---------------------------------------------------

// What the colours mean. With `totals`, each name carries its count, and a
// kind that did not occur is left out. Without, the three that every log has
// are always named; "Others" and "Not logged" only where the picture beside
// it shows one (`seen` is the kinds it shows), so the key stays one line.
const ALWAYS = ['good', 'late', 'missed'];

function Legend({ totals, seen }) {
  const shown = totals
    ? KINDS.filter((kind) => totals[kind.key] > 0)
    : KINDS.filter((kind) => ALWAYS.includes(kind.key) || (seen && seen.has(kind.key)));
  if (!shown.length) return null;
  return (
    <div className="stats-legend">
      {shown.map((kind) => (
        <span className="stats-legend-entry" key={kind.key}>
          <i className={`stats-dot stats-kind-${kind.key}`} aria-hidden="true" />
          {kind.label}
          {totals && <strong>{totals[kind.key]}</strong>}
        </span>
      ))}
    </div>
  );
}

// One bar split by how the prayers went. It is a share of what was owed, so
// the excused are not in it; the key beside it still says how many there were.
function KindBar({ totals }) {
  const owed = KINDS.filter((kind) => kind.key !== 'excused');
  const all = owed.reduce((sum, kind) => sum + (totals[kind.key] || 0), 0);
  return (
    <div className="stats-kindbar" aria-hidden="true">
      {all > 0 && owed.filter((kind) => totals[kind.key] > 0).map((kind) => (
        <i key={kind.key} className={`stats-kind-${kind.key}`} style={{ width: `${(totals[kind.key] / all) * 100}%` }} />
      ))}
    </div>
  );
}

// A month's or a year's three figures: how much was on time, how many whole
// days were, and how many prayers were in jamath.
function Figures({ totals }) {
  return (
    <div className="stats-figures">
      <div><strong>{totals.rate}%</strong><span>{t('on time')}</span></div>
      <div><strong>{totals.fullDays}</strong><span>{tn(totals.fullDays, 'day all on time', 'days all on time')}</span></div>
      <div><strong>{totals.jamath}</strong><span>{t('in jamath')}</span></div>
    </div>
  );
}

// The arrows either side of a month or a year. Right-to-left languages turn
// the arrows round; "earlier" stays first.
function Pager({ title, onEarlier, onLater, earlierLabel, laterLabel, busy }) {
  return (
    <div className={`stats-pager${busy ? ' is-busy' : ''}`}>
      <button type="button" className="stats-pager-btn" onClick={onEarlier} disabled={!onEarlier} aria-label={earlierLabel}>
        <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('chevron_left')}</span>
      </button>
      <h2 className="stats-pager-title" aria-live="polite">{title}</h2>
      <button type="button" className="stats-pager-btn" onClick={onLater} disabled={!onLater} aria-label={laterLabel}>
        <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('chevron_right')}</span>
      </button>
    </div>
  );
}

// --- Overview --------------------------------------------------------------

function StreakHero({ streak, prayed }) {
  const lit = streak.current > 0;
  return (
    <section className={`stats-hero is-wide${lit ? ' is-lit' : ''}`} aria-label={t('On-time streak')}>
      <Flame lit={lit} />
      <div className="stats-hero-main">
        <p className="stats-hero-count">
          <strong>{streak.current}</strong>
          <span>{t('day streak')}</span>
        </p>
        <p className="stats-hero-note">
          {lit
            ? t('All five prayers on time')
            : t('Pray all five on time today to start a streak')}
        </p>
      </div>
      <dl className="stats-hero-side">
        <div>
          <dt>{t('Best streak')}</dt>
          <dd>{tn(streak.best, '{n} day', '{n} days')}</dd>
        </div>
        <div>
          <dt>{t('All five prayed')}</dt>
          <dd>{tn(prayed.current, '{n} day', '{n} days')}</dd>
        </div>
      </dl>
    </section>
  );
}

function Periods({ periods }) {
  const { today, week, month } = periods;
  const change = month.change;
  const owedToday = today.due === undefined ? 5 : today.due;
  return (
    <section className="stats-block is-wide">
      <h2 className="stats-block-title">{t('Prayers on time')}</h2>
      <div className="stats-periods">
        <div className="stats-tile stats-period" role="group" aria-label={owedToday
          ? t('Today: {good} of {due} on time', { good: today.good, due: owedToday })
          : `${t('Today')}: ${t('Excused')}`}>
          <span className="stats-period-label">{t('Today')}</span>
          {/* A figure and its unit read left to right in every language. Out
              of the prayers owed today: five, less any excused; on a day with
              none owed the tile says so. */}
          <strong className={`stats-period-value${owedToday ? '' : ' is-word'}`}>
            {owedToday
              ? <bdi dir="ltr">{today.good}<small>/{owedToday}</small></bdi>
              : t('Excused')}
          </strong>
          <span className="stats-period-cells" aria-hidden="true">
            {today.kinds.map((kind, index) => <i key={index} className={`stats-kind-${kind}`} />)}
          </span>
        </div>
        <div className="stats-tile stats-period">
          <span className="stats-period-label">{t('7 days')}</span>
          <strong className="stats-period-value"><bdi dir="ltr">{week.rate}<small>%</small></bdi></strong>
          <span className="stats-period-bar" aria-hidden="true"><i style={{ width: `${week.rate}%` }} /></span>
        </div>
        <div className="stats-tile stats-period">
          <span className="stats-period-label">{t('30 days')}</span>
          <strong className="stats-period-value">
            <bdi dir="ltr">{month.rate}<small>%</small></bdi>
            {change !== null && change !== undefined && change !== 0 && (
              <em
                className={`stats-change ${change > 0 ? 'is-up' : 'is-down'}`}
                title={change > 0
                  ? t('{points}% higher than the 30 days before', { points: change })
                  : t('{points}% lower than the 30 days before', { points: -change })}
              >
                <span className="material-symbols-rounded" aria-hidden="true">trending_up</span>
                {Math.abs(change)}%
              </em>
            )}
          </strong>
          <span className="stats-period-bar" aria-hidden="true"><i style={{ width: `${month.rate}%` }} /></span>
        </div>
      </div>
    </section>
  );
}

// The last seven days, a row for each prayer and a column for each day. The
// day at the top of a column opens that day in the tracker.
function WeekGrid({ report }) {
  const { week, prayers } = report;
  // An empty slot that is not owed is an outline, not "not logged": before
  // the first entry, later today, or a prayer the reader added themselves.
  const isOpen = (day, prayer, kind) => kind === 'none' && (day.state !== 'past' || !prayer.core);
  const seen = new Set();
  week.forEach((day) => prayers.forEach((prayer, row) => {
    if (!isOpen(day, prayer, day.kinds[row])) seen.add(day.kinds[row]);
  }));
  return (
    <section className="container1 stats-card">
      <div className="stats-card-head">
        <h2>{t('Last 7 days')}</h2>
      </div>
      <table className="stats-week">
        <caption className="sr-only">{t('The last seven days, prayer by prayer')}</caption>
        <thead>
          <tr>
            <td />
            {week.map((day) => (
              <th key={day.date} scope="col">
                <Link
                  to={`/salah?date=${day.date}`}
                  className={`stats-week-day${day.state === 'today' ? ' is-today' : ''}`}
                  aria-label={dayTitle(day.date)}
                >
                  <span>{weekdayLetter(day.date)}</span>
                  <b>{dateOf(day.date).getDate()}</b>
                </Link>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {prayers.map((prayer, row) => (
            <tr key={prayer.name}>
              <th scope="row" className="stats-week-name">{prayerLabel(prayer.name)}</th>
              {week.map((day) => {
                const kind = kindOf(day.kinds[row]);
                const open = isOpen(day, prayer, kind.key);
                return (
                  <td key={day.date}>
                    <span
                      className={`stats-cell stats-kind-${kind.key}${open ? ' is-open' : ''}`}
                      role="img"
                      aria-label={kind.label}
                      title={open ? undefined : kind.label}
                    >
                      {kind.icon && <span className="material-symbols-rounded" aria-hidden="true">{kind.icon}</span>}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <Legend seen={seen} />
    </section>
  );
}

// Prayer reminders are the Android app's (components/PhoneNotifications.jsx):
// a browser has none to offer, so a tip only points to them in the app.
function hasPrayerReminders() {
  const app = typeof window !== 'undefined' ? window.HasanathAndroid : null;
  return Boolean(app && typeof app.getNotificationSettings === 'function');
}

// A tip is a kind and its numbers; the sentence is written here so it can be
// translated. `to` makes the whole tip a link to where something can be done
// about it.
function tipParts(tip) {
  const prayer = tip.prayer ? prayerLabel(tip.prayer) : '';
  switch (tip.kind) {
    case 'late':
      return {
        icon: 'schedule',
        text: tip.prayer === 'Fajr'
          ? t('Fajr was late on {count} of the last {days} days. Sleeping a little earlier makes it easier to rise for.', tip)
          : t('{prayer} was late on {count} of the last {days} days. Try to pray it as soon as its time comes in.', { ...tip, prayer }),
        ...(hasPrayerReminders() ? { to: '/settings/notifications', action: t('Prayer reminders') } : {}),
      };
    case 'missed':
      return {
        icon: 'cancel',
        text: t('{prayer} was not prayed on {count} of the last {days} days.', { ...tip, prayer }),
        to: '/salah/qaza',
        action: t('Prayers to make up'),
      };
    case 'weekday':
      return {
        icon: 'calendar_month',
        text: t('{weekday} is your hardest day: {rate}% on time, against {overall}% overall.', {
          ...tip, weekday: weekdayName(tip.day, 'long'),
        }),
      };
    case 'down':
      return {
        icon: 'trending_up',
        flip: true,
        text: t('Fewer prayers on time than in the {days} days before: {points}% lower.', tip),
      };
    case 'up':
      return {
        icon: 'trending_up',
        text: t('More prayers on time than in the {days} days before: {points}% higher.', tip),
      };
    case 'streak-best':
      return {
        icon: 'local_fire_department',
        text: t('This is your longest streak so far: {days} days. Keep it going.', tip),
      };
    case 'streak-near':
      return {
        icon: 'local_fire_department',
        text: tn(tip.left,
          'One more day on time and you pass your best streak of {best} days.',
          '{n} more days on time and you pass your best streak of {best} days.', tip),
      };
    case 'steady':
      return {
        icon: 'star',
        text: t('{prayer} is your steadiest prayer: on time {count} times out of {of}.', { ...tip, prayer }),
      };
    case 'unlogged':
      return {
        icon: 'edit_note',
        text: t('{count} prayers in the last {days} days have no entry. Fill them in and these figures stay true.', tip),
        // Straight to the sheet that marks several days at once.
        to: '/salah?mark=1',
        action: t('Mark prayers'),
      };
    case 'rate':
      return {
        icon: 'insights',
        text: t('{rate}% of your prayers were on time in the last {days} days.', tip),
      };
    default:
      return {
        icon: 'info',
        text: t('Log your prayers for a few days and tips will appear here.'),
        to: '/salah',
        action: t('Open the tracker'),
      };
  }
}

function Tips({ tips }) {
  if (!tips || !tips.length) return null;
  return (
    <section className="stats-block">
      <h2 className="stats-block-title">{t('Tips')}</h2>
      <ul className="settings-nav stats-tips">
        {tips.map((tip, index) => {
          const parts = tipParts(tip);
          const body = (
            <>
              <span className={`stats-tip-icon material-symbols-rounded${parts.flip ? ' is-flipped' : ''}`} aria-hidden="true">{parts.icon}</span>
              <span className="stats-tip-text">
                {parts.text}
                {parts.to && <span className="stats-tip-action">{parts.action}</span>}
              </span>
              {parts.to && <span className="stats-tip-chevron material-symbols-rounded" aria-hidden="true">{dirIcon('chevron_right')}</span>}
            </>
          );
          return (
            <li key={`${tip.kind}-${index}`} className={`stats-tip is-${tip.tone || 'note'}`}>
              {parts.to ? <Link to={parts.to} className="stats-tip-row">{body}</Link> : <div className="stats-tip-row">{body}</div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// The prayers logged as not prayed, which are still to be made up: how many,
// and the way to their page. Nothing is shown when there are none.
function Owed({ qaza }) {
  if (!qaza || !qaza.owed) return null;
  return (
    <section className="stats-block">
      <h2 className="stats-block-title">{t('Qaza')}</h2>
      <ul className="settings-nav stats-tips stats-owed">
        <li className="stats-tip">
          <Link to="/salah/qaza" className="stats-tip-row">
            <span className="stats-tip-icon material-symbols-rounded" aria-hidden="true">history</span>
            <span className="stats-tip-text">
              {tn(qaza.owed, '{n} prayer to make up', '{n} prayers to make up')}
              <span className="stats-tip-action">{t('Open the list')}</span>
            </span>
            <span className="stats-tip-chevron material-symbols-rounded" aria-hidden="true">{dirIcon('chevron_right')}</span>
          </Link>
        </li>
      </ul>
    </section>
  );
}

// --- Month -----------------------------------------------------------------

// A day as a ring of five arcs, Fajr first, clockwise from the top.
const RING = 2 * Math.PI * 15;
const ARC = RING / 5;
// The arcs have round ends, which reach half the line's width past each end:
// the gap is that, twice, and the space meant to show between two arcs.
const GAP = 6.6;

function DayRing({ kinds }) {
  return (
    <svg className="stats-ring" viewBox="0 0 40 40" aria-hidden="true">
      {kinds.map((kind, index) => (
        <circle
          key={index}
          className={`stats-ring-arc stats-kind-${kind}`}
          cx="20" cy="20" r="15"
          strokeDasharray={`${ARC - GAP} ${RING - ARC + GAP}`}
          strokeDashoffset={-(index * ARC + GAP / 2)}
          transform="rotate(-90 20 20)"
        />
      ))}
    </svg>
  );
}

function MonthView({ report, onMonth, busy }) {
  const { month, prayers, core } = report;
  const [picked, setPicked] = useState('');
  const five = (day) => core.map((index) => day.kinds[index]);
  // The day on show under the calendar: the one pressed, or today while this
  // month is the one on screen.
  const shown = month.days.find((day) => day.date === picked)
    || month.days.find((day) => day.state === 'today')
    || null;
  const totals = month.totals;
  const seen = new Set();
  month.days.forEach((day) => {
    if (day.state === 'past') five(day).forEach((kind) => seen.add(kind));
    else if (day.state === 'today') five(day).forEach((kind) => kind !== 'none' && seen.add(kind));
  });

  return (
    <div className="stats-view is-split">
      <section className={`container1 stats-card stats-month${busy ? ' is-reloading' : ''}`}>
        <Pager
          title={monthTitle(month.month)}
          busy={busy}
          earlierLabel={t('Previous month')}
          laterLabel={t('Next month')}
          onEarlier={month.month > month.first ? () => onMonth(shiftMonth(month.month, -1)) : null}
          onLater={month.month < month.last ? () => onMonth(shiftMonth(month.month, 1)) : null}
        />
        {/* Every day says its own weekday and date, so the letters above the
            columns are for the eye only. */}
        <div className="stats-cal" role="group" aria-label={monthTitle(month.month)}>
          {Array.from({ length: 7 }, (_, day) => (
            <span className="stats-cal-head" key={`h${day}`} aria-hidden="true">
              {weekdayName(day, 'narrow')}
            </span>
          ))}
          {Array.from({ length: month.weekday }, (_, index) => <span key={`b${index}`} aria-hidden="true" />)}
          {month.days.map((day) => {
            const kinds = five(day);
            const counted = day.state === 'past' || day.state === 'today';
            const full = allOnTime(kinds);
            const number = dateOf(day.date).getDate();
            return (
              <button
                key={day.date}
                type="button"
                className={`stats-day is-${day.state}${full ? ' is-full' : ''}${shown && shown.date === day.date ? ' is-picked' : ''}`}
                disabled={day.state === 'future'}
                aria-pressed={Boolean(shown && shown.date === day.date)}
                aria-label={dayTitle(day.date)}
                onClick={() => setPicked(day.date)}
              >
                {counted && <DayRing kinds={kinds} />}
                <span className="stats-day-number">{number}</span>
              </button>
            );
          })}
        </div>
        <Legend seen={seen} />

        {/* The day pressed, or today: what was logged for each prayer, and the
            way to the tracker on that day. */}
        {shown && (
          <div className="stats-dayinfo">
            <div className="stats-card-head">
              <h3>{dayTitle(shown.date)}</h3>
              <Link className="stats-card-link" to={`/salah?date=${shown.date}`}>
                {shown.values.some(Boolean) ? t('Edit') : t('Log this day')}
                <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('chevron_right')}</span>
              </Link>
            </div>
            <ul className="stats-daylist">
              {prayers.map((prayer, index) => (
                <li key={prayer.name} className={`stats-dayrow stats-kind-${shown.kinds[index]}`}>
                  <i className="stats-dot" aria-hidden="true" />
                  <span className="stats-dayrow-name">{prayerLabel(prayer.name, shown.date)}</span>
                  <span className="stats-dayrow-value">{valueLabel(shown.values[index])}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className={`container1 stats-card${busy ? ' is-reloading' : ''}`}>
        <div className="stats-card-head">
          <h2>{t('Summary')}</h2>
        </div>
        <Figures totals={totals} />
        <KindBar totals={totals} />
        <Legend totals={totals} />
      </section>
    </div>
  );
}

// --- Year ------------------------------------------------------------------

function YearView({ report, onYear, busy }) {
  const { year } = report;
  const totals = year.totals;
  return (
    <div className="stats-view is-split">
      <section className={`container1 stats-card stats-year${busy ? ' is-reloading' : ''}`}>
        <Pager
          title={String(year.year)}
          busy={busy}
          earlierLabel={t('Previous year')}
          laterLabel={t('Next year')}
          onEarlier={year.year > year.first ? () => onYear(year.year - 1) : null}
          onLater={year.year < year.last ? () => onYear(year.year + 1) : null}
        />
        <div className="stats-heat" role="img" aria-label={t('Every day of {year}: the darker the dot, the more prayers on time', { year: year.year })}>
          {year.months.map((month) => (
            <div className="stats-heat-row" key={month.month}>
              <span className="stats-heat-month">{monthShort(month.month)}</span>
              <span className="stats-heat-days">
                {/* "." is a day that is not counted, "x" one with nothing
                    owed (all five excused), a digit how much was on time. */}
                {[...month.levels].map((level, index) => (
                  <i key={index} className={level === '.' ? 'is-off' : level === 'x' ? 'is-x' : `is-l${level}`} />
                ))}
              </span>
              <span className="stats-heat-rate">{month.due ? `${month.rate}%` : ''}</span>
            </div>
          ))}
        </div>
        <div className="stats-heat-key" aria-hidden="true">
          <span>{t('Fewer on time')}</span>
          {[0, 1, 2, 3, 4, 5].map((level) => <i key={level} className={`is-l${level}`} />)}
          <span>{t('All five')}</span>
        </div>
      </section>

      <section className="container1 stats-card">
        <div className="stats-card-head">
          <h2>{t('Summary')}</h2>
        </div>
        <Figures totals={totals} />
        <KindBar totals={totals} />
        <Legend totals={totals} />
      </section>
    </div>
  );
}

// --- Prayers ---------------------------------------------------------------

function PrayersView({ report, onDays, busy }) {
  const { range } = report;
  const top = Math.max(...range.weekdays.map((weekday) => weekday.rate), 1);
  const seen = new Set(KINDS.map((kind) => kind.key).filter((key) => range.prayers.some((prayer) => prayer[key] > 0)));
  return (
    <div className="stats-view is-split">
      <section className={`container1 stats-card${busy ? ' is-reloading' : ''}`}>
        <div className="stats-card-head">
          <h2>{t('Each prayer')}</h2>
          <ModuleFilter
            label={t('Report range')}
            active={range.days}
            options={RANGES.map((days) => ({ value: days, label: t('Last {days} days', { days }) }))}
            onChange={onDays}
            busy={busy}
          />
        </div>
        <ul className="stats-prayers">
          {range.prayers.map((prayer) => (
            <li className="stats-prayer" key={prayer.name}>
              <div className="stats-prayer-top">
                <strong className="stats-prayer-title">{prayerLabel(prayer.name)}</strong>
                <span
                  className={`stats-prayer-run${prayer.streak.current > 0 ? ' is-lit' : ''}`}
                  title={t('On time {current} days in a row. Best: {best}.', prayer.streak)}
                >
                  <Flame small lit={prayer.streak.current > 0} />
                  <b>{prayer.streak.current}</b>
                  <span>{t('Best {best}', { best: prayer.streak.best })}</span>
                </span>
                <span className="stats-prayer-rate"><b>{prayer.rate}%</b> {t('on time')}</span>
              </div>
              <KindBar totals={prayer} />
            </li>
          ))}
        </ul>
        <Legend seen={seen} />
      </section>

      <section className={`container1 stats-card${busy ? ' is-reloading' : ''}`}>
        <div className="stats-card-head">
          <h2>{t('On time by day of the week')}</h2>
        </div>
        <div className="stats-weekdays">
          {range.weekdays.map((weekday) => (
            <div
              key={weekday.day}
              className={`stats-weekday${weekday.due ? '' : ' is-empty'}${weekday.due && weekday.rate === top ? ' is-top' : ''}`}
              role="group"
              aria-label={`${weekdayName(weekday.day, 'long')}: ${weekday.due ? `${weekday.rate}%` : t('Not logged')}`}
            >
              <span className="stats-weekday-rate">{weekday.due ? `${weekday.rate}%` : ''}</span>
              <span className="stats-weekday-bar" aria-hidden="true"><i style={{ height: `${weekday.due ? Math.max(weekday.rate, 3) : 0}%` }} /></span>
              <span className="stats-weekday-name">{weekdayName(weekday.day, 'narrow')}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

// --- The page --------------------------------------------------------------

export default function SalahStats() {
  const module = statsModule('salah');
  const [view, setView] = useRememberedTab(
    'stats-salah',
    VIEWS.map((entry) => entry.id),
    'overview',
    (window.location.hash || '').replace('#', ''),
  );
  // What is being asked for. The month and the year start empty, which the
  // service reads as "this one".
  const [asked, change] = useAsked({ days: 30, month: '', year: '' });
  const [moving, setMoving] = useState('');
  const { ready, data, error, busy } = useStatsReport('salah', asked);
  const report = data && data.salah ? data.salah.report : null;
  const ask = (what, value) => {
    setMoving(what);
    change({ [what]: value });
  };
  const reloading = (what) => busy && moving === what;

  return (
    <>
      <StatsHeader module={module} />

      {error && <div className="auth-alert" role="alert"><span className="material-symbols-rounded">error</span>{error}</div>}

      {!ready || (!report && !error) ? (
        <Loader variant="page" label={t('Building report')} />
      ) : report && (
        <>
          <div className="quran-tabs stats-tabs" role="tablist" aria-label={module.title}>
            {VIEWS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={view === entry.id}
                className={`quran-tab${view === entry.id ? ' is-active' : ''}`}
                onClick={() => setView(entry.id)}
              >
                {entry.label}
              </button>
            ))}
          </div>

          {view === 'overview' && (
            <div className="stats-view is-split">
              <StreakHero streak={report.streak} prayed={report.prayed} />
              <Periods periods={report.periods} />
              <WeekGrid report={report} />
              <Tips tips={report.tips} />
              <Owed qaza={report.qaza} />
            </div>
          )}
          {view === 'month' && <MonthView report={report} busy={reloading('month')} onMonth={(month) => ask('month', month)} />}
          {view === 'year' && <YearView report={report} busy={reloading('year')} onYear={(year) => ask('year', String(year))} />}
          {view === 'prayers' && <PrayersView report={report} busy={reloading('days')} onDays={(days) => ask('days', days)} />}
        </>
      )}

      <GuestNote />
    </>
  );
}
