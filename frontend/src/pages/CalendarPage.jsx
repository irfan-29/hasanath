import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import Loader from '../components/Loader';
import FormSelect from '../components/FormSelect';
import PageSettings from '../components/PageSettings';
import { t, dirIcon, tx } from '../i18n';

// Markup mirrors views/calendar.ejs.
export default function CalendarPage() {
  const [state, setState] = useState({ loading: true, data: null });
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');

  const load = useCallback(async (m, y) => {
    setState((s) => ({ ...s, loading: true }));
    const query = (m && y) ? `?month=${m}&year=${y}` : '';
    try {
      const data = await api.get('/calendar' + query);
      setState({ loading: false, data });
      // The dropdowns reflect what was actually loaded, not what was asked for -
      // an omitted month resolves to the current one server-side.
      setMonth(String(data.hijriMonthNumber));
      setYear(String(data.hijriYear));
    } catch (err) {
      setState({ loading: false, data: null });
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const d = state.data;

  return (
    <>
      <div className="page-header">
        <h1>{t('Islamic Calendar')}</h1>
        <p>{t('Hijri & Gregorian dates with special Islamic days')}</p>
      </div>

      {state.loading && !d ? <Loader variant="inline" label={t('Loading calendar')} /> : d ? (
        <>
          <div className="container1 calendar-wrapper is-flat">
            <div className="calendar-header">
              <div className="gregorian-title">{d.gregorianMonth} {d.gregorianYear}</div>
              {/* At the end of the month's line, as on the Quran reader. */}
              <PageSettings section="preferences" title={t('Islamic Calendar')} className="is-inline"
                only={['hijriAdjustment']} onClose={(changed) => { if (changed) load(); }} />
              <div className="hijri-title">{tx('{hijriMonth} {hijriYear} AH', {
  hijriMonth: d.hijriMonth,
  hijriYear: d.hijriYear,
})}</div>
            </div>

            <div className="calendar-controls">
              <button type="button" className="btn-ghost btn-icon" aria-label={t('Previous month')}
                      onClick={() => load(Number(month) === 1 ? 12 : Number(month) - 1, Number(month) === 1 ? Number(year) - 1 : year)}>
                <span className="material-symbols-rounded">{dirIcon('chevron_left')}</span>
              </button>
              <FormSelect
                compact
                ariaLabel="Month"
                value={month}
                onChange={setMonth}
                options={Array.from({ length: 12 }, (_, i) => ({
                  value: String(i + 1),
                  label: String(i + 1),
                }))}
              />
              <input type="number" value={year} onChange={(e) => setYear(e.target.value)} />
              <button type="button" className="btn btn-primary btn-sm" onClick={() => load(Number(month), Number(year))}>
                <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_forward')}</span>
                {t('Go')}
              </button>
              <button type="button" className="btn-ghost btn-icon" aria-label={t('Next month')}
                      onClick={() => load(Number(month) === 12 ? 1 : Number(month) + 1, Number(month) === 12 ? Number(year) + 1 : year)}>
                <span className="material-symbols-rounded">{dirIcon('chevron_right')}</span>
              </button>
            </div>

            <table className="calendar-table">
              <thead>
                <tr>{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((dow) => <th key={dow}>{dow}</th>)}</tr>
              </thead>
              <tbody>
                {d.weeks.map((week, wi) => (
                  <tr key={wi}>
                    {week.map((day, di) => (
                      <td key={di} className={day ? undefined : 'is-empty'}>
                        {day ? (
                          <div className="date-box">
                            <div className="greg">{day.gregorian}</div>
                            <div className="hijri">{day.hijri}</div>
                          </div>
                        ) : (
                          <span style={{ display: 'block', height: '100%' }} />
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Table markup copied from views/calendar.ejs so the existing
              .badge-info / table styles apply. My first pass invented
              .special-day classes the stylesheet has never heard of. */}
          <div className="container1 is-flat calendar-events">
            <table className="table table-striped">
              <thead>
                <tr><th>{t('Date')}</th><th>{t('Event')}</th><th>{t('Hijri Date')}</th></tr>
              </thead>
              <tbody>
                {d.specialDays.map((day, i) => (
                  <tr key={`${day.date}-${i}`}>
                    <td>{day.date}<br /><span className="badge badge-info">{day.weekday}</span></td>
                    <td><strong>{day.event}</strong></td>
                    <td><em>{day.hijriDate}<br />{day.hijriYear}</em></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="container1"><p className="post-empty">{t('Could not load the calendar.')}</p></div>
      )}
    </>
  );
}
