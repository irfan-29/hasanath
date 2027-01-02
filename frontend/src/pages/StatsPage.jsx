import { Link, Navigate, useParams } from 'react-router-dom';
import GuestNote from '../components/GuestNote';
import SalahStats from '../components/stats/SalahStats';
import ChallengeStats from '../components/stats/ChallengeStats';
import CharityStats from '../components/stats/CharityStats';
import { Flame, STATS_MODULES } from '../components/stats/parts';
import { useStatsReport } from '../components/stats/useStatsReport';
import useFillScreen from '../hooks/useFillScreen';
import { t, tn, dirIcon } from '../i18n';

// Stats is three reports, each on a page of its own, the way Settings is a
// list of sections:
//
//   /stats             the list: Salah, Challenges, Charity, each with the
//                      three figures that say the most about it
//   /stats/salah       components/stats/SalahStats.jsx
//   /stats/challenges  components/stats/ChallengeStats.jsx
//   /stats/charity     components/stats/CharityStats.jsx
//
// "View stats" on the Salah, Challenges and Charity pages opens that module's
// own report.

const money = (value) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 }).format(Number(value) || 0);

// The three figures under each name. Until the report arrives each is a dash,
// so the list keeps its shape while it loads.
function glance(id, data) {
  const dash = '–';
  if (id === 'salah') {
    const report = data?.salah?.report;
    const streak = report ? report.streak.current : null;
    return [
      {
        value: streak === null ? dash : streak,
        label: t('day streak'),
        flame: streak === null ? null : streak > 0,
      },
      { value: report ? `${report.periods.month.rate}%` : dash, label: t('on time, 30 days') },
      {
        value: report ? report.periods.month.fullDays : dash,
        label: tn(report ? report.periods.month.fullDays : 0, 'day all on time', 'days all on time'),
      },
    ];
  }
  if (id === 'challenges') {
    const summary = data?.challenges?.summary;
    return [
      { value: summary ? summary.active : dash, label: t('Active') },
      { value: summary ? summary.bestStreak : dash, label: t('Best streak') },
      { value: summary ? summary.recentCheckInTotal : dash, label: t('Check-ins ({days}d)', { days: data?.challenges?.days ?? 30 }) },
    ];
  }
  const charity = data?.charity;
  const amounts = charity?.monthly?.amounts || [];
  return [
    { value: charity ? money(amounts[amounts.length - 1]) : dash, label: t('This month') },
    { value: charity ? money(charity.summary?.amount) : dash, label: t('Total given') },
    { value: charity ? charity.summary?.donations ?? 0 : dash, label: t('Donations') },
  ];
}

function StatsIndex() {
  const { data, error } = useStatsReport('', { days: 30, challengeDays: 30, charityMonths: 6 });
  // The three cards share the screen between them, so a tall phone has no
  // empty band above the tab bar.
  const fill = useFillScreen();

  return (
    <>
      <div className="page-header">
        <h1>{t('Stats')}</h1>
        <p>{t('See where your practice is heading')}</p>
      </div>

      {error && <div className="auth-alert" role="alert"><span className="material-symbols-rounded">error</span>{error}</div>}

      <div className="stats-index" ref={fill}>
        {STATS_MODULES.map((module) => (
          <Link key={module.id} to={`/stats/${module.id}`} className="container1 stats-index-card">
            <span className="stats-index-head">
              <span className="settings-nav-icon material-symbols-rounded" aria-hidden="true">{module.icon}</span>
              <span className="settings-nav-text">
                <span className="settings-nav-label">{module.label}</span>
                <span className="settings-nav-hint">{module.hint}</span>
              </span>
              <span className="settings-nav-chevron material-symbols-rounded" aria-hidden="true">{dirIcon('chevron_right')}</span>
            </span>
            <span className="stats-index-glance">
              {glance(module.id, data).map((figure) => (
                <span className="stats-glance" key={figure.label}>
                  <strong>
                    {figure.flame !== undefined && figure.flame !== null && <Flame small lit={figure.flame} />}
                    {figure.value}
                  </strong>
                  <span>{figure.label}</span>
                </span>
              ))}
            </span>
          </Link>
        ))}
      </div>

      <GuestNote />
    </>
  );
}

export default function StatsPage() {
  const { module } = useParams();
  if (module === 'salah') return <SalahStats />;
  if (module === 'challenges') return <ChallengeStats />;
  if (module === 'charity') return <CharityStats />;
  // An address that names no report (an old link, a typo) is the list.
  if (module) return <Navigate to="/stats" replace />;
  return <StatsIndex />;
}
