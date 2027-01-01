import { useCallback, useEffect, useState } from 'react';
import { stats as api } from '../services/api';
import { useSession } from '../hooks/useSession.jsx';
import Loader from '../components/Loader';
import { useErrorToast } from '../components/ToastProvider';
import { localDateKey } from '../utils/date';
import { t, tx } from '../i18n';

const money = (value) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 }).format(Number(value) || 0);

// Bars are pure CSS, not a chart library. Keeping it on the stylesheet means
// the same dark/light tokens and the same typography as every other report.
function StatTile({ label, value, meta }) {
  return (
    <div className="stats-tile">
      <span className="stats-tile-label">{label}</span>
      <strong className="stats-tile-value">{value}</strong>
      {meta && <span className="stats-tile-meta">{meta}</span>}
    </div>
  );
}

// Segmented bar showing the proportion of each status inside one prayer's
// history. Widths are percentages of the prayer's own total, so "2 good out of
// 4 entries" and "20 out of 40" both fill the same bar correctly.
const SEGMENTS = [
  { key: 'good', label: t('On time / Jamah') },
  { key: 'late', label: t('Late') },
  { key: 'missed', label: t('Not prayed') },
  // Every value the account added itself, whatever it is called.
  { key: 'other', label: t('Others / custom') },
];

function PrayerBar({ prayer }) {
  const total = prayer.entries || 0;
  const safe = Math.max(total, 1);
  const cells = [
    { key: 'good', value: prayer.good },
    { key: 'late', value: prayer.late },
    { key: 'missed', value: prayer.missed },
    { key: 'other', value: prayer.other }
  ]
    .map((cell) => ({ ...cell, label: SEGMENTS.find((s) => s.key === cell.key)?.label }))
    .filter((cell) => cell.value > 0);

  return (
    <div className="stats-prayer-row">
      <span className="stats-prayer-name">{t(prayer.prayer)}</span>
      <div className="stats-bar" role="figure" aria-label={t('{prayer} status breakdown', { prayer: prayer.prayer })}>
        {cells.map((cell) => (
          <span key={cell.key} className={`stats-bar-cell stats-bar-${cell.key}`}
                style={{ width: `${(cell.value / safe) * 100}%` }}
                title={`${cell.value} ${cell.label}`} />
        ))}
        {cells.length === 0 && <span className="stats-bar-cell stats-bar-empty" title={t('No entries logged')} />}
      </div>
      <span className="stats-prayer-amount">
        {/* On time: the standard on-time values plus custom ones that count. */}
        <strong>{prayer.onTime ?? prayer.good}</strong>/ {total}
        <em>{tx('{rate}% on time', {
  rate: prayer.rate,
})}</em>
      </span>
    </div>
  );
}

// Charity month chart: horizontal bars are more readable on a phone than a
// vertical axis and don't need a separate charting dependency.
function CharityChart({ monthly }) {
  const labels = monthly?.labels || [];
  const amounts = monthly?.amounts || [];
  // The bar fills against the total monthly giving target, so 100% means the
  // targets were met - not "this was the biggest month". Without a target
  // (none set, or an older cached response), fall back to the largest month.
  const target = Number(monthly?.target) || 0;
  const max = target > 0 ? target : Math.max(...amounts, 1);

  return (
    <div className="stats-month-chart">
      {labels.map((label, i) => (
        <div className="stats-month-row" key={label}>
          <span className="stats-month-label">{label}</span>
          <div className="stats-bar">
            {/* Share of the target, capped at 100%. A 2% floor keeps a
                small-but-nonzero month visible. */}
            <span
              className="stats-bar-cell stats-bar-charity"
              style={{ width: `${amounts[i] > 0 ? Math.min(Math.max((amounts[i] / max) * 100, 2), 100) : 0}%` }}
            />
          </div>
          <span className="stats-month-amount">{money(amounts[i])}</span>
        </div>
      ))}
    </div>
  );
}

function ChallengeCard({ challenge }) {
  const current = Number(challenge.currentStreak) || 0;
  const best = Number(challenge.storedBest) || 0;
  const safe = Math.max(best, 1);
  const percent = Math.min((current / safe) * 100, 100);

  return (
    <article className="stats-challenge-card">
      <strong className="stats-challenge-name">{challenge.name}</strong>
      <div className="stats-challenge-numbers">
        <span>{tx('{strong} current', {
  strong: <strong>{current}</strong>,
})}</span>
        <span>{tx('{strong} best', {
  strong: <strong>{best}</strong>,
})}</span>
        <span>{tx('{strong} total check-ins', {
  strong: <strong>{challenge.historyCount}</strong>,
})}</span>
      </div>
      <div className="stats-bar" aria-hidden="true">
        <span className="stats-bar-cell stats-bar-challenge" style={{ width: `${percent}%` }} />
      </div>
    </article>
  );
}

// Per-module filter: shows the module's current value ("Last 30 days") with a
// drop arrow; clicking reveals the options for just that module. Only the
// section it sits in reloads — the rest of the page keeps its report.
function ModuleFilter({ label, active, options, onChange, busy }) {
  const [open, setOpen] = useState(false);
  const current = options.find((opt) => opt.value === active) || options[0];

  return (
    <div className="stats-module-filter">
      <button
        type="button"
        className={`stats-module-filter-btn${busy ? ' is-busy' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span>{current ? current.label : label}</span>
        <span className="material-symbols-rounded" aria-hidden="true">expand_more</span>
      </button>
      {open && (
        <>
          <button type="button" className="stats-module-filter-backdrop" aria-label={t('Close filter menu')}
                  onClick={() => setOpen(false)} />
          <div className="stats-module-filter-menu" role="menu" aria-label={label}>
            {options.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="menuitemradio"
                aria-checked={opt.value === active}
                className={opt.value === active ? 'is-active' : ''}
                onClick={() => { setOpen(false); if (opt.value !== active) onChange(opt.value); }}
              >
                <span>{opt.label}</span>
                {opt.value === active && <span className="material-symbols-rounded" aria-hidden="true">check</span>}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

const SALAH_OPTIONS = [7, 30, 60, 90];
const CHALLENGE_OPTIONS = [7, 30, 60, 90];
const CHARITY_OPTIONS = [6, 12];
const GIVING_SORTS = [
  { value: 'newest', label: t('Newest first') },
  { value: 'oldest', label: t('Oldest first') },
  { value: 'highest', label: t('Highest first') },
];

export default function StatsPage() {
  const { isLoggedIn } = useSession();
  const [filters, setFilters] = useState({ salah: 7, challenges: 7, charityMonths: 6 });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  // Which section is refreshing right now, so its card can dim while the
  // report rebuilds without the whole page losing its content.
  const [busySection, setBusySection] = useState(null);
  const [error, setError] = useState('');
  const fail = useErrorToast();
  const [givingSort, setGivingSort] = useState('newest');

  const load = useCallback(async (nextFilters, section) => {
    setBusySection(section || null);
    setLoading((prevLoading) => section ? prevLoading : true);
    try {
      const payload = await api.get({
        days: nextFilters.salah,
        challengeDays: nextFilters.challenges,
        charityMonths: nextFilters.charityMonths,
        // The day where the reader is standing. The server runs in UTC; using
        // its date made a log written after local midnight look empty.
        today: localDateKey(),
      });
      setData(payload);
      setError('');
    } catch (err) {
      // A report that never arrived is said in the page. A range changed in
      // one section, further down, is a popup: the report on screen stays as
      // it was, and the strip at the top of the page would not be seen.
      const message = t('Could not build the stats report.');
      if (section) fail(message);
      else setError(message);
    } finally {
      setLoading(false);
      setBusySection(null);
    }
  }, [fail]);

  const changeFilter = useCallback((module, value) => {
    setFilters((prev) => {
      const next = { ...prev, [module]: value };
      load(next, module);
      return next;
    });
  }, [load]);

  // isLoggedIn is not known until the shell's boot call resolves. Querying
  // before that can show the sign-in gate to a signed-in person for a moment,
  // or fire a 401 request for a guest.
  useEffect(() => {
    if (isLoggedIn) load(filters);
    // filters deliberately excluded: changes flow through changeFilter, which
    // already reloads with the new value and marks only that section busy.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoggedIn, load]);

  if (isLoggedIn === null) {
    return (
      <>
        <div className="page-header"><h1>{t('Stats')}</h1><p>{t('See where your practice is heading')}</p></div>
        <Loader variant="page" label={t('Building report')} />
      </>
    );
  }

  if (!isLoggedIn) {
    return (
      <>
        <div className="page-header"><h1>{t('Stats')}</h1><p>{t('See where your practice is heading')}</p></div>
        <div className="gate-notice">
          <span className="gate-icon material-symbols-rounded" aria-hidden="true">lock</span>
          <div className="gate-body">
            <h2 className="gate-title">{t('Sign in to see your stats')}</h2>
            <p className="gate-text">
              {t('Salah, challenge and charity reports are built from your own history. Sign in to view them.')}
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

  const salah = data?.salah;
  const challenges = data?.challenges;
  const charity = data?.charity;

  // Recent giving sorts client-side over the list the server already capped,
  // so changing the sort never hits the API. Timestamps, not string compares,
  // so a legacy long-form date still lands in the right place; the server's
  // newest-added tie-break (same-day rows) survives this sort, which is
  // stable.
  const ts = (value) => { const t = Date.parse(String(value)); return Number.isNaN(t) ? 0 : t; };
  const recentRows = [...(charity?.recent || [])].sort((a, b) => {
    if (givingSort === 'highest') return (Number(b.amount) || 0) - (Number(a.amount) || 0);
    if (givingSort === 'oldest') return ts(a.date) - ts(b.date);
    return ts(b.date) - ts(a.date);
  });

  return (
    <>
      <div className="page-header stats-page-header">
        <div>
          <h1>{t('Stats')}</h1>
          <p>{t('A visual report across your Salah, challenge and charity record — each module with its own range.')}</p>
        </div>
      </div>

      {error && <div className="auth-alert" role="alert"><span className="material-symbols-rounded">error</span>{error}</div>}

      {loading && !data ? (
        <Loader variant="page" label={t('Building report')} />
      ) : (
        <>
          {/* --- Salah --- */}
          <section className={`container1 stats-section is-flat${busySection === 'salah' ? ' is-reloading' : ''}`}>
            <div className="stats-section-head">
              <h2>{t('Salah')}</h2>
              <ModuleFilter
                label={t('Report range')}
                active={filters.salah}
                options={SALAH_OPTIONS.map((days) => ({ value: days, label: t('Last {days} days', { days }) }))}
                onChange={(value) => changeFilter('salah', value)}
                busy={busySection === 'salah'}
              />
            </div>
            <div className="stats-tile-grid">
              <StatTile label={t('On-time rate')} value={`${salah?.summary?.onTimeRate ?? 0}%`} />
              <StatTile label={t('Active days')} value={salah?.summary?.activeDays ?? 0} />
              <StatTile label={t('Perfect days')} value={salah?.summary?.perfectDays ?? 0} />
              <StatTile label={t('Current streak')} value={salah?.summary?.streaks?.current ?? 0} />
              <StatTile label={t('Best streak')} value={salah?.summary?.streaks?.best ?? 0} />
            </div>

            <div className="stats-chart-title">{t('Per-prayer breakdown')}</div>
            {/* The segment colours repeat across every row, so what each one
                means is stated once, right above the bars. */}
            <div className="stats-bar-legend">
              {SEGMENTS.map((segment) => (
                <span className="stats-legend-item" key={segment.key}>
                  <span className={`stats-legend-swatch stats-bar-${segment.key}`} aria-hidden="true" />
                  {segment.label}
                </span>
              ))}
            </div>
            <div className="stats-prayer-grid">
              {(salah?.prayers || []).map((prayer) => <PrayerBar key={prayer.prayer} prayer={prayer} />)}
            </div>
          </section>

          {/* --- Challenges --- */}
          <section className={`container1 stats-section is-flat${busySection === 'challenges' ? ' is-reloading' : ''}`}>
            <div className="stats-section-head">
              <h2>{t('Challenges')}</h2>
              <ModuleFilter
                label={t('Report range')}
                active={filters.challenges}
                options={CHALLENGE_OPTIONS.map((days) => ({ value: days, label: t('Last {days} days', { days }) }))}
                onChange={(value) => changeFilter('challenges', value)}
                busy={busySection === 'challenges'}
              />
            </div>
            <div className="stats-tile-grid">
              <StatTile label={t('Total')} value={challenges?.summary?.total ?? 0} />
              <StatTile label={t('Active')} value={challenges?.summary?.active ?? 0} />
              <StatTile label={t('Best streak')} value={challenges?.summary?.bestStreak ?? 0} />
              <StatTile label={t('Check-ins ({days}d)', { days: challenges?.days ?? filters.challenges })} value={challenges?.summary?.recentCheckInTotal ?? 0} />
            </div>

            {challenges?.challenges?.length ? (
              <div className="stats-challenge-grid">
                {challenges.challenges.map((challenge) => <ChallengeCard key={challenge.id} challenge={challenge} />)}
              </div>
            ) : (
              <div className="stats-empty-note">{t('No challenges yet. Add one from the Challenges module.')}</div>
            )}
          </section>

          {/* --- Charity --- */}
          <section className={`container1 stats-section is-flat${busySection === 'charityMonths' ? ' is-reloading' : ''}`}>
            <div className="stats-section-head">
              <h2>{t('Charity')}</h2>
              <ModuleFilter
                label={t('Report range')}
                active={filters.charityMonths}
                options={CHARITY_OPTIONS.map((months) => ({ value: months, label: t('Last {months} months', { months }) }))}
                onChange={(value) => changeFilter('charityMonths', value)}
                busy={busySection === 'charityMonths'}
              />
            </div>
            <div className="stats-tile-grid">
              <StatTile label={t('Total given')} value={money(charity?.summary?.amount)} />
              <StatTile label={t('Goals')} value={charity?.summary?.goals ?? 0} />
              <StatTile label={t('Donations')} value={charity?.summary?.donations ?? 0} />
              <StatTile label={t('Average per goal')} value={money(charity?.summary?.avgPerGoal)} />
            </div>

            <div className="stats-chart-title">{t('Monthly giving')}</div>
            <CharityChart monthly={charity?.monthly} />
          </section>

          {/* --- Recent charity transactions --- */}
          {charity?.recent?.length > 0 && (
            <section className="container1 stats-section">
              <div className="stats-section-head">
                <h2>{t('Recent giving')}</h2>
                {/* Sort is client-side over the capped list the server sent,
                    so it reorders instantly without a reload. */}
                <ModuleFilter
                  label={t('Sort')}
                  active={givingSort}
                  options={GIVING_SORTS}
                  onChange={setGivingSort}
                />
              </div>
              <ul className="stats-donation-list">
                {recentRows.map((entry, i) => (
                  <li key={`${entry.date}-${i}`} className="stats-donation-row">
                    <span className="stats-donation-charity">
                      {entry.charity}
                      {/* The reason the user gave, in the same grey as the
                          date, so the amount keeps its emphasis. */}
                      {entry.note && <span className="stats-donation-reason"> ({entry.note})</span>}
                    </span>
                    <span className="stats-donation-amount">{money(entry.amount)}</span>
                    <span className="stats-donation-date">{entry.date}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </>
  );
}
