import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../services/api';
import { matchTranslation, forgetTranslations, LANGUAGE_EDITIONS } from '../services/readingLanguage';
import { LANGUAGE_PREVIEW } from '../services/editionLanguages';
import { inAndroidApp } from '../services/offline/auto';
import { displayAuthor } from '../services/offline/downloads';
import {
  applyTypography,
  APP_FONT_STORAGE_KEY,
  APP_SCALE_STORAGE_KEY,
  QURAN_SCALE_STORAGE_KEY,
  TRANSLATION_SCALE_STORAGE_KEY,
} from '../services/typography';
import LocationPicker from './LocationPicker';
import LogoMark from './LogoMark';
import PickerSheet from './PickerSheet';
import TranslationSheet from './TranslationSheet';
import { useErrorToast } from './ToastProvider';
import * as phonePrompts from '../services/phonePrompts';
import { LANGUAGES, chosenLanguage, setLanguage, dirIcon, t, tx } from '../i18n';

// The first time someone opens the app: a short setup that makes it theirs.
//
// Most readers never open Settings, so they never learn that the app has a
// translation in their language, prayer times for their town, the Arabic
// script they grew up reading, or a larger text size. A list of what the app
// can do does not change that; asking does. So each page asks one thing, in
// plain words, shows the answer taking effect, and saves it there and then:
//
//   language   the app and the Qur'an translation
//   name       what to call the reader (accounts only)
//   place      where they pray, for prayer times and reminders
//   prayer     how the Asr time is worked out, and the calculation method
//              (the one usual for the place is chosen with it; see savePlace)
//   quran      the Arabic script the Qur'an is shown in
//   translation  the translations shown under each ayah: the reader's own,
//              the other app languages', and every other language in a list
//   look       the text size, and light or dark
//   reminders  what the phone may remind them about (Android app only)
//   begin      what the app has, as buttons that open it
//
// Nothing here is required. Every page has Continue, the arrow at the top
// goes back a page, and Skip ends the setup for good; a choice that cannot be
// saved says so and does not hold the reader on the page. Everything asked
// here can be changed later in Settings.
//
// The language comes first because everything after it should be in a
// language the reader can read. Each language is listed in its own words;
// tapping one switches the app there and then (which reloads it), and the
// setup comes back on the same page in that language.
//
// Shown once per account (the server keeps `welcomedAt`), whichever device it
// is on. A guest gets it once on that device too, in a browser and in the
// Android app, without the name (there is no account to name). If that guest
// later signs up on the same device, what they chose comes with them, so the
// account's setup only asks for the name. The page reached is kept on the
// device so a reload carries on from it. Settings can show the short tour of
// the app again (`tourOnly`); that is the six cards the setup used to end
// with.

const KEPT = 'hasanath-welcome';
const GUEST_DONE = 'hasanath-guest-welcomed';
// Set once the reader has chosen translations here, so going back to the
// language page does not put that language's default over their choice.
const CHOSE_TRANSLATIONS = 'hasanath-welcome-translations';

function choseTranslations(accountId) {
  try { return localStorage.getItem(CHOSE_TRANSLATIONS) === accountId; } catch { return false; }
}

function keepChoseTranslations(accountId) {
  try {
    if (accountId === null) localStorage.removeItem(CHOSE_TRANSLATIONS);
    else localStorage.setItem(CHOSE_TRANSLATIONS, accountId);
  } catch { /* no storage: the language page keeps its usual behaviour */ }
}

// A translation is kept as "id:language:author".
const editionId = (value) => String(value || '').split(':')[0];

// The Arabic scripts the Qur'an can be shown in (TARTEEL_FONTS in
// api/app.js), named as Settings > Quran names them, and the line each is
// shown with.
const SCRIPTS = [
  { id: 'QPC-Hafs', name: 'QPC Hafs (Standard)' },
  { id: 'QPC-Nastaleeq', name: 'QPC Hafs Nastaleeq' },
  { id: 'Indopak-Nastaleeq', name: 'Indopak Nastaleeq' },
];
const SCRIPT_SAMPLE = 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ';

// Percent of the app's own text size (Settings > Appearance takes 80 to 150).
const TEXT_SIZES = [
  { value: 100, label: () => t('Normal') },
  { value: 115, label: () => t('Large') },
  { value: 130, label: () => t('Extra large') },
];

// The two ways the Asr time is worked out (ASR_SCHOOLS in
// api/services/prayerTimes.js), for when the server cannot be asked.
const ASR_SCHOOLS = [
  { value: 0, label: 'Standard (Shafi, Maliki, Hanbali)' },
  { value: 1, label: 'Hanafi' },
];

// In the order Settings > Appearance lists them. "System" (follow the phone)
// comes first and is what a new reader starts on. It has no icon in the
// app's icon font, so its half-light, half-dark mark is drawn, as it is in
// Settings.
const THEMES = [
  { value: 'system', label: () => t('System') },
  { value: 'light', icon: 'light_mode', label: () => t('Light') },
  { value: 'dark', icon: 'dark_mode', label: () => t('Dark') },
];

// Whether this device's guest has been through the setup.
export function guestWelcomed() {
  try { return Boolean(localStorage.getItem(GUEST_DONE)); } catch { return true; }
}

// The Android app's own notification settings (see PhoneNotifications.jsx);
// null in a browser, where there is nothing to switch on.
function phoneBridge() {
  const b = typeof window !== 'undefined' ? window.HasanathAndroid : null;
  return b && typeof b.getNotificationSettings === 'function'
    && typeof b.setNotificationSettings === 'function' ? b : null;
}

function readPhone(b) {
  try {
    const state = JSON.parse(b.getNotificationSettings());
    return state && state.settings ? state : null;
  } catch {
    return null;
  }
}

function stepsFor(guest) {
  // Set up as a guest on this device, then signed up: only the name is new.
  if (!guest && guestWelcomed()) return ['name'];
  const steps = ['language'];
  if (!guest) steps.push('name');
  // 'you' is brother or sister, which the Salah tracker asks for one reason:
  // the sisters are offered "Excused".
  steps.push('place', 'prayer', 'you', 'quran', 'translation', 'look');
  if (phoneBridge()) steps.push('reminders');
  steps.push('begin');
  return steps;
}

function keptStep(accountId, steps) {
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT) || 'null');
    return kept && kept.id === accountId && steps.includes(kept.step) ? kept.step : null;
  } catch {
    return null;
  }
}

function keepStep(accountId, step) {
  try {
    if (step) localStorage.setItem(KEPT, JSON.stringify({ id: accountId, step }));
    else localStorage.removeItem(KEPT);
  } catch { /* no storage: the setup simply starts again after a reload */ }
}

// The text settings in force, read from where the shell keeps them, so
// changing the size here leaves the font and the Qur'an sizes as they are.
function typographyNow() {
  const read = (key, fallback) => {
    try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
  };
  return {
    appFont: read(APP_FONT_STORAGE_KEY, 'default'),
    appFontSize: Number(read(APP_SCALE_STORAGE_KEY, 100)) || 100,
    quranFontSize: Number(read(QURAN_SCALE_STORAGE_KEY, 100)) || 100,
    translationFontSize: Number(read(TRANSLATION_SCALE_STORAGE_KEY, 100)) || 100,
  };
}

// The nearest of the three sizes offered to the one in force.
function nearestSize(percent) {
  return TEXT_SIZES.reduce((best, size) => (
    Math.abs(size.value - percent) < Math.abs(best - percent) ? size.value : best
  ), TEXT_SIZES[0].value);
}

// What the app has, as the last page of the setup: each one opens it.
function beginTiles() {
  return [
    { to: '/quran', icon: 'auto_stories', label: t('Quran'), hint: t('Read and listen') },
    { to: '/salah-timings', icon: 'schedule', label: t('Salah Timings'), hint: t('Today’s prayer times') },
    { to: '/salah', icon: 'checklist_rtl', label: t('Salah Tracker'), hint: t('Mark your prayers') },
    { to: '/challenges', icon: 'emoji_events', label: t('Challenges'), hint: t('Habits and streaks') },
    { to: '/dhikr', icon: 'menu_book', label: t('Dhikr & Dua'), hint: t('Counter and duas') },
    { to: '/hadith', icon: 'library_books', label: t('Hadith'), hint: t('The major collections') },
    { to: '/qibla', icon: 'explore', label: t('Qibla'), hint: t('Find the direction') },
    { to: '/masjids', icon: 'mosque', label: t('Masjids Nearby'), hint: t('Near you, on a map') },
  ];
}

// What the app has, said once (the tour Settings can show again). Each card
// names where the thing is.
function tourCards(guest) {
  const cards = [
    {
      icon: 'auto_stories',
      title: t('Read and listen to the Qur’an'),
      text: t('Read with a translation in your language, listen to a reciter you like, and mark your favourite ayahs. Continue Reading takes you back to where you stopped.'),
    },
    {
      icon: 'checklist_rtl',
      title: t('Keep track of your Salah'),
      text: t('Mark your five daily prayers on the Salah tab. The clock at the top shows today’s prayer times and the compass shows the Qibla.'),
    },
    {
      icon: 'emoji_events',
      title: t('Build good habits'),
      text: t('Set daily challenges and keep your streak, on your own or with friends. Charity keeps count of what you give, with a Zakat calculator, and Stats shows how you are doing.'),
    },
    {
      icon: 'library_books',
      title: t('More to read and remember'),
      text: t('Hadith collections, a dhikr counter, duas, masjids near you and the Islamic calendar are under More.'),
    },
    {
      icon: 'download',
      title: t('Use it without internet'),
      text: inAndroidApp()
        ? t('Your Salah log, challenges and charity are saved on this phone, so they work without internet. To read and listen offline too, get translations and recitations in Settings > Downloads.')
        : t('To read and listen without internet, get translations and recitations in Settings > Downloads.'),
    },
    {
      icon: 'settings',
      title: t('Make it yours'),
      text: t('Tap your picture at the top, then Settings, to change the language, the look, your Qur’an translations, how prayer times are worked out, and your reminders. You can see this tour again there.'),
    },
  ];
  if (guest) {
    cards.push({
      icon: 'account_circle',
      title: t('Sign in to back up your progress'),
      text: t('You can use Hasanath without an account. Your Salah log, challenges and charity are then saved on this device only. Sign in or create an account to back them up and to have them on every device. What you have saved comes with you.'),
    });
  }
  return cards;
}

// Brother or sister, in the order they are offered.
const GENDERS = [
  { value: 'male', label: () => t('Brother') },
  { value: 'female', label: () => t('Sister') },
];

export default function Welcome({ session, tourOnly = false, theme = 'system', setTheme, gender = '', setGender, onDone }) {
  const navigate = useNavigate();
  const guest = !session.isLoggedIn;
  const accountId = guest ? 'guest' : session.id || '';
  const [steps] = useState(() => stepsFor(guest));
  const [step, setStep] = useState(() => (tourOnly ? 'tour' : keptStep(accountId, steps) || steps[0]));
  const [card, setCard] = useState(0);
  const [name, setName] = useState(session.displayName || '');
  const code = chosenLanguage();
  // The language being switched to, until the reload.
  const [switching, setSwitching] = useState('');
  const [place, setPlace] = useState({ loading: true, label: '' });
  // How Asr is worked out, and (once a place is known) when it is today.
  // The calculation method comes with it: the one in force, the list, and
  // the one usually followed at the place (null when there is none).
  const [prayer, setPrayer] = useState({
    loading: true, schools: ASR_SCHOOLS, school: 0, asr: '', method: null, methods: [], suggested: null,
  });
  const [methodOpen, setMethodOpen] = useState(false);
  // Brother or sister: what is already saved, if anything ('' is "not said").
  const [who, setWho] = useState(gender === 'male' || gender === 'female' ? gender : '');
  const [script, setScript] = useState('');
  // The reader's translations, null until they are read; the one shown
  // first; and the cards on the page, which keep their places while they are
  // ticked and unticked.
  const [editions, setEditions] = useState(null);
  const [editionsFailed, setEditionsFailed] = useState(false);
  const [primary, setPrimary] = useState('');
  const [offered, setOffered] = useState([]);
  // Every language's translations: null while loading, false if it failed.
  const [catalogue, setCatalogue] = useState(null);
  // The first ayah in each translation that has been shown.
  const [samples, setSamples] = useState({});
  const [moreOpen, setMoreOpen] = useState(false);
  const askedSamples = useRef(new Set());
  const fail = useErrorToast();
  const [size, setSize] = useState(() => nearestSize(typographyNow().appFontSize));
  const [look, setLook] = useState(theme);
  const [phone, setPhone] = useState(() => { const b = phoneBridge(); return b ? readPhone(b) : null; });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cards = useMemo(() => tourCards(guest), [guest]);
  const tiles = useMemo(() => beginTiles(), []);

  // The place and the Asr choice already saved, if any: an account that set
  // them before the setup existed should see them, not an empty page. One
  // request answers both pages.
  const readTimes = useCallback(() => api.get('/salah-timings').then((data) => {
    const times = data && data.details && Array.isArray(data.details.prayerTimes) ? data.details.prayerTimes : [];
    const asr = times.find((entry) => entry.timeType === 'Asr');
    return {
      label: data && !data.needsLocation ? data.location || '' : '',
      schools: data && Array.isArray(data.asrSchools) && data.asrSchools.length ? data.asrSchools : ASR_SCHOOLS,
      school: data ? Number(data.school) || 0 : 0,
      asr: asr ? asr.time : '',
      method: data && Number.isFinite(Number(data.method)) ? Number(data.method) : null,
      methods: data && Array.isArray(data.methods) ? data.methods : [],
      suggested: data && data.suggestedMethod !== null && data.suggestedMethod !== undefined
        ? Number(data.suggestedMethod) : null,
    };
  }), []);

  useEffect(() => {
    if (step !== 'place' && step !== 'prayer' && step !== 'reminders') return undefined;
    let cancelled = false;
    readTimes()
      .then((now) => {
        if (cancelled) return;
        setPlace({ loading: false, label: now.label });
        setPrayer({
          loading: false, schools: now.schools, school: now.school, asr: now.asr,
          method: now.method, methods: now.methods, suggested: now.suggested,
        });
      })
      .catch(() => {
        if (cancelled) return;
        setPlace({ loading: false, label: '' });
        setPrayer((current) => ({ ...current, loading: false }));
      });
    return () => { cancelled = true; };
  }, [step, readTimes]);

  // The script already chosen, if any.
  useEffect(() => {
    if (step !== 'quran' || script) return undefined;
    let cancelled = false;
    api.get('/settings')
      .then((data) => {
        const saved = data && data.settings ? data.settings.favoriteFont : '';
        if (!cancelled) setScript((current) => current || (SCRIPTS.some((entry) => entry.id === saved) ? saved : SCRIPTS[0].id));
      })
      .catch(() => { if (!cancelled) setScript((current) => current || SCRIPTS[0].id); });
    return () => { cancelled = true; };
  }, [step, script]);

  // The first ayah in each of these translations, asked for once each. One
  // that cannot be read is answered with nothing, so it is not asked again.
  const needSamples = useCallback((ids) => {
    const fresh = ids.filter((id) => id && !askedSamples.current.has(id));
    if (!fresh.length) return;
    fresh.forEach((id) => askedSamples.current.add(id));
    for (let i = 0; i < fresh.length; i += 25) {
      const chunk = fresh.slice(i, i + 25);
      api.get(`/editions/previews?names=${chunk.map((id) => encodeURIComponent(id)).join(',')}`)
        .then((result) => (result && result.previews) || {}, () => ({}))
        .then((previews) => {
          setSamples((current) => ({
            ...current,
            ...Object.fromEntries(chunk.map((id) => [id, previews[id] || ''])),
          }));
        });
    }
  }, []);

  // The translations the reader has, and the list of every language's.
  useEffect(() => {
    if (step !== 'translation' || editions) return undefined;
    let cancelled = false;
    const show = (list, first) => {
      if (cancelled) return;
      const mine = [...list].sort((a, b) => (editionId(b) === editionId(first)) - (editionId(a) === editionId(first)));
      const have = new Set(mine.map(editionId));
      // The app's own language first, then the other two.
      const others = [code, 'en', 'ta', 'ur']
        .map((language) => LANGUAGE_EDITIONS[language])
        .filter((value, index, all) => value && all.indexOf(value) === index && !have.has(editionId(value)));
      setEditions(mine);
      setPrimary(first || mine[0] || '');
      setOffered([...mine, ...others]);
    };
    setEditionsFailed(false);
    api.get('/settings')
      .then((data) => {
        const saved = data && data.settings ? data.settings : {};
        const list = Array.isArray(saved.favoriteEdition) ? saved.favoriteEdition.filter(Boolean) : [];
        show(list.length ? list : [LANGUAGE_EDITIONS.en], saved.primaryTranslation || '');
      })
      // Not knowing what the reader has, nothing is offered: a tick here
      // would be saved as the whole list, over translations never shown.
      .catch(() => { if (!cancelled) setEditionsFailed(true); });
    return () => { cancelled = true; };
  }, [step, editions, code]);

  useEffect(() => {
    if (step !== 'translation' || catalogue !== null) return undefined;
    let cancelled = false;
    api.get('/editions')
      .then((result) => {
        if (cancelled) return;
        const groups = result && result.groups && Object.keys(result.groups).length ? result.groups : false;
        if (result && result.previews) {
          Object.keys(result.previews).forEach((id) => askedSamples.current.add(id));
          setSamples((current) => ({ ...result.previews, ...current }));
        }
        setCatalogue(groups);
      })
      .catch(() => { if (!cancelled) setCatalogue(false); });
    return () => { cancelled = true; };
  }, [step, catalogue]);

  // A sample line for each card on the page.
  const offeredIds = offered.map(editionId).join(',');
  useEffect(() => {
    if (step === 'translation' && offeredIds) needSamples(offeredIds.split(','));
  }, [step, offeredIds, needSamples]);

  // Notifications can be allowed in Android's own dialog or settings while
  // this page waits, so the phone is asked again whenever the app comes back.
  const rereadPhone = useCallback(() => {
    const b = phoneBridge();
    if (b) setPhone(readPhone(b));
  }, []);
  useEffect(() => {
    if (step !== 'reminders') return undefined;
    // This page is where notifications are asked about, so the app's own
    // question about them is not put again once the setup ends.
    phonePrompts.askedInSetup('notifications');
    rereadPhone();
    const onVisible = () => { if (document.visibilityState === 'visible') rereadPhone(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', rereadPhone);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', rereadPhone);
    };
  }, [step, rereadPhone]);

  const at = tourOnly ? 0 : steps.indexOf(step);

  // The step after this one, or the end.
  function after(current) {
    const next = steps[steps.indexOf(current) + 1];
    if (next) go(next); else finish();
  }

  function go(next) {
    setError('');
    setStep(next);
    if (!tourOnly) keepStep(accountId, next);
  }

  // Over, finished or skipped. The server is told so it is not offered again;
  // if it cannot be reached the setup still closes, and is offered once more
  // at the next start rather than holding the reader here.
  async function finish(to) {
    setBusy(true);
    keepStep(accountId, null);
    if (!tourOnly) keepChoseTranslations(null);
    if (!tourOnly && guest) {
      try { localStorage.setItem(GUEST_DONE, String(Date.now())); } catch { /* shown again next time */ }
    } else if (!tourOnly) {
      try { await api.post('/account/welcomed'); } catch { /* offered again next time */ }
    }
    setBusy(false);
    // Where the reader asked to begin, then out of the way.
    if (typeof to === 'string') navigate(to);
    onDone();
  }

  async function saveName() {
    const wanted = name.trim();
    if (!wanted || wanted === (session.displayName || '')) { after('name'); return; }
    setBusy(true);
    try {
      await api.post('/account/display-name', { name: wanted });
      after('name');
    } catch (err) {
      setError(err instanceof ApiError && err.body && err.body.error === 'invalid-name'
        ? t('That name cannot be used. Try another.')
        : t('Could not save your name. Check your connection and try again.'));
    } finally {
      setBusy(false);
    }
  }

  // A tap on a language switches to it at once: its Qur'an translation is
  // matched (first-time setup: a reader who has never chosen translations
  // gets just that one), then the app reloads in it, back on this page.
  async function switchTo(next) {
    if (next === code || switching) return;
    setSwitching(next);
    // A reader who came back here after choosing translations keeps them:
    // the new language's is added and shown first, nothing is taken away.
    await matchTranslation(next, !choseTranslations(accountId));
    keepStep(accountId, 'language');
    setLanguage(next);
  }

  // The language on screen is the one wanted: make sure its translation is
  // the reader's, and go on. (Not once they have chosen translations on the
  // page for that, further on: those are what they want.)
  async function keepLanguage() {
    if (!choseTranslations(accountId)) {
      setBusy(true);
      await matchTranslation(code, true);
      setBusy(false);
    }
    after('language');
  }

  async function savePlace(picked) {
    setError('');
    try {
      // Label, coordinates and zone travel together: times are worked out
      // from the coordinates. With a reader's first place the server also
      // chooses the calculation method usually followed there, which the
      // next page shows and lets them change.
      await api.post('/settings', {
        location: picked.label,
        locationLat: picked.latitude,
        locationLng: picked.longitude,
        locationTimezone: picked.timezone,
        regionalMethod: true,
      });
      setPlace({ loading: false, label: picked.label });
    } catch {
      setError(t('Could not save that change.'));
    }
  }

  // One setting, saved the moment it is chosen. The choice shows at once; if
  // it cannot be saved the page says so and shows the old choice again.
  async function saveSetting(patch, undo) {
    setError('');
    try {
      await api.post('/settings', patch);
      return true;
    } catch {
      undo();
      setError(t('Could not save that change.'));
      return false;
    }
  }

  async function chooseSchool(value) {
    const before = prayer.school;
    if (value === before) return;
    setPrayer((current) => ({ ...current, school: value, asr: '' }));
    const saved = await saveSetting({ asrSchool: value }, () => setPrayer((current) => ({ ...current, school: before })));
    if (!saved) return;
    // The time this choice gives today, which is what the choice means.
    try {
      const now = await readTimes();
      setPrayer((current) => (current.school === value ? { ...current, asr: now.asr } : current));
    } catch { /* the choice is saved; only the time is not shown */ }
  }

  // Brother or sister. Pressing the one already chosen takes the answer
  // back: it is a question a person may leave unanswered.
  async function chooseWho(value) {
    const before = who;
    const next = before === value ? '' : value;
    setWho(next);
    const saved = await saveSetting({ gender: next }, () => setWho(before));
    if (saved && setGender) setGender(next);
  }

  async function chooseMethod(value) {
    const before = prayer.method;
    const id = Number(value);
    if (id === before) return;
    setPrayer((current) => ({ ...current, method: id }));
    const saved = await saveSetting({ calculationMethod: id }, () => setPrayer((current) => ({ ...current, method: before })));
    if (!saved) return;
    try {
      const now = await readTimes();
      setPrayer((current) => (current.method === id ? { ...current, asr: now.asr } : current));
    } catch { /* the choice is saved; only the time is not refreshed */ }
  }

  // Tick or untick one translation. At least one stays; the one shown first
  // stays first unless it is the one unticked.
  async function toggleEdition(value) {
    if (!editions) return;
    // Over the list of every language the page is covered, so what goes
    // wrong is said in a popup there.
    const say = (message) => { if (moreOpen) fail(message); else setError(message); };
    const id = editionId(value);
    const on = editions.some((entry) => editionId(entry) === id);
    if (on && editions.length === 1) { say(t('Keep at least one translation.')); return; }
    const before = { editions, primary };
    const next = on ? editions.filter((entry) => editionId(entry) !== id) : [...editions, value];
    const first = next.find((entry) => editionId(entry) === editionId(primary)) || next[0];
    setError('');
    setEditions(next);
    setPrimary(first);
    setOffered((current) => (current.some((entry) => editionId(entry) === id) ? current : [...current, value]));
    keepChoseTranslations(accountId);
    try {
      await api.post('/settings', { edition: next, primaryTranslation: first });
      forgetTranslations();
    } catch {
      setEditions(before.editions);
      setPrimary(before.primary);
      say(t('Could not save that change.'));
    }
  }

  function chooseScript(id) {
    const before = script;
    if (id === before) return;
    setScript(id);
    saveSetting({ font: id }, () => setScript(before));
  }

  function chooseSize(value) {
    const before = size;
    if (value === before) return;
    const paint = (percent) => applyTypography({ ...typographyNow(), appFontSize: percent });
    setSize(value);
    paint(value);
    saveSetting({ appFontSize: value }, () => { setSize(before); paint(before); });
  }

  function chooseTheme(value) {
    const before = look;
    if (value === before) return;
    setLook(value);
    if (setTheme) setTheme(value);
    saveSetting({ theme: value }, () => { setLook(before); if (setTheme) setTheme(before); });
  }

  // The phone keeps its own notification settings; one switch changes one.
  function setReminder(key, on) {
    const b = phoneBridge();
    if (!b || !phone) return;
    setError('');
    try {
      b.setNotificationSettings(JSON.stringify({ ...phone.settings, [key]: on }));
    } catch {
      setError(t('Could not save that change.'));
    }
    rereadPhone();
  }

  function allowNotifications() {
    const b = phoneBridge();
    if (!b || typeof b.requestNotificationPermission !== 'function') return;
    try { b.requestNotificationPermission(); } catch { /* the page offers it again */ }
    // Android answers in its own dialog; look again once it has had time to.
    window.setTimeout(rereadPhone, 1500);
    window.setTimeout(rereadPhone, 4000);
  }

  const forward = dirIcon('arrow_forward');
  const method = prayer.methods.find((entry) => Number(entry.id) === prayer.method) || null;
  const closeMethod = useCallback(() => setMethodOpen(false), []);
  const closeMore = useCallback(() => setMoreOpen(false), []);
  const chosenIds = useMemo(() => new Set((editions || []).map(editionId)), [editions]);
  const languageCount = catalogue ? Object.keys(catalogue).length : 0;
  // "Languages": the icon font has no globe, so it is drawn.
  const globe = (
    <svg className="welcome-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
         strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="8.6" />
      <path d="M3.4 12h17.2" />
      <path d="M12 3.4c2.5 2.4 3.8 5.2 3.8 8.6s-1.3 6.2-3.8 8.6c-2.5-2.4-3.8-5.2-3.8-8.6s1.3-6.2 3.8-8.6z" />
    </svg>
  );
  const reminders = phone ? phone.settings : null;
  const wantsReminders = Boolean(reminders && (reminders.prayer || reminders.ayah));

  const continueButton = (current, label) => (
    <div className="welcome-actions">
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => after(current)}>
        {label || t('Continue')}
        <span className="material-symbols-rounded" aria-hidden="true">{forward}</span>
      </button>
    </div>
  );

  return (
    <div className="welcome-overlay" role="dialog" aria-modal="true" aria-label={t('Welcome to Hasanath')}>
      <div className="welcome-card">
        <div className="welcome-top">
          {!tourOnly && at > 0 && (
            <button type="button" className="welcome-back" aria-label={t('Back')} disabled={busy} onClick={() => go(steps[at - 1])}>
              <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_back')}</span>
            </button>
          )}
          {!tourOnly && steps.length > 1 && (
            <div className="welcome-dots" aria-hidden="true">
              {steps.map((id, index) => (
                <span key={id} className={`welcome-dot${index <= at ? ' is-done' : ''}`}></span>
              ))}
            </div>
          )}
          <button type="button" className="welcome-skip" disabled={busy} onClick={() => finish()}>
            {tourOnly ? t('Close') : t('Skip')}
          </button>
        </div>

        {step === 'language' && (
          <>
            <div className="welcome-mark"><LogoMark size={44} /></div>
            <h2 className="welcome-title">{t('Assalamu Alaikum')}</h2>
            <p className="welcome-text">{t('Welcome to Hasanath. Choose your language to begin.')}</p>
            {/* In all three, whatever the app is showing now, so a reader who
                cannot read this page still knows what the list is. */}
            <div className="welcome-caption" aria-hidden="true">Language · மொழி · زبان</div>
            <div className="welcome-choices" role="radiogroup" aria-label={t('App language')}>
              {LANGUAGES.map((entry) => {
                const on = (switching || code) === entry.code;
                return (
                  <button
                    key={entry.code}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={`welcome-choice${on ? ' is-chosen' : ''}`}
                    disabled={busy || Boolean(switching)}
                    onClick={() => switchTo(entry.code)}
                  >
                    <span className="welcome-choice-label">
                      <span className="welcome-choice-name" lang={entry.code}>{entry.name}</span>
                      {entry.name !== entry.english && <span className="welcome-choice-note">{entry.english}</span>}
                    </span>
                    <span className="material-symbols-rounded welcome-choice-check" aria-hidden="true">
                      {on ? 'check_circle' : 'radio_button_unchecked'}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="welcome-note">
              {t('The app and your Qur’an translation will be in this language. You can change both later in Settings.')}
            </p>
            <div className="welcome-actions">
              <button type="button" className="btn btn-primary" disabled={busy || Boolean(switching)} onClick={keepLanguage}>
                {t('Continue')}
                <span className="material-symbols-rounded" aria-hidden="true">{forward}</span>
              </button>
            </div>
          </>
        )}

        {step === 'name' && (
          <form className="welcome-form" onSubmit={(e) => { e.preventDefault(); saveName(); }}>
            <div className="welcome-icon"><span className="material-symbols-rounded" aria-hidden="true">account_circle</span></div>
            <h2 className="welcome-title">{t('What should we call you?')}</h2>
            <p className="welcome-text">{t('This is the name the app greets you with and your friends see.')}</p>
            <input
              className="form-control welcome-input"
              type="text"
              name="name"
              value={name}
              maxLength={60}
              autoComplete="name"
              placeholder={t('Your name')}
              aria-label={t('Your name')}
              autoFocus
              onChange={(e) => { setName(e.target.value); setError(''); }}
            />
            {error && <p className="welcome-error" role="alert">{error}</p>}
            <div className="welcome-actions">
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? t('Saving…') : t('Continue')}
                <span className="material-symbols-rounded" aria-hidden="true">{forward}</span>
              </button>
            </div>
          </form>
        )}

        {step === 'place' && (
          <>
            <div className="welcome-icon"><span className="material-symbols-rounded" aria-hidden="true">location_on</span></div>
            <h2 className="welcome-title">{t('Where do you pray?')}</h2>
            <p className="welcome-text">
              {t('Prayer times and reminders are worked out for your town. Search for it, or use your location.')}
            </p>
            <LocationPicker
              className="welcome-place"
              value={place.label}
              disabled={place.loading}
              onSelect={savePlace}
            />
            {error && <p className="welcome-error" role="alert">{error}</p>}
            {continueButton('place', place.label ? t('Continue') : t('Not now'))}
          </>
        )}

        {step === 'prayer' && (
          <>
            <div className="welcome-icon"><span className="material-symbols-rounded" aria-hidden="true">schedule</span></div>
            <h2 className="welcome-title">{t('When does Asr begin for you?')}</h2>
            <p className="welcome-text">
              {t('In the Hanafi school Asr begins later than in the others. Choose the one you follow.')}
            </p>
            <div className="welcome-choices" role="radiogroup" aria-label={t('Asr Calculation')}>
              {prayer.schools.map((entry) => {
                const on = prayer.school === Number(entry.value);
                return (
                  <button
                    key={entry.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={`welcome-choice${on ? ' is-chosen' : ''}`}
                    onClick={() => chooseSchool(Number(entry.value))}
                  >
                    <span className="welcome-choice-label">
                      <span className="welcome-choice-name">{t(entry.label)}</span>
                    </span>
                    <span className="material-symbols-rounded welcome-choice-check" aria-hidden="true">
                      {on ? 'check_circle' : 'radio_button_unchecked'}
                    </span>
                  </button>
                );
              })}
            </div>
            {/* What the choice comes to, where there is a place to work it
                out for. */}
            {prayer.asr && (
              <p className="welcome-result" role="status">
                {tx('Asr today: {time}', { time: <strong>{prayer.asr}</strong> })}
              </p>
            )}
            {/* How Fajr and Isha are worked out. Most readers have never
                heard of it, so it is already the one usual for their place;
                the row says which it is and opens the list. */}
            {method && (
              <>
                <div className="welcome-caption">{t('Calculation Method')}</div>
                <button type="button" className="welcome-choice welcome-method" aria-haspopup="listbox"
                        onClick={() => setMethodOpen(true)}>
                  <span className="welcome-choice-label">
                    <span className="welcome-choice-name">{method.label}</span>
                    {prayer.suggested === method.id && (
                      <span className="welcome-choice-note">{t('Usual where you live')}</span>
                    )}
                  </span>
                  <span className="material-symbols-rounded welcome-choice-check" aria-hidden="true">{dirIcon('chevron_right')}</span>
                </button>
              </>
            )}
            {error && <p className="welcome-error" role="alert">{error}</p>}
            {continueButton('prayer')}
            {methodOpen && (
              <PickerSheet
                title={t('Calculation Method')}
                options={prayer.methods.map((entry) => ({
                  value: entry.id,
                  label: entry.label,
                  detail: Number(entry.id) === prayer.suggested ? t('Usual where you live') : '',
                }))}
                value={prayer.method}
                onPick={chooseMethod}
                onClose={closeMethod}
              />
            )}
          </>
        )}

        {step === 'you' && (
          <>
            <div className="welcome-icon"><span className="material-symbols-rounded" aria-hidden="true">checklist_rtl</span></div>
            <h2 className="welcome-title">{t('Are you a brother or a sister?')}</h2>
            <p className="welcome-text">
              {t('For sisters, the Salah tracker has “Excused” for the days they do not pray. Those days are not counted, and they do not break a streak.')}
            </p>
            <div className="welcome-choices" role="radiogroup" aria-label={t('Brother or sister')}>
              {GENDERS.map((entry) => {
                const on = who === entry.value;
                return (
                  <button
                    key={entry.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={`welcome-choice${on ? ' is-chosen' : ''}`}
                    onClick={() => chooseWho(entry.value)}
                  >
                    <span className="welcome-choice-label">
                      <span className="welcome-choice-name">{entry.label()}</span>
                    </span>
                    <span className="material-symbols-rounded welcome-choice-check" aria-hidden="true">
                      {on ? 'check_circle' : 'radio_button_unchecked'}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="welcome-note">{t('You can leave this, and change it later in Settings > Salah.')}</p>
            {error && <p className="welcome-error" role="alert">{error}</p>}
            {continueButton('you')}
          </>
        )}

        {step === 'quran' && (
          <>
            <div className="welcome-icon"><span className="material-symbols-rounded" aria-hidden="true">auto_stories</span></div>
            <h2 className="welcome-title">{t('Which Arabic writing do you read?')}</h2>
            <p className="welcome-text">{t('The Qur’an is shown in the one you choose.')}</p>
            <div className="welcome-choices" role="radiogroup" aria-label={t('Quran Font')}>
              {SCRIPTS.map((entry) => {
                const on = (script || SCRIPTS[0].id) === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={`welcome-choice welcome-script${on ? ' is-chosen' : ''}`}
                    onClick={() => chooseScript(entry.id)}
                  >
                    <span className="welcome-script-body">
                      <span className="welcome-script-sample" dir="rtl" lang="ar" style={{ fontFamily: `'${entry.id}', serif` }}>
                        {SCRIPT_SAMPLE}
                      </span>
                      <span className="welcome-choice-note">{entry.name}</span>
                    </span>
                    <span className="material-symbols-rounded welcome-choice-check" aria-hidden="true">
                      {on ? 'check_circle' : 'radio_button_unchecked'}
                    </span>
                  </button>
                );
              })}
            </div>
            {error && <p className="welcome-error" role="alert">{error}</p>}
            {continueButton('quran')}
          </>
        )}

        {step === 'translation' && (
          <>
            <div className="welcome-icon">{globe}</div>
            <h2 className="welcome-title">{t('Which translation do you read?')}</h2>
            <p className="welcome-text">
              {t('The meaning is shown under each ayah in the translations you choose. You can choose more than one.')}
            </p>
            <div className="welcome-choices" role="group" aria-label={t('Translation Editions')}>
              {offered.map((value) => {
                const [id, language = '', author = ''] = String(value).split(':');
                const on = chosenIds.has(id);
                return (
                  <button
                    key={id}
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    className={`welcome-choice welcome-edition${on ? ' is-chosen' : ''}`}
                    onClick={() => toggleEdition(value)}
                  >
                    <span className="welcome-edition-body">
                      {/* Its first ayah; the line is held while it loads so
                          the page does not jump when it arrives. */}
                      {samples[id] !== '' && (
                        <span className="welcome-edition-sample" dir="auto">
                          {samples[id] || '\u00a0'}
                        </span>
                      )}
                      <span className="welcome-choice-note">
                        <bdi>{LANGUAGE_PREVIEW[language] || language}</bdi>
                        <span aria-hidden="true">·</span>
                        <bdi>{displayAuthor(author) || id}</bdi>
                        {on && chosenIds.size > 1 && id === editionId(primary) && (
                          <span className="welcome-edition-first">{t('Shown first')}</span>
                        )}
                      </span>
                    </span>
                    <span className="material-symbols-rounded welcome-choice-check" aria-hidden="true">
                      {on ? 'check_circle' : 'radio_button_unchecked'}
                    </span>
                  </button>
                );
              })}
              {/* Every other language: most readers do not know how many
                  there are. */}
              {editions && (
                <button type="button" className="welcome-choice welcome-more" aria-haspopup="dialog"
                        onClick={() => {
                          // A list that could not be read is asked for again.
                          if (catalogue === false) setCatalogue(null);
                          setMoreOpen(true);
                        }}>
                  <span className="welcome-more-icon" aria-hidden="true">{globe}</span>
                  <span className="welcome-choice-label">
                    <span className="welcome-choice-name">{t('More languages')}</span>
                    {languageCount > 0 && (
                      <span className="welcome-choice-note">{t('{count} languages in all', { count: languageCount })}</span>
                    )}
                  </span>
                  <span className="material-symbols-rounded welcome-choice-check" aria-hidden="true">{dirIcon('chevron_right')}</span>
                </button>
              )}
            </div>
            {editionsFailed && !editions && (
              <p className="welcome-note">{t('Could not load your settings.')}</p>
            )}
            {error && <p className="welcome-error" role="alert">{error}</p>}
            {continueButton('translation')}
            {moreOpen && (
              <TranslationSheet
                groups={catalogue}
                chosen={editions || []}
                samples={samples}
                onToggle={toggleEdition}
                onNeedSamples={needSamples}
                onClose={closeMore}
              />
            )}
          </>
        )}

        {step === 'look' && (
          <>
            <div className="welcome-icon"><span className="material-symbols-rounded" aria-hidden="true">zoom_in</span></div>
            <h2 className="welcome-title">{t('Is this easy to read?')}</h2>
            <p className="welcome-text">{t('Choose the text size that is comfortable for you. The whole app follows it.')}</p>
            <div className="welcome-sizes" role="radiogroup" aria-label={t('Text Size')}>
              {TEXT_SIZES.map((entry, index) => {
                const on = size === entry.value;
                return (
                  <button
                    key={entry.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={`welcome-size${on ? ' is-chosen' : ''}`}
                    onClick={() => chooseSize(entry.value)}
                  >
                    {/* A letter that grows with the choice. In px: it must not
                        also grow with the size being chosen. */}
                    <span className="welcome-size-letter" aria-hidden="true" style={{ fontSize: `${17 + index * 6}px` }}>A</span>
                    <span className="welcome-size-name">{entry.label()}</span>
                  </button>
                );
              })}
            </div>
            <div className="welcome-caption">{t('Light or dark')}</div>
            <div className="welcome-themes" role="radiogroup" aria-label={t('Light or dark')}>
              {THEMES.map((entry) => {
                const on = look === entry.value;
                return (
                  <button
                    key={entry.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={`welcome-theme${on ? ' is-chosen' : ''}`}
                    onClick={() => chooseTheme(entry.value)}
                  >
                    {entry.icon ? (
                      <span className="material-symbols-rounded" aria-hidden="true">{entry.icon}</span>
                    ) : (
                      <svg className="welcome-theme-glyph" viewBox="0 0 24 24" aria-hidden="true">
                        <circle cx="12" cy="12" r="8.25" fill="none" stroke="currentColor" strokeWidth="1.9" />
                        <path d="M12 3.75a8.25 8.25 0 0 1 0 16.5z" fill="currentColor" />
                      </svg>
                    )}
                    {entry.label()}
                  </button>
                );
              })}
            </div>
            {error && <p className="welcome-error" role="alert">{error}</p>}
            {continueButton('look')}
          </>
        )}

        {step === 'reminders' && (
          <>
            <div className="welcome-icon"><span className="material-symbols-rounded" aria-hidden="true">notifications_active</span></div>
            <h2 className="welcome-title">{t('What should this phone remind you about?')}</h2>
            <p className="welcome-text">{t('Reminders work without internet. You can change them any time in Settings.')}</p>
            {reminders && (
              <div className="welcome-switches">
                <label className="welcome-switch">
                  <span className="welcome-switch-text">
                    <strong>{t('Prayer reminders')}</strong>
                    <span>{t('When each prayer begins')}</span>
                  </span>
                  <span className="tg-switch">
                    <input type="checkbox" checked={Boolean(reminders.prayer)} onChange={(e) => setReminder('prayer', e.target.checked)} />
                    <span className="tg-slider"></span>
                  </span>
                </label>
                <label className="welcome-switch">
                  <span className="welcome-switch-text">
                    <strong>{t('Ayah of the day')}</strong>
                    <span>{t('One ayah every morning')}</span>
                  </span>
                  <span className="tg-switch">
                    <input type="checkbox" checked={Boolean(reminders.ayah)} onChange={(e) => setReminder('ayah', e.target.checked)} />
                    <span className="tg-slider"></span>
                  </span>
                </label>
              </div>
            )}
            {/* Prayer reminders are worked out from the place; without one
                there is nothing to remind at. */}
            {reminders && reminders.prayer && !place.loading && !place.label && (
              <p className="welcome-note">
                {t('Prayer reminders need your town. Go back and choose it, or add it later on Salah Timings.')}
              </p>
            )}
            {error && <p className="welcome-error" role="alert">{error}</p>}
            {phone && !phone.permission && wantsReminders ? (
              <div className="welcome-actions welcome-actions-stack">
                <button type="button" className="btn btn-primary" onClick={allowNotifications}>
                  <span className="material-symbols-rounded" aria-hidden="true">notifications_active</span>
                  {t('Allow notifications')}
                </button>
                <button type="button" className="btn btn-outline" disabled={busy} onClick={() => after('reminders')}>
                  {t('Not now')}
                </button>
              </div>
            ) : continueButton('reminders')}
          </>
        )}

        {step === 'begin' && (
          <>
            <div className="welcome-icon"><span className="material-symbols-rounded" aria-hidden="true">task_alt</span></div>
            <h2 className="welcome-title">{t('Hasanath is ready for you')}</h2>
            <p className="welcome-text">{t('Tap where you would like to begin.')}</p>
            <div className="welcome-tiles">
              {tiles.map((tile) => (
                <button key={tile.to} type="button" className="welcome-tile" disabled={busy} onClick={() => finish(tile.to)}>
                  <span className="material-symbols-rounded welcome-tile-icon" aria-hidden="true">{tile.icon}</span>
                  <span className="welcome-tile-text">
                    <strong>{tile.label}</strong>
                    <span>{tile.hint}</span>
                  </span>
                </button>
              ))}
            </div>
            <p className="welcome-note">
              {guest
                ? t('To change any of this later, tap the gear at the top. To keep your progress on every device, sign in.')
                : t('To change any of this later, tap your picture at the top, then Settings.')}
            </p>
            <div className="welcome-actions">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => finish()}>
                <span className="material-symbols-rounded" aria-hidden="true">check</span>
                {t('Start')}
              </button>
            </div>
          </>
        )}

        {step === 'tour' && (
          <>
            <div className="welcome-icon"><span className="material-symbols-rounded" aria-hidden="true">{cards[card].icon}</span></div>
            <h2 className="welcome-title">{cards[card].title}</h2>
            <p className="welcome-text">{cards[card].text}</p>
            <div className="welcome-pages" aria-hidden="true">
              {cards.map((entry, index) => (
                <span key={entry.icon} className={`welcome-page${index === card ? ' is-on' : ''}`}></span>
              ))}
            </div>
            <div className="welcome-actions welcome-actions-pair">
              <button type="button" className="btn btn-outline" disabled={card === 0 || busy}
                      onClick={() => setCard((n) => Math.max(0, n - 1))}>
                {t('Back')}
              </button>
              {card < cards.length - 1 ? (
                <button type="button" className="btn btn-primary" onClick={() => setCard((n) => n + 1)}>
                  {t('Next')}
                  <span className="material-symbols-rounded" aria-hidden="true">{forward}</span>
                </button>
              ) : (
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => finish()}>
                  <span className="material-symbols-rounded" aria-hidden="true">check</span>
                  {t('Start')}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
