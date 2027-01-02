import { useState } from 'react';
import Loader from '../Loader';
import GuestNote from '../GuestNote';
import { t, tn } from '../../i18n';
import { ModuleFilter, StatTile, StatsHeader, statsModule } from './parts';
import { useAsked, useStatsReport } from './useStatsReport';

const money = (value) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 }).format(Number(value) || 0);

const RANGES = [6, 12];
const GIVING_SORTS = [
  { value: 'newest', label: t('Newest first') },
  { value: 'oldest', label: t('Oldest first') },
  { value: 'highest', label: t('Highest first') },
];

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
                small-but-nonzero month visible; a month with nothing given
                has no bar at all. */}
            {amounts[i] > 0 && (
              <span
                className="stats-bar-cell stats-bar-charity"
                style={{ width: `${Math.min(Math.max((amounts[i] / max) * 100, 2), 100)}%` }}
              />
            )}
          </div>
          <span className="stats-month-amount">{money(amounts[i])}</span>
        </div>
      ))}
    </div>
  );
}

// Where the giving went: every goal with what it has received, the largest
// first. The bar is the goal's share of the largest.
function GoalList({ goals }) {
  const given = goals.filter((goal) => goal.donated > 0).sort((a, b) => b.donated - a.donated);
  if (!given.length) return null;
  const largest = given[0].donated;
  return (
    <section className="container1 stats-card">
      <div className="stats-card-head">
        <h2>{t('By goal')}</h2>
      </div>
      <ul className="stats-goals">
        {given.map((goal) => (
          <li className="stats-goal" key={goal.id}>
            <div className="stats-goal-top">
              <strong>{goal.name}</strong>
              <span className="stats-goal-amount">{money(goal.donated)}</span>
            </div>
            <div className="stats-bar" aria-hidden="true">
              <span className="stats-bar-cell stats-bar-charity" style={{ width: `${Math.max((goal.donated / largest) * 100, 2)}%` }} />
            </div>
            <span className="stats-goal-count">{tn(goal.donationCount, '{n} donation', '{n} donations')}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function CharityStats() {
  const module = statsModule('charity');
  const [asked, ask] = useAsked({ charityMonths: 6 });
  const [givingSort, setGivingSort] = useState('newest');
  const { ready, data, error, busy } = useStatsReport('charity', asked);
  const charity = data ? data.charity : null;
  // The range on screen is the report's own (see ChallengeStats).
  const months = (charity && charity.months) || asked.charityMonths;

  // Recent giving sorts client-side over the list the server already capped,
  // so changing the sort never hits the API. Timestamps, not string compares,
  // so a legacy long-form date still lands in the right place; the server's
  // newest-added tie-break (same-day rows) survives this sort, which is
  // stable.
  const stamp = (value) => { const at = Date.parse(String(value)); return Number.isNaN(at) ? 0 : at; };
  const recentRows = [...(charity?.recent || [])].sort((a, b) => {
    if (givingSort === 'highest') return (Number(b.amount) || 0) - (Number(a.amount) || 0);
    if (givingSort === 'oldest') return stamp(a.date) - stamp(b.date);
    return stamp(b.date) - stamp(a.date);
  });

  return (
    <>
      <StatsHeader module={module} />

      {error && <div className="auth-alert" role="alert"><span className="material-symbols-rounded">error</span>{error}</div>}

      {!ready || (!charity && !error) ? (
        <Loader variant="page" label={t('Building report')} />
      ) : charity && (
        <div className="stats-view">
          <section className={`container1 stats-card${busy ? ' is-reloading' : ''}`}>
            <div className="stats-card-head">
              <h2>{t('Charity')}</h2>
              <ModuleFilter
                label={t('Report range')}
                active={months}
                options={RANGES.map((count) => ({ value: count, label: t('Last {months} months', { months: count }) }))}
                onChange={(count) => ask({ charityMonths: count })}
                busy={busy}
              />
            </div>
            <div className="stats-tile-grid is-even">
              <StatTile label={t('Total given')} value={money(charity.summary?.amount)} />
              <StatTile label={t('Goals')} value={charity.summary?.goals ?? 0} />
              <StatTile label={t('Donations')} value={charity.summary?.donations ?? 0} />
              <StatTile label={t('Average per goal')} value={money(charity.summary?.avgPerGoal)} />
            </div>

            <div className="stats-chart-title">{t('Monthly giving')}</div>
            <CharityChart monthly={charity.monthly} />
          </section>

          <GoalList goals={charity.goals || []} />

          {charity.recent?.length > 0 && (
            <section className="container1 stats-card">
              <div className="stats-card-head">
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
        </div>
      )}

      <GuestNote />
    </>
  );
}
