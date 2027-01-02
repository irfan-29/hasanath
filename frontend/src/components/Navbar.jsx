import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { api } from '../services/api';
import { useUnreadNotifications } from '../hooks/useNotifications.jsx';
import { SETTINGS_SECTIONS } from '../services/settingsSections';
import { statsModuleAt } from '../services/statsModules';
import Avatar from './Avatar';
import { t, dirIcon } from '../i18n';

// Emits the same markup and class names as views/navbar.ejs, so the shared
// stylesheet applies unchanged. The first React version defined a parallel set
// of class names, which is why it looked like a different site.

const PRIMARY = [
  { to: '/quran', path: '/quran', icon: 'auto_stories', label: t('Quran') },
  { to: '/hadith', path: '/hadith', icon: 'library_books', label: t('Hadith') },
  { to: '/salah', path: '/salah', icon: 'checklist_rtl', label: t('Salah Tracker') },
  { to: '/salah-timings', path: '/salah-timings', icon: 'schedule', label: t('Salah Timings') },
  { to: '/qibla', path: '/qibla', icon: 'explore', label: t('Qibla') },
  { to: '/masjids', path: '/masjids', icon: 'mosque', label: t('Masjids Nearby') },
  { to: '/calendar', path: '/calendar', icon: 'calendar_month', label: t('Islamic Calendar') },
  { to: '/challenges', path: '/challenges', icon: 'emoji_events', label: t('Challenges') },
  { to: '/dhikr', path: '/dhikr', icon: 'menu_book', label: t('Dhikr & Dua') },
  { to: '/charity', path: '/charity', icon: 'volunteer_activism', label: t('Charity') },
  { to: '/stats', path: '/stats', icon: 'bar_chart', label: t('Stats') },
  { to: '/posts', path: '/posts', icon: 'favorite', label: t('Posts') },
];

const ACCOUNT = [
  { to: '/notifications', path: '/notifications', icon: 'notifications', label: t('Notifications') },
  { to: '/account', path: '/account', icon: 'account_circle', label: t('Account') },
  { to: '/settings', path: '/settings', icon: 'settings', label: t('Settings') },
];

// Maps the current route to the short module name shown in the chrome in place
// of the old "Pray · Track · Grow" tagline. The sidebar brand keeps its mosque
// icon on the left; only the text swaps to the active module.
const MODULE_NAMES = {
  '/quran': t('Quran'),
  '/surah': t('Quran'),
  '/hadith': t('Hadith'),
  // Before '/salah': the first name that fits is the one used.
  '/salah/qaza': t('Qaza'),
  '/salah': t('Salah'),
  '/salah-timings': t('Salah Timings'),
  '/qibla': t('Qibla'),
  '/masjids': t('Masjids'),
  '/calendar': t('Calendar'),
  '/challenges': t('Challenges'),
  '/dhikr': t('Dhikr & Dua'),
  '/charity': t('Charity'),
  '/stats': t('Stats'),
  '/posts': t('Posts'),
  '/notifications': t('Notifications'),
  '/account': t('Account'),
  '/settings': t('Settings'),
  '/admin': t('Admin'),
};

function moduleName(pathname) {
  // A settings section names itself in the chrome, so the big page title can
  // stay out of the way on a phone. Unknown sections fall back to "Settings".
  if (pathname.startsWith('/settings/')) {
    const id = pathname.split('/')[2];
    const section = SETTINGS_SECTIONS.find((entry) => entry.id === id);
    if (section) return section.label;
  }
  // So does one of the three stats reports: "Salah stats", not "Stats".
  const report = statsModuleAt(pathname);
  if (report) return report.title;
  const key = Object.keys(MODULE_NAMES).find(
    (k) => pathname === k || pathname.startsWith(k + '/')
  );
  return MODULE_NAMES[key] || 'Hasanath';
}

// Same rule as the EJS script: exact match, plus the reader counting as part of
// Quran so the section stays highlighted while reading an ayah.
function isActive(pathname, linkPath) {
  return pathname === linkPath
    || (linkPath === '/settings' && pathname.startsWith('/settings/'))
    || (linkPath === '/stats' && pathname.startsWith('/stats/'))
    || (linkPath === '/salah' && pathname.startsWith('/salah/'))
    || (linkPath === '/quran' && pathname.startsWith('/surah'))
    || (linkPath === '/hadith' && pathname.startsWith('/hadith'));
}

export default function Navbar({ session }) {
  const { pathname } = useLocation();
  // Driving the rail from state, rather than toggling the class by hand, lets
  // the toggler's arrow point the way the rail will move: left to close, right
  // to open.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const accountBtnRef = useRef(null);
  const accountMenuRef = useRef(null);
  const { unread } = useUnreadNotifications();

  // On a fresh load the brand ("Hasanath / Pray · Track · Grow") shows for a
  // few seconds before the chrome swaps to the active module's name, so the
  // app's identity still lands on first paint. This swap only happens on the
  // phone top bar: on desktop the brand stays put because the page header
  // already carries the module name.
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)');
    const handler = (e) => setIsMobile(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const [showBrand, setShowBrand] = useState(true);
  useEffect(() => {
    if (!isMobile) return undefined;
    const timer = setTimeout(() => setShowBrand(false), 3000);
    return () => clearTimeout(timer);
  }, [isMobile]);

  const currentModule = moduleName(pathname);
  // A settings section names itself straight away: the page's own heading is
  // hidden on a phone, so the top bar is the only place that says where you
  // are. Other pages still let the brand land first.
  const inSettingsSection = pathname.startsWith('/settings/');
  // One of the stats reports does the same, for the same reason.
  const inStatsReport = Boolean(statsModuleAt(pathname));
  const showModule = isMobile && (!showBrand || inSettingsSection || inStatsReport);
  const displayTitle = showModule ? currentModule : 'Hasanath';
  // The app's name and its tagline are the brand: they stay in English in
  // every language.
  const displaySubtitle = showModule ? '' : 'Pray · Track · Grow';

  const handle = session.username || '';
  // The friendly name is what the chrome greets people with; the handle stays
  // visible beside it as the unique identity (the same split Instagram uses).
  const name = session.displayName || handle;
  const badge = unread > 9 ? '9+' : String(unread);
  // The identity in the chrome is also the way into your own profile. Accounts
  // that predate usernames still have an Account page to land on.
  const profilePath = handle ? `/u/${handle}` : '/account';

  const signOut = useCallback(async () => {
    try {
      await api.post('/auth/logout', {});
    } catch (err) {
      // A failed sign-out must not leave the user believing they are signed out,
      // so fall through to a reload anyway and let the server decide.
    }
    // Full reload, not a route change: signing out has to reset everything the
    // session owned (the audio player, in-flight page state), and the shell
    // re-reads /api/app/meta from scratch on load.
    window.location.href = '/';
  }, []);

  // A route change closes the phone account menu, the same contract the drawer
  // had: tap a destination and the chrome gets out of the way.
  useEffect(() => {
    setAccountOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!accountOpen) return undefined;
    const closeOnOutside = (event) => {
      // The menu is portaled to <body>, so without the second check a tap on
      // Account/Sign out closed the menu on pointerdown and the click never
      // landed - both items looked dead on a real phone.
      if (!accountBtnRef.current?.contains(event.target) && !accountMenuRef.current?.contains(event.target)) {
        setAccountOpen(false);
      }
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setAccountOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [accountOpen]);

  const link = (item) => (
    <li className="nav-item" key={item.to}>
      <Link to={item.to} className={`nav-link${isActive(pathname, item.path) ? ' active' : ''}`} data-path={item.path}>
        <span className="nav-icon material-symbols-rounded" data-icon={item.icon}>{item.icon}</span>
        <span className="nav-label">{item.label}</span>
        {item.to === '/notifications' && unread > 0 && (
          <span className="nav-badge" aria-label={t('{n} unread', { n: unread })}>{badge}</span>
        )}
      </Link>
      <span className="nav-tooltip">
        {item.label}{item.to === '/notifications' && unread > 0 ? ` (${unread})` : ''}
      </span>
    </li>
  );

  return (
    <aside className={`sidebar${sidebarCollapsed ? ' collapsed' : ''}`}>
      <header className="sidebar-header">
        {/* The brand goes to the app's home, not the marketing page: a guest who is
              already inside should stay inside. The landing page has its own
              brand link. */}
        <Link to={session.homePath || '/quran'} className="header-logo">
          <div className="logo-icon">
            <span className="material-symbols-rounded">mosque</span>
          </div>
          <div className="logo-text">
            <h5 key={displayTitle}>{displayTitle}</h5>
            {displaySubtitle && (
              <span key={displaySubtitle}>{displaySubtitle}</span>
            )}
          </div>
        </Link>
        {/* Phone chrome: qibla and prayer timings sit beside the account in the
            top-right corner the hamburger used to hold; settings lives inside
            the account menu. The drawer itself is gone - the fixed footer
            (TabBar) carries the modules now. */}
        <div className="header-actions">
          {session.isLoggedIn ? (
            <>
              <Link to="/qibla" className="header-action-btn" aria-label={t('Qibla direction')}>
                <span className="material-symbols-rounded" aria-hidden="true">explore</span>
              </Link>
              <Link to="/salah-timings" className="header-action-btn" aria-label={t('Salah timings')}>
                <span className="material-symbols-rounded" aria-hidden="true">schedule</span>
              </Link>
              <Link
                to="/notifications"
                className="header-action-btn"
                aria-label={unread > 0 ? t('Notifications, {n} unread', { n: unread }) : t('Notifications')}
              >
                <span className="material-symbols-rounded" aria-hidden="true">notifications</span>
                {unread > 0 && <span className="header-action-badge" aria-hidden="true">{badge}</span>}
              </Link>

              <div className="header-account" ref={accountBtnRef}>
              <button
                type="button"
                className="header-account-btn"
                aria-label={name ? t('Account menu for {name}', { name }) : t('Account menu for your account')}
                aria-expanded={accountOpen}
                aria-haspopup="dialog"
                onClick={() => setAccountOpen((open) => !open)}
              >
                <Avatar className="nav-avatar" src={session.avatarUrl} name={name || '?'} />
              </button>

              {accountOpen && createPortal(
                <div className="header-account-menu" ref={accountMenuRef} role="dialog" aria-label={t('Account menu')}>
                  <Link to={profilePath} className="header-account-head" aria-label={t('Open your profile')}>
                    <Avatar className="nav-avatar" src={session.avatarUrl} name={name || '?'} />
                    <span className="header-account-identity">
                      <span className="header-account-title">{name}</span>
                      {handle && handle !== name && (
                        <span className="header-account-sub">@{handle}</span>
                      )}
                    </span>
                  </Link>
                  <Link to="/account" className="header-account-item">
                    <span className="material-symbols-rounded" aria-hidden="true">account_circle</span>
                    {t('Account')}
                  </Link>
                  <Link to="/settings" className="header-account-item">
                    <span className="material-symbols-rounded" aria-hidden="true">settings</span>
                    {t('Settings')}
                  </Link>
                  {session.isAdmin && (
                    // Phone users reach the portal from the footer's More
                    // sheet, so the top menu does not repeat that entry.
                    <Link to="/admin" className="header-account-item header-account-admin">
                      <span className="material-symbols-rounded" aria-hidden="true">admin_panel_settings</span>
                      {t('Admin')}
                    </Link>
                  )}
                  <button type="button" className="header-account-item" onClick={signOut}>
                    <span className="material-symbols-rounded" aria-hidden="true">logout</span>
                    {t('Sign out')}
                  </button>
                </div>,
                document.body,
              )}
              </div>
              </>
          ) : (
            <div className="header-guest">
              {/* Guests get the same two shortcuts as signed-in readers:
                  timings and qibla work without an account. */}
              <Link to="/qibla" className="header-action-btn" aria-label={t('Qibla direction')}>
                <span className="material-symbols-rounded" aria-hidden="true">explore</span>
              </Link>
              <Link to="/salah-timings" className="header-action-btn" aria-label={t('Salah timings')}>
                <span className="material-symbols-rounded" aria-hidden="true">schedule</span>
              </Link>
              {/* Guests have no account menu, so Settings needs its own way in. */}
              <Link to="/settings" className="header-action-btn" aria-label={t('Settings')}>
                <span className="material-symbols-rounded" aria-hidden="true">settings</span>
              </Link>
              {/* The way in sits where a signed-in reader's picture would:
                  a round button of the same size, holding the sign-in mark.
                  The words are kept for screen readers and as a tooltip, so
                  the bar has room for the app's name beside it. */}
              <a
                href="/login"
                className="header-guest-btn is-primary is-round"
                aria-label={t('Sign in')}
                title={t('Sign in')}
              >
                <span className="material-symbols-rounded" aria-hidden="true">login</span>
              </a>
            </div>
          )}
        </div>
      </header>

      <nav className="sidebar-nav">
        <div className="nav-section-label">{t('Main')}</div>
        <ul className="nav-list primary-nav">
          {PRIMARY.map(link)}
        </ul>

        <div className="nav-section-label">{t('Account')}</div>
        <ul className="nav-list secondary-nav">
          {(session.isAdmin
            ? [...ACCOUNT, { to: '/admin', path: '/admin', icon: 'admin_panel_settings', label: t('Admin') }]
            : ACCOUNT).map(link)}

          {session.isLoggedIn ? (
            <>
              <li className="nav-item nav-user-chip">
                <Link to={profilePath} className="nav-user" title={handle ? `@${handle}` : t('Open your profile')}>
                  <Avatar className="nav-avatar" src={session.avatarUrl} name={name || '?'} />
                  <span className="nav-label nav-user-name">{name}</span>
                </Link>
                <span className="nav-tooltip">{handle ? `@${handle}` : t('My profile')}</span>
              </li>
              {/* Posts to /api/auth/logout, not /logout. The frontend only
                  forwards /api/* to the backend, so a plain form action would
                  be answered by the SPA catch-all with index.html and Sign out
                  would appear to do nothing. */}
              <li className="nav-item">
                <button type="button" className="nav-link nav-logout" onClick={signOut}>
                  <span className="nav-icon material-symbols-rounded">logout</span>
                  <span className="nav-label">{t('Sign out')}</span>
                </button>
                <span className="nav-tooltip">{t('Sign out')}</span>
              </li>
            </>
          ) : (
            <>
              <li className="nav-item">
                <a href="/login" className="nav-link" data-path="/login">
                  <span className="nav-icon material-symbols-rounded">login</span>
                  <span className="nav-label">{t('Sign in')}</span>
                </a>
                <span className="nav-tooltip">{t('Sign in')}</span>
              </li>
              <li className="nav-item">
                <a href="/register" className="nav-link" data-path="/register">
                  <span className="nav-icon material-symbols-rounded">person_add</span>
                  <span className="nav-label">{t('Create account')}</span>
                </a>
                <span className="nav-tooltip">{t('Create account')}</span>
              </li>
            </>
          )}
        </ul>
      </nav>

      <button
        type="button"
        className="sidebar-toggler"
        aria-label={sidebarCollapsed ? t('Expand sidebar') : t('Collapse sidebar')}
        aria-expanded={!sidebarCollapsed}
        onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
      >
        {/* The arrow points the way the rail will move: right to open it,
            left to close it. */}
        <span className="material-symbols-rounded" aria-hidden="true">
          {dirIcon(sidebarCollapsed ? 'chevron_right' : 'chevron_left')}
        </span>
      </button>
    </aside>
  );
}
