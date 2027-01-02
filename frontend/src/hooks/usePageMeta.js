import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { SETTINGS_SECTIONS } from '../services/settingsSections';
import { statsModuleAt } from '../services/statsModules';
import { t } from '../i18n';

// A title, description and official address for each page.
//
// Every route used to share the one title in index.html, so a search engine
// saw the Quran page, a surah and the Dhikr page as copies of the same page,
// and a browser tab or history entry never said where you were. This sets them
// from the route. A page that knows more than its route does (a surah's name)
// overrides the title itself once its data has loaded; see setPageTitle.

export const SITE_URL = 'https://hasanath.app';
const SITE_NAME = 'Hasanath';
const HOME = {
  title: 'Hasanath — Qur\'an, Salah & Good Deeds Tracker',
  description: 'Hasanath helps you track salah, read Qur\'an, and build daily good deeds.',
};

// First match wins, so longer paths come before the paths they start with.
const PAGES = [
  ['/surah/', { title: t('Surah'), description: 'Read and listen to the Qur\'an, surah by surah, with translations in many languages.' }],
  ['/quran', { title: t('Qur\'an'), description: 'Read, listen to and reflect on the Holy Qur\'an: 114 surahs, translations in many languages, bookmarks and recitation.' }],
  ['/hadith', { title: t('Hadith'), description: 'Browse ten collections of hadith, including Sahih al-Bukhari and Sahih Muslim, and bookmark the ones that stay with you.' }],
  ['/salah-timings', { title: t('Salah Timings'), description: 'Accurate prayer times for your city, with the Hijri date.' }],
  ['/salah/qaza', { title: t('Qaza'), description: 'The prayers still to be made up.' }],
  ['/salah', { title: t('Salah Tracker'), description: 'Log your five daily prayers and see your day at a glance.' }],
  ['/privacy', { title: t('Privacy Policy'), description: 'What information Hasanath holds about you, why, who else is involved, and how to delete it.' }],
  ['/terms', { title: t('Terms of Use'), description: 'The rules for using Hasanath.' }],
  ['/credits', { title: t('Sources and credits'), description: 'Where Hasanath’s Qur’an text, translations, hadith, prayer times and maps come from.' }],
  ['/masjids', { title: t('Masjids Nearby'), description: 'Find the masjids closest to you, with the distance to each and directions in Google Maps.' }],
  ['/qibla', { title: t('Qibla'), description: 'Find the qibla direction from wherever you are.' }],
  ['/calendar', { title: t('Islamic Calendar'), description: 'The Hijri calendar, month by month, with today marked.' }],
  ['/dhikr', { title: t('Dhikr & Dua'), description: 'A dhikr counter you can use with your eyes closed, and a collection of duas.' }],
  ['/challenges', { title: t('Challenges'), description: 'Build small daily habits, keep a streak, and take on challenges with friends.' }],
  ['/charity', { title: t('Charity'), description: 'Set charity goals and keep track of your giving.' }],
  ['/stats', { title: t('Stats'), description: 'See your salah and good deeds over time.' }],
  ['/posts', { title: t('Posts'), description: 'Reflections, reminders and videos shared by the community.' }],
  ['/post/', { title: t('Post'), description: 'A reflection shared on Hasanath.' }],
  ['/u/', { title: t('Profile'), description: 'A profile on Hasanath.' }],
  ['/notifications', { title: t('Notifications') }],
  ['/settings', { title: t('Settings') }],
  ['/account', { title: t('Account') }],
  ['/admin', { title: t('Admin') }],
  ['/login', { title: t('Sign in') }],
  ['/register', { title: t('Create account') }],
  ['/forgot-password', { title: t('Reset password') }],
  ['/reset-password', { title: t('Reset password') }],
  ['/app-login', { title: t('Sign in with Google') }],
  ['/app-login/done', { title: t('Signing in') }],
  ['/verify-email', { title: t('Verify email') }],
];

function setMeta(selector, attribute, value) {
  const node = document.head.querySelector(selector);
  if (node && value) node.setAttribute(attribute, value);
}

// For a page that learns its real name after loading, e.g. "Surah Al-Fatiha".
export function setPageTitle(title) {
  if (title) document.title = `${title} · ${SITE_NAME}`;
}

// Mounted once inside the router.
export function usePageMeta() {
  const { pathname } = useLocation();

  useEffect(() => {
    // A settings section names itself in the title too: /settings/notifications
    // must read "Notifications", not the plain "Settings" of the index.
    const sectionId = pathname.startsWith('/settings/')
      ? pathname.split('/')[2]
      : '';
    const section = SETTINGS_SECTIONS.find((entry) => entry.id === sectionId);
    // And so does a stats report: /stats/salah reads "Salah stats".
    const report = statsModuleAt(pathname);
    const match = pathname === '/' ? null : PAGES.find(([prefix]) => pathname.startsWith(prefix));
    const page = section
      ? { title: section.label, description: section.hint }
      : report ? { title: report.title, description: report.hint }
      : match ? match[1] : HOME;
    // The home page already carries the site name inside its title.
    document.title = section || match ? `${page.title} · ${SITE_NAME}` : HOME.title;
    setMeta('meta[name="description"]', 'content', page.description || HOME.description);
    // The official address of this page: always the main domain, without any
    // query string, so shared and tracked variants count as one page.
    setMeta('link[rel="canonical"]', 'href', `${SITE_URL}${pathname === '/' ? '/' : pathname.replace(/\/+$/, '')}`);
  }, [pathname]);
}
