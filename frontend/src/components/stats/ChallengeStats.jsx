import Loader from '../Loader';
import GuestNote from '../GuestNote';
import { localDateKey, shiftDateKey } from '../../utils/date';
import { t, tx, locale } from '../../i18n';
import { Flame, ModuleFilter, StatTile, StatsHeader, statsModule } from './parts';
import { useAsked, useStatsReport } from './useStatsReport';

const RANGES = [7, 30, 60, 90];
// The most days a card draws as dots. A longer range still counts every
// check-in; the dots show its latest part.
const STRIP_DAYS = 30;

const dayTitle = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12).toLocaleDateString(locale('en-GB'), { weekday: 'short', day: 'numeric', month: 'short' });
};

function ChallengeCard({ challenge, days }) {
  const current = Number(challenge.currentStreak) || 0;
  const best = Number(challenge.storedBest) || 0;
  const done = new Set(challenge.recentCheckIns || []);
  const today = localDateKey();
  const strip = Array.from({ length: days }, (_, index) => shiftDateKey(today, index - (days - 1)));

  return (
    <article className="stats-challenge-card">
      <div className="stats-challenge-top">
        <strong className="stats-challenge-name">{challenge.name}</strong>
        <span className={`stats-prayer-run${current > 0 ? ' is-lit' : ''}`}>
          <Flame small lit={current > 0} />
          <b>{current}</b>
          <span>{t('Best {best}', { best })}</span>
        </span>
      </div>
      {/* One dot a day, oldest first: filled on the days it was checked in. */}
      <div className="stats-strip" role="img"
           aria-label={t('{count} check-ins in the last {days} days', { count: strip.filter((day) => done.has(day)).length, days })}>
        {strip.map((day) => (
          <i key={day} className={done.has(day) ? 'is-done' : ''} title={dayTitle(day)} />
        ))}
      </div>
      <div className="stats-challenge-numbers">
        <span>{tx('{strong} total check-ins', {
          strong: <strong>{challenge.historyCount}</strong>,
        })}</span>
      </div>
    </article>
  );
}

export default function ChallengeStats() {
  const module = statsModule('challenges');
  const [asked, ask] = useAsked({ challengeDays: 30 });
  const { ready, data, error, busy } = useStatsReport('challenges', asked);
  const challenges = data ? data.challenges : null;
  // The range on screen is the report's own, which is the one asked for unless
  // the newest question could not be answered.
  const shownDays = (challenges && challenges.days) || asked.challengeDays;

  return (
    <>
      <StatsHeader module={module} />

      {error && <div className="auth-alert" role="alert"><span className="material-symbols-rounded">error</span>{error}</div>}

      {!ready || (!challenges && !error) ? (
        <Loader variant="page" label={t('Building report')} />
      ) : challenges && (
        <section className={`container1 stats-card${busy ? ' is-reloading' : ''}`}>
          <div className="stats-card-head">
            <h2>{t('Challenges')}</h2>
            <ModuleFilter
              label={t('Report range')}
              active={shownDays}
              options={RANGES.map((count) => ({ value: count, label: t('Last {days} days', { days: count }) }))}
              onChange={(count) => ask({ challengeDays: count })}
              busy={busy}
            />
          </div>
          {/* Three to a row: how many are running out of all there are, the
              best streak any has reached, and the check-ins in the range. */}
          <div className="stats-tile-grid">
            <StatTile
              label={t('Active')}
              value={<bdi dir="ltr">{challenges.summary?.active ?? 0}<small>/{challenges.summary?.total ?? 0}</small></bdi>}
            />
            <StatTile label={t('Best streak')} value={challenges.summary?.bestStreak ?? 0} />
            <StatTile label={t('Check-ins ({days}d)', { days: shownDays })} value={challenges.summary?.recentCheckInTotal ?? 0} />
          </div>

          {challenges.challenges?.length ? (
            <div className="stats-challenge-grid">
              {challenges.challenges.map((challenge) => (
                <ChallengeCard key={challenge.id} challenge={challenge} days={Math.min(shownDays, STRIP_DAYS)} />
              ))}
            </div>
          ) : (
            <div className="stats-empty-note">{t('No challenges yet. Add one from the Challenges module.')}</div>
          )}
        </section>
      )}

      <GuestNote />
    </>
  );
}
