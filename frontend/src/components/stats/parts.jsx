import { useState } from 'react';
import { Link } from 'react-router-dom';
import { t, dirIcon } from '../../i18n';

export { STATS_MODULES, statsModule } from '../../services/statsModules';

// The pieces the three stats pages share.

// The heading of a module's own page: the way back to the list, then its name.
// On a phone the name is in the top bar, so only the way back shows.
export function StatsHeader({ module }) {
  return (
    <div className="page-header">
      <Link to="/stats" className="settings-back-link">
        <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_back')}</span>
        {t('Stats')}
      </Link>
      <h1>{module.title}</h1>
      <p>{module.hint}</p>
    </div>
  );
}

export function StatTile({ label, value, meta }) {
  return (
    <div className="stats-tile">
      <span className="stats-tile-label">{label}</span>
      <strong className="stats-tile-value">{value}</strong>
      {meta && <span className="stats-tile-meta">{meta}</span>}
    </div>
  );
}

// The streak's flame. Lit, it flickers and throws two sparks, as it does in
// the celebration; at 0 it is there, unlit.
export function Flame({ lit = true, small = false }) {
  return (
    <span className={`stats-flame${lit ? ' is-lit' : ''}${small ? ' is-small' : ''}`} aria-hidden="true">
      <span className="material-symbols-rounded">local_fire_department</span>
    </span>
  );
}

// A range picker: shows the current value ("Last 30 days") with a drop arrow;
// pressing it offers the other ranges.
export function ModuleFilter({ label, active, options, onChange, busy }) {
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
