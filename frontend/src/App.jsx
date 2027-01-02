import { useCallback, useEffect, useMemo, useState } from 'react';
import { Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom';
import { usePageMeta } from './hooks/usePageMeta';
import { useSheetSwipe } from './hooks/useSheetSwipe';
import { AudioProvider } from './components/AudioProvider';
import Loader from './components/Loader';
import Navbar from './components/Navbar';
import AnnouncementBanner from './components/AnnouncementBanner';
import Player from './components/Player';
import TabBar from './components/TabBar';
import DownloadTray from './components/DownloadTray';
import { prefetchDuas } from './services/duaData';
import { autoDownloadQuran, importBundledQuran, inAndroidApp } from './services/offline/auto';
import { reportSigningKey } from './services/signingKey';

// The last boot data, for starting the app with no connection.
const META_COPY_KEY = 'hasanath-meta-copy';
import { SessionProvider, THEME_STORAGE_KEY } from './hooks/useSession';
import { NotificationProvider } from './hooks/useNotifications.jsx';
import { ConfirmProvider } from './components/ConfirmProvider';
import { ToastProvider } from './components/ToastProvider';
import useShareHandler from './hooks/useShareHandler';
import { api, banners as bannersApi, flushWaiting } from './services/api';
import * as deviceData from './services/device';
import * as keptAnswers from './services/offline/answers';
import { keepForLater } from './services/offline/ahead';
import * as outbox from './services/offline/outbox';
import OfflineNotice from './components/OfflineNotice';
import StoragePrompt from './components/StoragePrompt';
import PhonePrompts from './components/PhonePrompts';
import GuestDataPrompt from './components/GuestDataPrompt';
import Celebration from './components/Celebration';
import * as phonePrompts from './services/phonePrompts';
import Welcome, { guestWelcomed } from './components/Welcome';
import { retryPendingTranslation } from './services/readingLanguage';
import * as typography from './services/typography';
import { applyAccent, syncThemeColor } from './services/accent';
import { themeChoice, resolveTheme, watchDevice } from './services/theme';
import { applyGlass } from './services/glass';
import QuranPage from './pages/QuranPage';
import HadithPage from './pages/HadithPage';
import HadithBookPage from './pages/HadithBookPage';
import ChallengesPage from './pages/ChallengesPage';
import CharityPage from './pages/CharityPage';
import StatsPage from './pages/StatsPage';
import QazaPage from './pages/QazaPage';
import SalahPage from './pages/SalahPage';
import SettingsPage from './pages/SettingsPage';
import SalahTimingsPage from './pages/SalahTimingsPage';
import QiblaPage from './pages/QiblaPage';
import MasjidsPage from './pages/MasjidsPage';
import { PrivacyPage, TermsPage, CreditsPage } from './pages/LegalPage';
import CalendarPage from './pages/CalendarPage';
import DhikrDuaPage from './pages/DhikrDuaPage';
import { LoginPage, RegisterPage, VerifyPage, ForgotPasswordPage, ResetPasswordPage } from './pages/AuthPage';
import { AppLoginPage, AppLoginDonePage } from './pages/AppLoginPage';
import LandingPage from './pages/LandingPage';
import AccountPage from './pages/AccountPage';
import AdminPage from './pages/AdminPage';
import NotificationsPage from './pages/NotificationsPage';
import { PostsPage, PostPage, ProfilePage } from './pages/PostsPage';
import SurahPage from './pages/SurahPage';
import QuranPageReader from './pages/QuranPageReader';
import NotFound from './pages/NotFound';
import { t } from './i18n';

// AudioProvider sits ABOVE <Routes> deliberately. It owns the single <audio>
// element for the lifetime of the app, so navigating between pages cannot tear
// it down. Moving it inside a route would reintroduce the exact bug this
// rewrite exists to fix.
// A shared ayah link, /surah/64/18: short to read and type. It opens at that
// ayah in the reader's own view (one ayah unless they chose the list), the
// same as every other link to an ayah.
function AyahLink() {
  const { surahNo, ayahNo } = useParams();
  const s = Math.max(1, Number.parseInt(surahNo, 10) || 1);
  const a = Math.max(1, Number.parseInt(ayahNo, 10) || 1);
  return <Navigate to={`/surah/${s}?ayah=${a}`} replace />;
}

export default function App() {
  // Any bottom sheet closes with a swipe down.
  useSheetSwipe();
  return (
    <AudioProvider>
      <Shell />
    </AudioProvider>
  );
}

// Auth routes are standalone cards, not part of the app shell - exactly as the
// EJS pages were. Routing them through <Routes> inside the shell meant the
// sidebar and the .main-content offset rendered around the sign-in card.
const AUTH_PATHS = ['/login', '/register', '/verify-email', '/forgot-password', '/reset-password', '/app-login', '/app-login/done'];

function Shell() {
  const { pathname } = useLocation();

  // Each route gets its own title, description and official address.
  usePageMeta();

  // The app bar is fixed on narrow screens. Without this, navigating from a
  // scrolled page can leave the next page's title underneath it. Reset before
  // the route paints; SurahPage still scrolls to a requested ayah afterwards.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  // EVERY hook runs on every render, including auth routes. The branch below is
  // only a choice of JSX.
  //
  // This used to `return` the auth routes before useShareHandler, useState and
  // useEffect. React compares a component's hook list between renders, so moving
  // between an auth route and any other route changed the hook count and threw
  // "Rendered more hooks than during the previous render" - which unmounts the
  // ENTIRE app and leaves a blank page. AuthPage.done() calls navigate() before
  // its reload, so signing in could trip it.
  //
  // scripts/check-react-imports.js now fails the build on this pattern.

  // Share buttons in post cards and profiles. Mounted once at the shell so it
  // covers every route; without it the buttons render but do nothing.
  useShareHandler();

  // Boot metadata: who is signed in, which theme to paint, and where "/" goes.
  // null means "not known yet" - distinct from a signed-out payload. The shell
  // waits for it rather than painting a guess, because a wrong guess here is
  // visible: the signed-out navbar flashes, then the theme flips.
  const [meta, setMeta] = useState(null);
  const [booted, setBooted] = useState(false);

  // Re-read the same payload in place after something it carries changes, so a
  // settings save does not need a full page reload. Returns the fresh payload so
  // callers can act on it, or null if it could not be read.
  const refresh = useCallback(async () => {
    try {
      const data = await api.get('/app/meta');
      // Before the pages hear about it: they ask for their data as soon as
      // they do, and the phone must already know whether it is the one
      // keeping that data (services/device).
      deviceData.setAccount(data.session);
      // The answers kept for offline belong to one account; a different one
      // (or signing out) throws them away before any page asks for them.
      keptAnswers.setOwner(data.session);
      outbox.load();
      setMeta(data);
      // Kept in step with sign-in and sign-out, so an offline start never
      // shows someone who has signed out.
      try { localStorage.setItem(META_COPY_KEY, JSON.stringify(data)); } catch { /* full or private */ }
      return data;
    } catch (err) {
      return null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    api.get('/app/meta')
      .then((data) => {
        if (cancelled) return;
        deviceData.setAccount(data.session);
        keptAnswers.setOwner(data.session);
        outbox.load();
        setMeta(data);
        setBooted(true);
        try { localStorage.setItem(META_COPY_KEY, JSON.stringify(data)); } catch { /* full or private */ }
      })
      .catch(() => {
        // A failed boot request must still show the app. Offline, the last
        // copy of the boot data keeps the reader's name, theme and menus, so
        // the downloaded Qur'an and hadith open in the app they know; with no
        // copy, the guest defaults are what a signed-out visitor gets anyway.
        if (cancelled) return;
        let session = null;
        try {
          const copy = JSON.parse(localStorage.getItem(META_COPY_KEY) || 'null');
          if (copy && typeof copy === 'object') {
            // Offline, the data kept on this phone still opens.
            deviceData.setAccount(copy.session);
            session = copy.session;
            setMeta({ ...copy, offline: true });
          }
        } catch { /* no usable copy */ }
        // The same account as last time: its kept answers open the screens.
        keptAnswers.setOwner(session);
        outbox.load();
        setBooted(true);
      });
    return () => { cancelled = true; };
  }, []);

  // The duas are kept on the phone automatically: once the app has started,
  // their code is fetched in the background (the service worker keeps it), so
  // Dhikr & Dua opens offline even if it was never opened before.
  useEffect(() => {
    const warm = () => { prefetchDuas().catch(() => {}); };
    const timer = window.setTimeout(() => {
      if ('requestIdleCallback' in window) window.requestIdleCallback(warm, { timeout: 8000 });
      else warm();
    }, 4000);
    return () => window.clearTimeout(timer);
  }, []);

  // In the Android app the Qur'an comes to the phone the same way, unasked:
  // the Arabic text and the reader's translations (services/offline/auto.js).
  // It waits for the first meta answer, which says which translations those
  // are, and for the app to have settled.
  // The Android app carries the Qur'an: copy it into the offline store as
  // soon as the app opens, connection or not, so the reader is ready at once.
  useEffect(() => {
    if (inAndroidApp()) importBundledQuran();
  }, []);

  // In the Android app and the installed web app, once a day and only with a
  // connection: keep what will be wanted later without one, even if those
  // screens are not opened today (services/offline/ahead.js). A browser tab
  // keeps what it shows and asks for nothing extra.
  const online = Boolean(meta) && !meta.offline;
  const who = meta && meta.session && meta.session.isLoggedIn ? String(meta.session.id || meta.session.username || '') : '';
  useEffect(() => {
    if (!booted || !online) return undefined;
    const installed = inAndroidApp()
      || (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches);
    if (!installed) return undefined;
    const timer = window.setTimeout(() => { keepForLater(api.get, who); }, 9000);
    return () => window.clearTimeout(timer);
  }, [booted, online, who]);

  // What was changed without a connection (where the reader stopped, a
  // favourite, a bookmark) is sent as soon as there is one: at the start, and
  // whenever the device says the network is back.
  useEffect(() => {
    if (!booted) return undefined;
    const send = () => {
      outbox.whenLoaded().then(flushWaiting);
      // A language chosen offline still has its Qur'an translation to match.
      retryPendingTranslation();
    };
    if (online) send();
    window.addEventListener('online', send);
    return () => window.removeEventListener('online', send);
  }, [booted, online, who]);

  const quranEditions = meta && !meta.offline ? meta.quranEditions : null;
  const editionsKey = Array.isArray(quranEditions) ? quranEditions.join('|') : '';
  useEffect(() => {
    if (!booted || !inAndroidApp() || !editionsKey) return undefined;
    const timer = window.setTimeout(() => { autoDownloadQuran(editionsKey.split('|')); }, 6000);
    return () => window.clearTimeout(timer);
  }, [booted, editionsKey]);

  // In the Android app, once it has settled and has a connection: say which
  // key this copy is signed with, so the admin page can warn when Google Play
  // signs with one the site does not list and links would stop opening in the
  // app (services/signingKey.js). Nothing about the reader is sent.
  useEffect(() => {
    if (!booted || !online || !inAndroidApp()) return undefined;
    const timer = window.setTimeout(reportSigningKey, 12000);
    return () => window.clearTimeout(timer);
  }, [booted, online]);

  // Acknowledging a one-time banner hides it immediately and records the view
  // on the server. The local removal happens first so the dialog cannot linger
  // behind a slow request; if the write fails, the next boot shows the popup
  // again, which is the safer failure.
  const dismissOtb = useCallback(async (id) => {
    if (!id) return;
    setMeta((current) => {
      if (!current || !current.banners || !current.banners.otb) return current;
      if (current.banners.otb.id !== id) return current;
      return { ...current, banners: { ...current.banners, otb: null } };
    });
    try {
      await bannersApi.seen(id);
    } catch (err) {
      // Nothing to do here: the banner is already out of the current view.
    }
  }, []);

  // Apply a theme and remember it for the next first paint. The inline script in
  // index.html reads the same key before any bundle downloads, so a dark-mode
  // reader does not get a white flash while React boots.
  //
  // `value` is the choice: light, dark or system. What is painted is the
  // choice resolved against the device; what is remembered is the choice.
  const setTheme = useCallback((value) => {
    const next = themeChoice(value);
    document.documentElement.setAttribute('data-theme', resolveTheme(next));
    // The browser chrome is themed from the accent's chrome pair, so a theme
    // switch also moves the address-bar colour.
    syncThemeColor();
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch (err) {
      // Storage disabled or private mode: the theme still applies to this page.
    }
    setMeta((current) => {
      // Same value: keep the object identity, or the effect below would loop.
      if (!current || current.theme === next) return current;
      return { ...current, theme: next };
    });
  }, []);

  const metaTheme = meta ? meta.theme : null;
  useEffect(() => {
    if (metaTheme) setTheme(metaTheme);
  }, [metaTheme, setTheme]);

  // "System": repaint when the device switches between light and dark.
  useEffect(() => {
    if (metaTheme !== 'system') return undefined;
    return watchDevice(() => {
      const painted = document.documentElement.getAttribute('data-theme');
      const wanted = resolveTheme('system');
      if (painted !== wanted) {
        document.documentElement.setAttribute('data-theme', wanted);
        syncThemeColor();
      }
    });
  }, [metaTheme]);

  // Apply an accent and remember it for the next first paint, the same
  // contract setTheme has. The palette lives in CSS; only the id is written.
  const setAccent = useCallback((value) => {
    const next = applyAccent(value);
    setMeta((current) => {
      if (!current || current.accent === next) return current;
      return { ...current, accent: next };
    });
    return next;
  }, []);

  const metaAccent = meta ? meta.accent : null;
  useEffect(() => {
    if (metaAccent) applyAccent(metaAccent);
  }, [metaAccent]);

  // The glass look: switch it and remember it for the next first paint, the
  // same contract setAccent has.
  const setGlass = useCallback((on) => {
    const next = applyGlass(on === true);
    setMeta((current) => {
      if (!current || current.glass === next) return current;
      return { ...current, glass: next };
    });
    return next;
  }, []);

  // The phone footer's order, changed from Settings: the footer follows at
  // once, before the save comes back.
  const setFooterOrder = useCallback((order) => {
    setMeta((current) => (current ? { ...current, footerOrder: Array.isArray(order) ? order : [] } : current));
  }, []);

  // Brother or sister, said in the setup or in Settings > Salah: the tracker
  // follows at once (it offers "Excused" to the sisters).
  const setGender = useCallback((gender) => {
    const next = gender === 'male' || gender === 'female' ? gender : '';
    setMeta((current) => (current ? { ...current, gender: next } : current));
  }, []);

  const metaGlass = meta ? meta.glass === true : null;
  useEffect(() => {
    if (metaGlass !== null) applyGlass(metaGlass);
  }, [metaGlass]);

  // Apply the three reader-typography settings and mirror them into storage
  // for the pre-paint script, the same contract setTheme has. The applier
  // lives in services/typography.js so the Settings page can reuse it for
  // drag previews without persisting.
  const applyTypography = useCallback((t) => {
    typography.applyTypography(t, { persist: true });
  }, []);

  // Keyed on the three values rather than the meta object, so an unrelated
  // meta refresh does not re-write storage for nothing.
  const metaFont = meta ? meta.appFont : null;
  const metaAppSize = meta ? meta.appFontSize : null;
  const metaQuranSize = meta ? meta.quranFontSize : null;
  const metaTranslationSize = meta ? meta.translationFontSize : null;
  useEffect(() => {
    if (metaFont === null) return;
    applyTypography({
      appFont: metaFont,
      appFontSize: metaAppSize,
      quranFontSize: metaQuranSize,
      translationFontSize: metaTranslationSize,
    });
  }, [metaFont, metaAppSize, metaQuranSize, metaTranslationSize, applyTypography]);

  // The first-time welcome (components/Welcome.jsx): due until the account has
  // been through it, closed here the moment it ends so it does not flash back
  // while the session is being read again. The tour alone can be reopened
  // from Settings, which asks for it with this event.
  const [welcomeClosed, setWelcomeClosed] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  useEffect(() => {
    const open = () => setTourOpen(true);
    window.addEventListener('hasanath:tour', open);
    return () => window.removeEventListener('hasanath:tour', open);
  }, []);
  // In the Android app, whether the backup question is waiting to be answered
  // (components/StoragePrompt.jsx). The announcement popup waits for it.
  const [backupAsked, setBackupAsked] = useState(() => deviceData.status().ask);
  useEffect(() => deviceData.subscribe(() => setBackupAsked(deviceData.status().ask)), []);
  // And whether the app has a question about the phone waiting
  // (components/PhonePrompts.jsx), which the announcement popup waits for too.
  const [phoneAsked, setPhoneAsked] = useState(() => phonePrompts.pending().length > 0);
  useEffect(() => phonePrompts.subscribe(() => setPhoneAsked(phonePrompts.pending().length > 0)), []);
  // What a guest kept on this device is being added to the account just
  // signed in to (components/GuestDataPrompt.jsx): the other questions wait,
  // and once it is added the pages are drawn afresh, since what they show
  // has changed under them.
  const [carrying, setCarrying] = useState(() => Boolean(deviceData.status().carry));
  useEffect(() => deviceData.subscribe(() => setCarrying(Boolean(deviceData.status().carry))), []);
  const [dataEpoch, setDataEpoch] = useState(0);

  const session = meta && meta.session ? meta.session : null;
  const welcomeDue = Boolean(session && session.isLoggedIn && session.welcome && !meta.offline && !welcomeClosed);
  // A guest: once on this device, in a browser and in the Android app, where
  // most people start without an account (not on the landing page, which is
  // outside the shell).
  const guestWelcomeDue = Boolean(session && session.isLoggedIn === false && meta && !meta.offline
    && !welcomeClosed && !guestWelcomed());

  const resolved = useMemo(() => ({
    isLoggedIn: meta && meta.session ? meta.session.isLoggedIn : null,
    username: meta && meta.session ? meta.session.username : null,
    // The name shown in the account menu and greetings. The unique username
    // stays alongside it wherever identity matters.
    displayName: meta && meta.session ? meta.session.displayName : null,
    // The navbar renders this straight away; every other avatar comes from the
    // payload that already owns it (posts, profile, friends).
    avatarUrl: meta && meta.session ? meta.session.avatarUrl : null,
    isAdmin: Boolean(meta && meta.session && meta.session.isAdmin),
    // Where a signed-in reader lands from "/", and where the landing page's
    // guest CTA enters the app. Null only if the boot request failed.
    homePath: meta ? meta.homePath : null,
    theme: meta ? meta.theme : null,
    setTheme,
    accent: meta ? meta.accent : null,
    setAccent,
    setGlass,
    footerOrder: meta && Array.isArray(meta.footerOrder) ? meta.footerOrder : [],
    setFooterOrder,
    // 'male', 'female', or '' when the person has not said.
    gender: meta && (meta.gender === 'male' || meta.gender === 'female') ? meta.gender : '',
    setGender,
    // Sticky bars and the next unacknowledged one-time popup, delivered with
    // the boot payload. The banner component owns their presentation.
    banners: meta && meta.banners ? meta.banners : { sticky: [], otb: null },
    dismissOtb,
    refresh,
  }), [meta, setTheme, setAccent, setGlass, setFooterOrder, setGender, dismissOtb, refresh]);

  // Auth routes render their own standalone cards and do not need the shell's
  // metadata (or its navbar). They do still get the theme, because setTheme
  // above writes straight to <html>.
  if (AUTH_PATHS.includes(pathname)) {
    return (
      // The popups work here too: a sign-in that failed is said in one.
      <ToastProvider>
      <Routes>
        <Route path="/login" element={<div className="auth-body"><LoginPage /></div>} />
        <Route path="/register" element={<div className="auth-body"><RegisterPage /></div>} />
        <Route path="/verify-email" element={<div className="auth-body"><VerifyPage /></div>} />
        <Route path="/forgot-password" element={<div className="auth-body"><ForgotPasswordPage /></div>} />
        <Route path="/reset-password" element={<div className="auth-body"><ResetPasswordPage /></div>} />
        <Route path="/app-login" element={<div className="auth-body"><AppLoginPage /></div>} />
        <Route path="/app-login/done" element={<div className="auth-body"><AppLoginDonePage /></div>} />
      </Routes>
      </ToastProvider>
    );
  }

  // Hold the shell back until the first meta response (or its failure) so the
  // navbar never paints a signed-out flash and the page never paints the wrong
  // theme. The boot loader was removed after the first React paint, so this is
  // the same branded loader continuing, not a second one appearing.
  if (!booted) return <Loader variant="fullPage" label={t('Loading')} />;

  // "/" is the public landing page. Signed-in readers have already chosen this
  // app, so they skip the marketing and continue to their configured home; a
  // first-time visitor gets the story and the two ways in (account or guest).
  // This is deliberately before the shell: the sidebar has nothing to do on a
  // marketing page.
  if (pathname === '/') {
    // Inside the Android app there is nothing to market, and the page's
    // "download the app" offer makes no sense: guests go straight to the app.
    if (resolved.isLoggedIn || inAndroidApp()) {
      const target = resolved.homePath && resolved.homePath !== '/' ? resolved.homePath : '/quran';
      return <Navigate to={target} replace />;
    }
    return (
      <SessionProvider value={resolved}>
        <LandingPage />
      </SessionProvider>
    );
  }

  return (
    <SessionProvider value={resolved}>
      <NotificationProvider>
      <ToastProvider>
      <ConfirmProvider>
        <Navbar session={resolved} />
        <AnnouncementBanner holdPopup={welcomeDue || guestWelcomeDue || tourOpen || backupAsked || phoneAsked || carrying} />
        <div className="main-content" key={dataEpoch}>
        <OfflineNotice />
        <Routes>
          <Route path="/quran" element={<QuranPage />} />
          <Route path="/hadith" element={<HadithPage />} />
          <Route path="/hadith/:collection" element={<HadithBookPage />} />
          <Route path="/surah/:surahNo" element={<SurahPage />} />
          {/* The short form shared links use: /surah/64/18 opens that ayah on its own. */}
          <Route path="/surah/:surahNo/:ayahNo" element={<AyahLink />} />
          <Route path="/quran/page/:pageNo" element={<QuranPageReader />} />
          <Route path="/challenges" element={<ChallengesPage />} />
          <Route path="/charity" element={<CharityPage />} />
          <Route path="/stats" element={<StatsPage />} />
          <Route path="/stats/:module" element={<StatsPage />} />
          <Route path="/salah" element={<SalahPage />} />
          <Route path="/salah/qaza" element={<QazaPage />} />
          <Route path="/posts" element={<PostsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/:section" element={<SettingsPage />} />
          <Route path="/account" element={<AccountPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/salah-timings" element={<SalahTimingsPage />} />
          <Route path="/qibla" element={<QiblaPage />} />
          <Route path="/masjids" element={<MasjidsPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/credits" element={<CreditsPage />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/dhikr" element={<DhikrDuaPage />} />
          <Route path="/post/:id" element={<PostPage />} />
          <Route path="/u/:username" element={<ProfilePage />} />
          {/* Every page is ported, so the fallback is now a genuine 404 rather
              than a "not migrated yet" notice. */}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </div>
      <Player />
      <DownloadTray />
      {/* The phone footer: fixed five-slot navigation. Lives beside the player
          so the dock can stack on top of it, exactly like a native app. */}
      <TabBar />
      {/* Once per account on a phone: whether to keep Cloud sync on. It waits
          for the welcome, so a new reader is asked one thing at a time. */}
      <StoragePrompt hold={welcomeDue || guestWelcomeDue || tourOpen} />
      {/* What the Android app asks about the phone (notifications, exact
          timing, links), in the app's own dialog. One question at a time:
          after the welcome, and after the backup question. */}
      <PhonePrompts hold={welcomeDue || guestWelcomeDue || tourOpen || backupAsked || carrying} />
      {/* A guest's Salah log, challenges and charity, kept on this device:
          told where they are the first time, and added to the account when
          their owner signs in. */}
      <GuestDataPrompt hold={welcomeDue || guestWelcomeDue || tourOpen || backupAsked}
                       onAdded={() => setDataEpoch((n) => n + 1)} />
      {(welcomeDue || guestWelcomeDue || tourOpen) && (
        <Welcome
          session={session || {}}
          tourOnly={!welcomeDue && !guestWelcomeDue}
          theme={meta ? meta.theme : 'system'}
          setTheme={setTheme}
          gender={meta && meta.gender ? meta.gender : ''}
          setGender={setGender}
          onDone={() => {
            setWelcomeClosed(true);
            setTourOpen(false);
            // The name, the text size and the rest of what the setup asked
            // may have changed, and an account is now marked as welcomed:
            // read the session again.
            if (welcomeDue || guestWelcomeDue) refresh();
          }}
        />
      )}
      <Celebration />
      </ConfirmProvider>
      </ToastProvider>
      </NotificationProvider>
    </SessionProvider>
  );
}
