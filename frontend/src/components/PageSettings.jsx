import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import SettingsPage from '../pages/SettingsPage';
import { SETTINGS_SECTIONS } from '../services/settingsSections';
import { t } from '../i18n';

// A page's own preferences, opened from a plain sliders icon on that page: the Quran
// reader gets Settings › Quran, the Salah tracker Settings › Salah, and so on.
// The sheet draws the same Settings section (search, downloads and all), so
// the two places can never offer different choices. `only` narrows a shared
// section to the rows the page uses; `children` are the page's own choices
// kept on this device (the reader's view), drawn above the saved ones.
// When the sheet closes, `onClose(changed)` says whether a saved setting
// changed, so the page reloads only then and the change is on screen as soon
// as the reader is back on it.
// `open` / `onOpenChange` let the page open the sheet from elsewhere too
// (Salah Timings' "Change" under the times).
// `trigger={false}` draws no icon of its own: the page opens the sheet itself
// (the footer's More sheet does, after closing).
export default function PageSettings({ section, only = null, title = '', children = null, onClose, className = '', open: openProp, onOpenChange, trigger = true }) {
  const [openState, setOpenState] = useState(false);
  const open = openProp === undefined ? openState : openProp;
  const setOpen = (next) => {
    if (openProp === undefined) setOpenState(next);
    if (onOpenChange) onOpenChange(next);
  };
  const button = useRef(null);
  const changed = useRef(false);
  const entry = SETTINGS_SECTIONS.find((item) => item.id === section);
  const heading = title || (entry ? entry.label : t('Settings'));

  const close = () => {
    setOpen(false);
    if (onClose) onClose(changed.current);
    window.setTimeout(() => button.current?.focus(), 0);
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      // A picker opened from the sheet closes first; it handles its own key.
      if (event.key === 'Escape' && !document.querySelector('.picker-sheet:not(.page-settings-sheet), .edition-sheet')) close();
    };
    document.addEventListener('keydown', onKey);
    changed.current = false;
    const onSaved = () => { changed.current = true; };
    window.addEventListener('hasanath:settings-saved', onSaved);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('hasanath:settings-saved', onSaved);
      document.body.style.overflow = overflow;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <>
      {trigger && (
      <button
        ref={button}
        type="button"
        className={`page-settings-btn${className ? ` ${className}` : ''}`}
        aria-label={t('{name} settings', { name: heading })}
        title={t('{name} settings', { name: heading })}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {/* Sliders, as in the reading apps people know: "how this page reads".
            Drawn here, so the icon font subset needs nothing new. */}
        <svg className="page-settings-icon" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
          <path fill="currentColor" d="M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z" />
        </svg>
      </button>
      )}
      {open && createPortal(
        <>
          <div className="sheet-scrim" aria-hidden="true" onPointerDown={close} />
          <div className="bottom-sheet picker-sheet page-settings-sheet" role="dialog" aria-modal="true" aria-labelledby="page-settings-title">
            <div className="sheet-grip" aria-hidden="true" />
            <div className="sheet-head">
              <div className="sheet-heading">
                <span className="sheet-kicker">{t('Settings')}</span>
                <h2 className="sheet-title" id="page-settings-title">{heading}</h2>
              </div>
              <button type="button" className="sheet-close" aria-label={t('Close')} onClick={close}>
                <span className="material-symbols-rounded" aria-hidden="true">close</span>
              </button>
            </div>
            <div className="page-settings-body">
              {children}
              <SettingsPage embedded section={section} only={only} />
              <Link to={`/settings/${section === 'preferences' ? 'preferences' : section}`} className="page-settings-all" onClick={() => setOpen(false)}>
                {t('Open in Settings')}
                <span className="material-symbols-rounded" aria-hidden="true">chevron_right</span>
              </Link>
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  );
}

// The sliders icon itself, for a page that draws its own button.
export function PreferencesIcon() {
  return (
    <svg className="page-settings-icon" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z" />
    </svg>
  );
}

// One choice kept on this device, drawn like the other settings in the sheet:
// a heading and a list of rows with a tick on the chosen one.
export function PageChoice({ label, name, value, options, onChange }) {
  return (
    <div className="page-choice">
      <div className="form-section-title">{label}</div>
      <div className="tg-modules">
        {options.map((option) => (
          <div className="tg-module" key={option.value}>
            <label className="tg-row tg-row-module tg-row-wide">
              <input type="radio" name={name} checked={value === option.value} onChange={() => onChange(option.value)} />
              <span className="tg-check material-symbols-rounded" aria-hidden="true"></span>
              <span>
                <strong>{option.label}</strong>
                {option.hint && <span className="tg-sub">{option.hint}</span>}
              </span>
            </label>
          </div>
        ))}
      </div>
    </div>
  );
}
