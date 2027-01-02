import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { useSession } from '../hooks/useSession.jsx';
import { t } from '../i18n';
import { FOOTER_SLOTS, orderedModules } from '../services/footerModules';
import PageSettings, { PreferencesIcon } from './PageSettings';

// The phone navigation: a fixed five-slot footer like the native apps this
// shell replaces the drawer with. Four slots go straight to modules and the
// fifth ("More") opens a sheet with everything else, so no screen is more
// than one tap away and nothing depends on a hamburger. Which four, and in
// what order, the reader chooses (services/footerModules.js); the third is
// the big centre button.

// Same rule as the sidebar: exact match, and reading a surah or a hadith
// collection keeps its module lit.
function isActive(pathname, linkPath) {
  return pathname === linkPath
    || (linkPath === '/stats' && pathname.startsWith('/stats/'))
    || (linkPath === '/salah' && pathname.startsWith('/salah/'))
    || (linkPath === '/quran' && (pathname.startsWith('/surah') || pathname.startsWith('/quran/')))
    || (linkPath === '/hadith' && pathname.startsWith('/hadith'));
}

// The footer itself, also drawn as the live preview in Settings (`preview`:
// plain tiles, no links).
export function TabBarItems({ modules, pathname = '', preview = false, moreProps = {} }) {
  const footer = modules.slice(0, FOOTER_SLOTS);
  const Tag = preview ? 'span' : Link;
  const linkProps = (m) => (preview ? {} : { to: m.to, 'aria-current': isActive(pathname, m.path) ? 'page' : undefined });
  return (
    <>
      {footer.map((m, index) => (
        index === 2 ? (
          <div className="tabbar-center" key={m.id}>
            <Tag
              {...linkProps(m)}
              className={`tabbar-center-btn${isActive(pathname, m.path) ? ' is-active' : ''}`}
              aria-label={(m.short || m.label)()}
            >
              <span className="material-symbols-rounded" aria-hidden="true" data-icon={m.icon}>{m.icon}</span>
            </Tag>
            <span className={`tabbar-label${isActive(pathname, m.path) ? ' is-active' : ''}`}>{(m.short || m.label)()}</span>
          </div>
        ) : (
          <Tag
            key={m.id}
            {...linkProps(m)}
            className={`tabbar-item${isActive(pathname, m.path) ? ' is-active' : ''}`}
          >
            <span className="tabbar-icon material-symbols-rounded" aria-hidden="true" data-icon={m.icon}>{m.icon}</span>
            <span className="tabbar-label">{(m.short || m.label)()}</span>
          </Tag>
        )
      ))}
      {preview ? (
        <span className={`tabbar-item${preview === 'open' ? ' is-open' : ''}`}>
          <span className="tabbar-icon material-symbols-rounded" aria-hidden="true">more_horiz</span>
          <span className="tabbar-label">{t('More')}</span>
        </span>
      ) : (
        <button type="button" {...moreProps}>
          <span className="tabbar-icon material-symbols-rounded" aria-hidden="true">more_horiz</span>
          <span className="tabbar-label">{t('More')}</span>
        </button>
      )}
    </>
  );
}

export default function TabBar() {
  const { pathname } = useLocation();
  const { isAdmin, footerOrder } = useSession();
  const modules = orderedModules(footerOrder);
  const MORE = modules.slice(FOOTER_SLOTS).map((m) => ({ ...m, label: m.label() }));
  const [sheetOpen, setSheetOpen] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const sheetRef = useRef(null);
  const moreBtnRef = useRef(null);

  // An admin entry is appended only for an administrator (ADMIN_EMAILS or an
  // account granted the flag), so the portal stays invisible to everyone else
  // on a phone as well as the sidebar.
  const more = isAdmin
    ? [...MORE, { to: '/admin', path: '/admin', icon: 'admin_panel_settings', label: t('Admin') }]
    : MORE;

  // A route change closes the sheet, the same contract the drawer had.
  useEffect(() => {
    setSheetOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!sheetOpen) return undefined;
    const closeOnOutside = (event) => {
      // The sheet is portaled to <body>; the More button must count as inside,
      // or the pointerdown that closes the sheet is followed by the button's
      // own click and immediately re-opens it.
      if (!sheetRef.current?.contains(event.target) && !moreBtnRef.current?.contains(event.target)) {
        setSheetOpen(false);
      }
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setSheetOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [sheetOpen]);

  return (
    <>
      <nav className="tabbar" aria-label={t('App navigation')}>
        <TabBarItems
          modules={modules}
          pathname={pathname}
          moreProps={{
            ref: moreBtnRef,
            className: `tabbar-item${sheetOpen ? ' is-open' : ''}`,
            'aria-expanded': sheetOpen,
            'aria-haspopup': 'dialog',
            onClick: () => setSheetOpen((open) => !open),
          }}
        />
      </nav>

      <PageSettings section="footer" trigger={false} open={prefsOpen} onOpenChange={setPrefsOpen} />

      {sheetOpen && createPortal(
        <>
          <div className="tabbar-sheet-scrim" aria-hidden="true" onPointerDown={() => setSheetOpen(false)} />
          <div
            ref={sheetRef}
            className="tabbar-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={t('More modules')}
          >
            <div className="tabbar-sheet-grip" aria-hidden="true" />
            {/* The footer's own preferences: which modules sit where. */}
            <div className="tabbar-sheet-head">
              <div className="tabbar-sheet-title">{t('More modules')}</div>
              <button
                type="button"
                className="page-settings-btn"
                aria-label={t('{name} settings', { name: t('Footer') })}
                title={t('{name} settings', { name: t('Footer') })}
                onClick={() => { setSheetOpen(false); setPrefsOpen(true); }}
              >
                <PreferencesIcon />
              </button>
            </div>
            <div className="tabbar-sheet-grid">
              {more.map((tab) => (
                <Link
                  key={tab.to}
                  to={tab.to}
                  className={`tabbar-sheet-item${isActive(pathname, tab.path) ? ' is-active' : ''}`}
                >
                  <span className="tabbar-sheet-tile">
                    <span className="material-symbols-rounded" aria-hidden="true" data-icon={tab.icon}>{tab.icon}</span>
                  </span>
                  <span className="tabbar-sheet-label">{tab.label}</span>
                </Link>
              ))}
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  );
}
