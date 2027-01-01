import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useFillScreen from '../hooks/useFillScreen';
import { setPageTitle } from '../hooks/usePageMeta';
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom';
import { challenges as challengesApi, friendChallenges as sharedApi, quran } from '../services/api';
import { useFavourites } from '../hooks/useFavourites';
import { useToast } from '../components/ToastProvider';
import { celebrate } from '../services/celebrate';
import Loader from '../components/Loader';
import FormSelect from '../components/FormSelect';
import TafsirSheet from '../components/quran/TafsirSheet';
import ShareSheet, { ayahShareProps } from '../components/ShareSheet';
import { useAudio } from '../components/AudioProvider';
import { continuesIn } from '../services/ayahAudio';
import { t, dirIcon, tx } from '../i18n';
import { scrollToTarget } from '../utils/scrollToTarget';
import { useSwipe } from '../hooks/useSwipe';
import PageSettings, { PageChoice } from '../components/PageSettings';

// The reader has two presentations of the same surah: the long list and one
// ayah at a time with previous/next. Single ayah is the default and the first
// choice. The key is versioned because the old default was the list: a stored
// "list" from that time must not keep overriding the new default. A choice made
// after this version is still remembered.
const VIEW_STORAGE_KEY = 'salah-quran-view-v2';

function storedView() {
  try {
    // Single ayah is the default. It is what a reading challenge counts and
    // gives each verse room; someone who explicitly chose the long list keeps
    // it. The old default was the list, so only an explicit "list" opts out.
    return window.localStorage.getItem(VIEW_STORAGE_KEY) === 'list' ? 'list' : 'single';
  } catch (err) {
    // Private mode or a blocked store: fall back to the single-ayah view.
    return 'single';
  }
}

// What each ayah shows: the Arabic with its translations (the default), the
// Arabic alone, or the translations alone. Chosen in the reader's settings
// sheet and remembered on this device. "Arabic only" in the full-surah list
// runs the verses on as one text, each ending in its number, the way the
// Arabic is read; one ayah at a time it is that ayah's Arabic.
const SHOW_STORAGE_KEY = 'hasanath-quran-show';
const SHOW_VALUES = ['both', 'arabic', 'translation'];

function storedShow() {
  try {
    const stored = window.localStorage.getItem(SHOW_STORAGE_KEY);
    return SHOW_VALUES.includes(stored) ? stored : 'both';
  } catch (err) {
    return 'both';
  }
}

// The ayah's number in Arabic-Indic digits, for the end-of-ayah mark.
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
function arabicNumber(n) {
  return String(n).replace(/[0-9]/g, (d) => ARABIC_DIGITS[Number(d)]);
}

function viewFromParams(params) {
  const fromUrl = params.get('view');
  if (fromUrl === 'single' || fromUrl === 'list') return fromUrl;
  return storedView();
}

// The digits in what was typed, as 0-9: an Arabic, Persian or Urdu keyboard
// types its own numerals.
function asciiDigits(text) {
  return String(text)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '');
}

function ayahFromParams(params) {
  const n = Number(params.get('ayah'));
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

// Rewrites the query string without pushing a history entry. Reading is one
// activity: pressing "next ayah" twenty times should not bury the page the
// reader arrived from under twenty back-button steps.
function replaceQuery(search) {
  const query = search.toString();
  window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
}

export default function SurahPage() {
  const { surahNo } = useParams();
  const [params] = useSearchParams();
  const [data, setData] = useState(null);

  // "Surah Al-Fatiha (1) · Hasanath" in the tab, in history and in search
  // results, once the surah's name is known.
  useEffect(() => {
    if (data && data.surahName) setPageTitle(t('Surah {surahName} ({surahNo})', { surahName: data.surahName, surahNo: data.surahNo }));
  }, [data]);
  const [error, setError] = useState('');
  const [view, setView] = useState(() => viewFromParams(params));
  const [show, setShow] = useState(storedShow);
  const changeShow = (value) => {
    const next = SHOW_VALUES.includes(value) ? value : 'both';
    setShow(next);
    try { window.localStorage.setItem(SHOW_STORAGE_KEY, next); } catch (err) { /* not remembered, still applied */ }
  };
  const [selectedAyah, setSelectedAyah] = useState(() => ayahFromParams(params));
  // Where the slider is pointing in the single-ayah view. It follows the
  // displayed ayah, but dragging it does not move the page or count as
  // reading until the reader presses Go.
  const [jumpAyah, setJumpAyah] = useState(() => ayahFromParams(params));
  // What is in the ayah number box while it is being typed in (it can be
  // empty for a moment); null when the box just shows the chosen ayah.
  const [typedAyah, setTypedAyah] = useState(null);
  const [shareNotice, setShareNotice] = useState({ ayah: 0, status: '' });
  const shareTimer = useRef(null);
  // Debounced writer for the exact verse. Shared by the single-ayah view and
  // by an explicit jump in list view, so both remember where the reader is.
  const lastReadTimer = useRef(null);
  const lastReadSaved = useRef('');
  const { favourites, isFavourite, toggleFavourite } = useFavourites();
  const toast = useToast();

  // Reading challenges being worked through today. A guest can own one too
  // (it is kept on this device: services/device), so these load signed in or
  // not; the ones shared with friends need an account.
  const [readingChallenges, setReadingChallenges] = useState([]);
  // Shared Qur'an challenges the reader has accepted. Kept apart from the
  // personal list because their update payloads use a different id field.
  const [sharedReadingChallenges, setSharedReadingChallenges] = useState([]);

  const totalAyahs = data?.arabic?.length || 0;
  const urlAyah = Number(params.get('ayah'));

  useEffect(() => () => window.clearTimeout(shareTimer.current), []);

  // Sharing opens a sheet to choose a picture or text and what goes in it
  // (components/ShareSheet.jsx). The note on the button says how it went.
  const [shareAyahNo, setShareAyahNo] = useState(0);
  const closeShare = useCallback(() => setShareAyahNo(0), []);
  function shareAyah(ayahNo) {
    if (data) setShareAyahNo(ayahNo);
  }
  const shareDone = useCallback((status) => {
    const ayah = shareAyahNo;
    setShareNotice({ ayah, status: status === 'saved' ? 'copied' : status });
    window.clearTimeout(shareTimer.current);
    shareTimer.current = window.setTimeout(() => setShareNotice({ ayah: 0, status: '' }), 1800);
    if (status === 'saved') toast(t('Picture saved. The link is copied to paste with it.'));
  }, [shareAyahNo, toast]);

  // Keeps the slider honest: a surah with fewer ayahs than the slider was left
  // on would show an out-of-range value.
  useEffect(() => {
    setSelectedAyah((current) => (totalAyahs && current > totalAyahs ? totalAyahs : current));
  }, [totalAyahs]);

  // The slider trails the verse that is actually on screen, so arrows, the
  // keyboard and deep links all move it without the slider driving the page.
  useEffect(() => {
    setJumpAyah(selectedAyah);
  }, [selectedAyah]);

  // Bumped when the settings sheet closes: the surah is fetched again with the
  // translations and font now chosen, and the page stays on screen meanwhile.
  const [reloadKey, setReloadKey] = useState(0);
  const loadedSurah = useRef('');
  useEffect(() => {
    let cancelled = false;
    const sameSurah = loadedSurah.current === String(surahNo);
    if (!sameSurah) setData(null);
    setError('');
    quran.surah(surahNo)
      .then((payload) => {
        if (cancelled) return;
        loadedSurah.current = String(surahNo);
        setData(payload);
      })
      .catch((err) => { if (!cancelled && !sameSurah) setError(err.message || t('Could not load this surah.')); });
    return () => { cancelled = true; };
  }, [surahNo, reloadKey]);

  // Seeded from the surah payload so the hearts are correct on first paint,
  // then replaced by whatever the shared favourites hook has loaded.
  const favKeys = useMemo(() => {
    if (favourites.length) return new Set(favourites.map((f) => `${f.surahNo}:${f.ayahNo}`));
    return new Set((data?.favouriteKeys) || []);
  }, [favourites, data]);

  // Opening a surah without ?ayah resumes at the stored verse, so a plain
  // /surah/2 and the "Continue reading" link agree. An explicit ?ayah always
  // wins because the URL is the shareable source of truth.
  //
  // This runs once per surah, not on every selectedAyah change: moving within
  // a surah must never be undone by re-seeding. Without the ref, navigating to
  // the next surah would also keep the previous surah's ayah number.
  const seededSurah = useRef(0);
  useEffect(() => {
    if (!data) return;
    if (seededSurah.current === data.surahNo) {
      if (selectedAyah > totalAyahs) setSelectedAyah(totalAyahs || 1);
      return;
    }
    seededSurah.current = data.surahNo;

    if (Number.isInteger(urlAyah) && urlAyah >= 1 && urlAyah <= totalAyahs) {
      setSelectedAyah(urlAyah);
      return;
    }

    const stored = data.lastRead;
    const storedAyah = Number(stored && stored.ayahNo);
    if (
      stored
      && Number(stored.surahNo) === Number(data.surahNo)
      && Number.isInteger(storedAyah)
      && storedAyah >= 1
      && storedAyah <= totalAyahs
    ) {
      setSelectedAyah(storedAyah);
      return;
    }

    setSelectedAyah(1);
  }, [data, totalAyahs, urlAyah, selectedAyah]);

  // Moves to an ayah, keeps the URL shareable, and (in list view) scrolls the
  // verse into the middle of the screen. A jump is an explicit reading
  // position, so it is saved even in list view; the initial render is not,
  // which stops browsing from overwriting a stored verse with ayah 1.
  const goToAyah = useCallback((n, { scroll = true } = {}) => {
    const ayah = Math.min(Math.max(Number(n) || 1, 1), Math.max(totalAyahs || 1, 1));
    setSelectedAyah(ayah);
    const search = new URLSearchParams(window.location.search);
    search.set('ayah', String(ayah));
    if (view === 'single') search.set('view', 'single');
    replaceQuery(search);
    const key = `${surahNo}:${ayah}`;
    if (lastReadSaved.current !== key) {
      window.clearTimeout(lastReadTimer.current);
      lastReadTimer.current = window.setTimeout(() => {
        lastReadSaved.current = key;
        quran.saveLastRead(Number(surahNo), ayah).catch(() => {
          // The position is a convenience; failing to save must not interrupt
          // reading.
        });
      }, 600);
    }
    if (!scroll) return;
    const el = document.getElementById(view === 'single' ? 'single-ayah' : String(ayah));
    if (!el) return;
    // Its top just under the header, not the middle of the screen. A link
    // from elsewhere lands at once; a jump on this page glides.
    scrollToTarget(el, { smooth: Boolean(scroll && scroll !== 'instant') });
    el.focus({ preventScroll: true });
  }, [totalAyahs, view, surahNo]);

  // Which way the last turn went, so the new ayah slides in from that side:
  // from the right for the next one. (The one-ayah view keeps the app's own
  // direction: it may show only the translation. The page view reads right
  // to left like a mushaf.)
  const [turn, setTurn] = useState('');
  const stepAyah = useCallback((delta) => {
    const next = Math.min(Math.max(selectedAyah + delta, 1), Math.max(totalAyahs || 1, 1));
    if (next === selectedAyah) return;
    setTurn(delta > 0 ? 'next' : 'previous');
    goToAyah(next);
  }, [selectedAyah, totalAyahs, goToAyah]);

  // One ayah at a time turns by swiping too, in the app's direction: to the
  // left for the next (to the right in Urdu).
  const swipeArea = useRef(null);
  // The same element reaches the foot of the screen on a phone, so a short
  // ayah leaves Back, I'm done and Next just above the tab bar instead of
  // wherever the translation happens to end.
  const fill = useFillScreen();
  const swipeRef = useCallback((el) => { swipeArea.current = el; fill(el); }, [fill]);
  useSwipe(swipeArea, {
    onNext: () => stepAyah(1),
    onPrevious: () => stepAyah(-1),
    enabled: view === 'single',
    direction: 'app',
  });

  // Arrow keys follow the Arabic reading direction: the next verse is to the
  // left. Typing in the search/range fields is left alone.
  useEffect(() => {
    if (!data || view !== 'single') return undefined;
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const tag = (event.target && event.target.tagName) || '';
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        stepAyah(1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        stepAyah(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [data, view, stepAyah]);

  // Compact bar that takes over once the page title scrolls away, so the
  // surah number, name and the way back stay reachable while reading.
  const headerRef = useRef(null);
  const navigate = useNavigate();
  const [barStuck, setBarStuck] = useState(false);
  // Every surah's name, for the picker in the bar. Asked for once the bar is
  // first needed; the Qur'an home has usually left it on the device already.
  const [allSurahs, setAllSurahs] = useState([]);
  useEffect(() => {
    if (!barStuck || allSurahs.length) return;
    quran.index().then((index) => setAllSurahs((index && index.surahs) || [])).catch(() => {});
  }, [barStuck, allSurahs.length]);

  useEffect(() => {
    const el = headerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => setBarStuck(!entry.isIntersecting && entry.boundingClientRect.top < 0),
      { rootMargin: '-8px 0px 0px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [data]);

  // ---- Each ayah's recitation and tafsir -----------------------------------
  const player = useAudio();
  // The ayah of this surah the player has, if it is reciting one ayah at a time.
  const playingAyah = data && player.track && player.track.ayahNo
    && Number(player.track.surahNo) === Number(data.surahNo) ? Number(player.track.ayahNo) : 0;
  // The reciter for an ayah started here: the one already in the player, or
  // else the reader's own choice (asked for once, then kept for the visit).
  const reciterRef = useRef(null);
  async function reciterFor() {
    if (player.track && player.track.reciterId) {
      return { reciterId: player.track.reciterId, reciterName: player.track.reciterName };
    }
    if (reciterRef.current) return reciterRef.current;
    try {
      const chosen = await quran.audio(data.surahNo);
      reciterRef.current = { reciterId: chosen.reciterId, reciterName: chosen.reciter };
    } catch {
      reciterRef.current = { reciterId: '1', reciterName: '' };
    }
    return reciterRef.current;
  }
  async function playAyah(ayahNo) {
    if (!data) return;
    if (playingAyah === ayahNo) {
      player.toggle();
      return;
    }
    const reciter = await reciterFor();
    player.playAyah({
      surahNo: data.surahNo,
      surahName: data.surahName,
      ayahNo,
      totalAyah: totalAyahs,
      ...reciter,
      continueAfter: continuesIn(view),
    });
  }
  // Leaving the surah page ends an ayah recitation started from it (the
  // player dock would otherwise keep reciting "Yaseen 36:1" over Settings).
  // A whole surah played from the Audio tab is not touched: that one is meant
  // to go on in the background.
  const playerRef = useRef(player);
  playerRef.current = player;
  const pageSurah = data ? Number(data.surahNo) : 0;
  useEffect(() => () => {
    const current = playerRef.current;
    if (pageSurah && current.track && current.track.ayahNo) current.close();
  }, [pageSurah]);

  // Follow the recitation: the one-ayah view turns to the ayah being recited;
  // the list brings it into view when it has scrolled out of sight.
  useEffect(() => {
    // Not tied to "playing": between one ayah and the next the element is
    // briefly paused, and that is exactly when the ayah changes.
    if (!playingAyah) return;
    if (view === 'single') {
      if (playingAyah !== selectedAyah) goToAyah(playingAyah, { scroll: false });
      return;
    }
    const el = document.getElementById(String(playingAyah));
    if (!el) return;
    const box = el.getBoundingClientRect();
    const bar = 140;
    if (box.top < bar || box.top > window.innerHeight - 160) {
      scrollToTarget(el, { smooth: true });
    }
    // Only a change of ayah moves the page, not every pause and resume.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playingAyah]);

  const [tafsirAyah, setTafsirAyah] = useState(0);
  // A different surah closes the sheet.
  useEffect(() => { setTafsirAyah(0); }, [surahNo]);
  const closeTafsir = useCallback(() => setTafsirAyah(0), []);

  // Deep link support: /surah/2?ayah=255 opens scrolled to that ayah. Runs on
  // surah change and whenever the query changes, since the DOM only exists once
  // `data` has loaded.
  //
  // This has to sit ABOVE the early returns below. React compares the hook list
  // between renders, so an effect placed after `if (!data) return` only exists on
  // the loaded render - the first render calls fewer hooks than the second, and
  // React throws "Rendered more hooks than during the previous render", which
  // blanks the whole app.
  const deepLinkHandled = useRef('');
  useEffect(() => {
    if (!data || !urlAyah || view === 'single') return;
    const key = `${data.surahNo}:${urlAyah}`;
    if (deepLinkHandled.current === key) return;
    deepLinkHandled.current = key;
    goToAyah(urlAyah, { scroll: 'instant' });
  }, [data, urlAyah, view, goToAyah]);

  // Save the exact verse. Debounced so holding "next" writes once the reader
  // settles, not once per tap. The list view already records the surah through
  // the GET that loaded it; only the single-ayah view knows a verse here.
  useEffect(() => {
    if (!data || view !== 'single') return undefined;
    const key = `${data.surahNo}:${selectedAyah}`;
    if (lastReadSaved.current === key) return undefined;
    window.clearTimeout(lastReadTimer.current);
    lastReadTimer.current = window.setTimeout(() => {
      lastReadSaved.current = key;
      quran.saveLastRead(data.surahNo, selectedAyah).catch(() => {
        // The position is a convenience; failing to save must not interrupt
        // reading.
      });
    }, 600);
    return () => window.clearTimeout(lastReadTimer.current);
  }, [data, view, selectedAyah]);

  // Active reading challenges, loaded once per surah visit. A failure only
  // hides the progress strip; the reader itself does not depend on it. Personal
  // and friends' challenges load independently so one failing list does not
  // hide the other.
  useEffect(() => {
    if (!data) return undefined;
    let cancelled = false;
    Promise.allSettled([
      challengesApi.list(),
      data.isLoggedIn ? sharedApi.list() : Promise.resolve({ challenges: [] }),
    ])
      .then(([personal, shared]) => {
        if (cancelled) return;
        if (personal.status === 'fulfilled') {
          setReadingChallenges((personal.value.challenges || []).filter(
            (challenge) => challenge.kind === 'quran' && (challenge.status || 'active') === 'active'
          ));
        }
        if (shared.status === 'fulfilled') {
          setSharedReadingChallenges((shared.value.challenges || []).filter(
            (challenge) => challenge.kind === 'quran'
              && challenge.status === 'active'
              && challenge.me
              && challenge.me.status === 'accepted'
          ));
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [data]);

  // One verse, one unit of progress. Debounced like the position save so a
  // slider drag posts only the verse the reader settles on, not every value it
  // passes through. The server dedupes by surah:ayah as well, and the set here
  // stops a re-render from re-posting the same verse.
  //
  // All challenges are posted together and applied in one state update: posting
  // them one by one would update state after the first, re-run this effect and
  // cancel the rest of the loop. Personal and shared challenges use different
  // routes, so each entry carries the flag that decides which one to call.
  //
  // The posted set is keyed by challenge as well as verse. A single
  // surah:ayah key used to be enough, but the two lists load separately: when
  // the personal list arrived first it marked the verse done and the shared
  // challenge was never posted.
  const postedAyahs = useRef(new Set());
  useEffect(() => {
    if (!data || view !== 'single') return undefined;
    const stamp = `${data.surahNo}:${selectedAyah}`;
    const entries = [
      ...readingChallenges.map((challenge) => ({
        id: String(challenge._id), shared: false, challenge
      })),
      ...sharedReadingChallenges.map((challenge) => ({
        id: String(challenge.id), shared: true, challenge
      })),
    ];
    const postKey = (entry) => `${entry.shared ? 'shared' : 'personal'}-${entry.id}:${stamp}`;
    const pending = entries.filter((entry) => !postedAyahs.current.has(postKey(entry)));
    if (!pending.length) return undefined;

    const timer = window.setTimeout(async () => {
      pending.forEach((entry) => postedAyahs.current.add(postKey(entry)));
      const results = await Promise.all(pending.map(async ({ id, shared }) => {
        try {
          const result = shared
            ? await sharedApi.recordAyah(id, data.surahNo, selectedAyah)
            : await challengesApi.recordAyah(id, data.surahNo, selectedAyah);
          return { id, shared, result };
        } catch (err) {
          // Progress is additive; a failed write just leaves the count as it was.
          return null;
        }
      }));

      const done = results.filter(Boolean);
      if (!done.length) return;
      const personalById = new Map(
        done.filter((entry) => !entry.shared).map((entry) => [entry.id, entry.result])
      );
      const sharedById = new Map(
        done.filter((entry) => entry.shared).map((entry) => [entry.id, entry.result])
      );
      setReadingChallenges((current) => current.map((entry) => (
        personalById.has(String(entry._id))
          ? personalById.get(String(entry._id)).challenge
          : entry
      )));
      setSharedReadingChallenges((current) => current.map((entry) => (
        sharedById.has(String(entry.id))
          ? sharedById.get(String(entry.id)).challenge
          : entry
      )));
      done.forEach((entry) => {
        if (entry.result.justCompleted) {
          toast(t('{challenge} complete for today', { challenge: entry.result.challenge.challenge || entry.result.challenge.name }));
          celebrate(`ayah:${entry.shared ? 'shared-' : ''}${entry.id}`, {
            streak: entry.shared ? entry.result.challenge.me?.currentStreak : entry.result.challenge.currentStreak
          });
        }
      });
    }, 500);

    return () => window.clearTimeout(timer);
  }, [data, view, selectedAyah, readingChallenges, sharedReadingChallenges, toast]);

  function changeView(next) {
    if (next === view) return;
    setView(next);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch (err) {
      // Remembering the preference is optional.
    }
    const search = new URLSearchParams(window.location.search);
    search.set('ayah', String(selectedAyah));
    if (next === 'single') search.set('view', 'single');
    else search.delete('view');
    replaceQuery(search);
  }

  if (error) return <><div className="page-header"><h1>{t('Surah')}</h1></div><div className="container1"><p className="post-empty">{error}</p></div></>;
  if (!data) return <Loader variant="page" label={t('Loading {surahNo}', { surahNo })} />;

  // The ayah bar: which ayah it points at (the single view moves only when Go
  // is pressed, the list marks the ayah as the bar moves), and how many there
  // are.
  const ayahCount = data.arabic.length;
  const jumpValue = view === 'single' ? jumpAyah : selectedAyah;
  const setJumpValue = (n) => { if (view === 'single') setJumpAyah(n); else setSelectedAyah(n); };

  // One renderer for both views so the Arabic text, translations, share and
  // bookmark controls cannot drift apart between the list and the single ayah.
  function renderAyah(ayahNo) {
    const index = ayahNo - 1;
    const on = isFavourite(data.surahNo, ayahNo) || favKeys.has(`${data.surahNo}:${ayahNo}`);
    const shared = shareNotice.ayah === ayahNo ? shareNotice.status : '';
    const shareLabel = shared === 'copied'
      ? t('Ayah text copied')
      : shared === 'shared'
        ? t('Ayah shared')
        : shared === 'failed'
          ? t('Could not share ayah')
          : t('Share {surahName} {surahNo}:{ayahNo}', { surahName: data.surahName, surahNo: data.surahNo, ayahNo });
    return (
      <article
        key={ayahNo}
        id={view === 'single' ? 'single-ayah' : String(ayahNo)}
        className={`ayah-block${view === 'single' ? ' ayah-block--single' : ''}${playingAyah === ayahNo ? ' is-reciting' : ''}`}
      >
        <div className="ayah-head">
          <p className="ayah-number">{tx('Ayah {ayahNo}', {
  ayahNo: ayahNo,
})}</p>
          <div className="ayah-actions">
            {(() => {
              const current = playingAyah === ayahNo;
              const waiting = current && player.buffering;
              const sounding = current && player.playing && !waiting;
              return (
                <button
                  type="button"
                  className={`fav-btn ayah-play-btn${current ? ' is-active' : ''}`}
                  aria-label={waiting
                    ? t('Loading the recitation of ayah {n}', { n: ayahNo })
                    : sounding ? t('Pause ayah {n}', { n: ayahNo }) : t('Play ayah {n}', { n: ayahNo })}
                  aria-busy={waiting}
                  onClick={() => playAyah(ayahNo)}
                >
                  {waiting
                    ? <span className="audio-spinner ayah-play-spinner" aria-hidden="true" />
                    : <span className="material-symbols-rounded" aria-hidden="true">{sounding ? 'pause' : 'play_arrow'}</span>}
                </button>
              );
            })()}
            <button
              type="button"
              className="fav-btn ayah-tafsir-btn"
              aria-label={t('Tafsir of ayah {n}', { n: ayahNo })}
              title={t('Tafsir')}
              onClick={() => setTafsirAyah(ayahNo)}
            >
              <span className="material-symbols-rounded" aria-hidden="true">menu_book</span>
            </button>
            <button
              type="button"
              className={`fav-btn ayah-share-btn${shared ? ` is-${shared}` : ''}`}
              aria-label={shareLabel}
              title={shared === 'copied' ? t('Copied') : t('Share ayah')}
              onClick={() => shareAyah(ayahNo)}
            >
              <span className="material-symbols-rounded">
                {shared === 'copied' || shared === 'shared' ? 'check' : shared === 'failed' ? 'error' : 'share'}
              </span>
            </button>
            <button
              type="button"
              className={`fav-btn bookmark-btn${on ? ' is-active' : ''}`}
              aria-pressed={on}
              aria-label={on ? t('Remove bookmark') : t('Bookmark this ayah')}
              onClick={() => toggleFavourite(data.surahNo, ayahNo)}
            >
              <span className="material-symbols-rounded">{on ? 'bookmark' : 'bookmark_border'}</span>
            </button>
          </div>
        </div>

        {/* "Translation only" leaves the Arabic out, but never leaves an ayah
            empty: one with no translation to show keeps its Arabic. */}
        {(show !== 'translation' || !data.translations.some((edition) => edition.texts[index])) && (
          <p className="ayah-arabic-text" dir="rtl" lang="ar" style={{ fontFamily: `'${data.favoriteFont}', serif` }}>
            {data.arabic[index]}
          </p>
        )}

        {/* `edition`, not `t`: `t` is the translator from ../i18n. */}
        {show !== 'arabic' && data.translations.map((edition) => {
          const translated = edition.texts[index];
          if (!translated) return null;
          const isPrimary = data.primaryTranslationId === edition.id;
          return (
            <div className="ayah-translation" key={edition.id}>
              <p className="ayah-translation-label">
                {edition.label}{isPrimary ? t(' · Primary') : ''}
              </p>
              <p className="ayah-translation-text">{translated}</p>
            </div>
          );
        })}
      </article>
    );
  }

  // The reader's settings: how it reads on this device first (what each
  // ayah shows, one ayah or the whole surah), then Settings › Quran itself.
  const readerSettings = (
    <PageSettings section="quran" onClose={() => setReloadKey((n) => n + 1)}>
      <PageChoice
        label={t('Each ayah shows')}
        name="reader-show"
        value={show}
        onChange={changeShow}
        options={[
          { value: 'both', label: t('Arabic and translation') },
          { value: 'arabic', label: t('Arabic only'), hint: t('In the full surah, the ayahs run on as one text.') },
          { value: 'translation', label: t('Translation only') },
        ]}
      />
      <PageChoice
        label={t('Reading view')}
        name="reader-view"
        value={view}
        onChange={changeView}
        options={[
          { value: 'single', label: t('Single ayah') },
          { value: 'list', label: t('Full surah list') },
        ]}
      />
    </PageSettings>
  );

  return (
    <>
      <div className="reader-top">
        <Link to="/quran" className="reader-back">
          <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_back')}</span>
          {t('Quran')}
        </Link>
        {readerSettings}
      </div>

      {barStuck && (
        <div className="surah-sticky-bar">
          <div className="surah-sticky-inner">
            <Link to="/quran" className="surah-sticky-back" aria-label={t('Back to the surah list')}>
              <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_back')}</span>
            </Link>
            {/* The surah's name is also the way to any other surah: the whole
                list, not only the one before and the one after. Until the
                list has been fetched it is the name alone. */}
            {allSurahs.length ? (
              <FormSelect
                compact
                className="surah-sticky-pick"
                ariaLabel={t('Go to another surah')}
                value={String(data.surahNo)}
                options={allSurahs.map((surah, i) => ({ value: String(i + 1), label: `${i + 1}. ${surah.surahName}` }))}
                onChange={(value) => { if (Number(value) !== Number(data.surahNo)) navigate(`/surah/${value}`); }}
              />
            ) : (
              <p className="surah-sticky-title">
                <span className="surah-sticky-no">{data.surahNo}.</span> {data.surahName}
              </p>
            )}
            {readerSettings}
          </div>
        </div>
      )}

      {/* Two rows on every screen: the name with the Arabic title beside it,
          then the facts and the view switch. The earlier header stacked four
          short lines, which left little room for the verses on a phone. */}
      <header className="page-header reader-header surah-reader-header" ref={headerRef}>
        <div className="surah-header-top">
          <div className="surah-header-title">
            <p className="surah-page-kicker">{tx('Surah {surahNo} of 114', {
  surahNo: data.surahNo,
})}</p>
            <h1>{data.surahName}</h1>
          </div>
          <p className="surah-arabic-line">
            <span
              className="surah-arabic-name"
              dir="rtl"
              lang="ar"
              style={{ fontFamily: `'${data.favoriteFont}', serif` }}
            >
              {data.surahNameArabic}
            </span>
            <span className="surah-arabic-translation">{data.surahNameTranslation}</span>
          </p>
        </div>

        <div className="surah-header-bar">
          <div className="surah-meta-row">
            <span className="surah-meta-pill">
              <span className="material-symbols-rounded" aria-hidden="true">place</span>
              {data.revelationPlace}
            </span>
            <span className="surah-meta-pill">
              <span className="material-symbols-rounded" aria-hidden="true">menu_book</span>
              {tx('{totalAyah} Ayahs', {
                totalAyah: data.totalAyah,
              })}
            </span>
          </div>

          {/* The two presentations of the same surah. Single ayah comes first
              and is the default: it is what reading challenges count and gives
              each verse room. Icon-only, with the name kept for screen readers
              and as a tooltip. */}
          <div className="reader-view-toggle" role="group" aria-label={t('Reading view')}>
            <button
              type="button"
              className={`reader-view-btn${view === 'single' ? ' is-active' : ''}`}
              aria-pressed={view === 'single'}
              aria-label={t('Single ayah')}
              title={t('Single ayah')}
              onClick={() => changeView('single')}
            >
              <span className="material-symbols-rounded" aria-hidden="true">auto_stories</span>
            </button>
            <button
              type="button"
              className={`reader-view-btn${view === 'list' ? ' is-active' : ''}`}
              aria-pressed={view === 'list'}
              aria-label={t('Full surah list')}
              title={t('Full surah list')}
              onClick={() => changeView('list')}
            >
              <span className="material-symbols-rounded" aria-hidden="true">list</span>
            </button>
          </div>

        </div>
      </header>

      {/* Ayah navigator. views/surah.ejs had this between the surah meta and the
          ayah list; the port dropped it, so there was no way to jump to an ayah
          in a long surah. Same markup and same inline styling as the original. */}
      <div className="ayah-jump">
        <div className="ayah-jump-head">
          <label htmlFor="ayahNumber" id="ayahJumpLabel" className="ayah-jump-label">
            {tx('Go to ayah{part}', {
  part: (
    /* The number is a box to type in as well as what the slider shows:
       across a phone the slider moves several ayahs a pixel in a long
       surah, so landing on ayah 255 of Al-Baqara by dragging is luck. */
    <input
      id="ayahNumber"
      className="ayah-jump-input"
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      enterKeyHint="go"
      autoComplete="off"
      value={typedAyah !== null ? typedAyah : String(jumpValue)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const digits = asciiDigits(e.target.value).slice(0, 3);
        const n = Number(digits);
        if (digits && n > ayahCount) {
          // Past the last ayah: the last ayah.
          setTypedAyah(String(ayahCount));
          setJumpValue(ayahCount);
          return;
        }
        setTypedAyah(digits);
        if (n >= 1) setJumpValue(n);
      }}
      onBlur={() => setTypedAyah(null)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        e.currentTarget.blur();
        goToAyah(jumpValue, { scroll: view === 'list' });
      }}
    />
  ),
})}
          </label>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => goToAyah(jumpValue, { scroll: view === 'list' })}
          >
            <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_forward')}</span>
            {t('Go')}
          </button>
        </div>
        <input
          type="range" id="ayahRange" className="form-range" aria-labelledby="ayahJumpLabel"
          min="1" max={ayahCount}
          value={jumpValue}
          onChange={(e) => { setTypedAyah(null); setJumpValue(Number(e.target.value)); }}
        />
      </div>

      {view === 'single' ? (
        <>
          {(readingChallenges.length > 0 || sharedReadingChallenges.length > 0) && (
            <div className="ayah-reading-strip" aria-label={t('Reading challenge progress')}>
              {[
                ...readingChallenges.map((challenge) => ({ challenge, shared: false })),
                ...sharedReadingChallenges.map((challenge) => ({ challenge, shared: true })),
              ].map(({ challenge, shared }) => {
                const target = Number(challenge.dailyTarget) || 0;
                const count = Number(challenge.todayAyahs) || 0;
                const percent = target ? Math.min(100, Math.round((count / target) * 100)) : 0;
                const id = shared ? challenge.id : challenge._id;
                const name = challenge.challenge || challenge.name;
                return (
                  <div
                    className={`ayah-reading-chip${challenge.targetReached ? ' is-done' : ''}`}
                    key={`${shared ? 'shared' : 'self'}-${id}`}
                  >
                    <span className="material-symbols-rounded" aria-hidden="true">auto_stories</span>
                    <span className="ayah-reading-name">{name}</span>
                    <span className="ayah-reading-count" aria-hidden="true">{count}/{target}</span>
                    <span
                      className="ayah-reading-bar"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={target}
                      aria-valuenow={count}
                      aria-label={t('{name}: {count} of {target} ayahs today', { name, count, target })}
                    >
                      <span style={{ width: `${percent}%` }} />
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          <div ref={swipeRef} className="ayah-swipe">
          <div key={selectedAyah} className={`ayah-turn${turn ? ` is-${turn}` : ''}`}>
            {renderAyah(selectedAyah)}
          </div>

          {/* In the Qur'an's own direction whatever the app's language: the
              earlier ayah on the right, the next one on the left. */}
          <nav className="ayah-nav" aria-label={t('Ayah navigation')}>
            <button
              type="button"
              className="ayah-nav-btn"
              aria-label={t('Previous ayah')}
              title={t('Previous ayah')}
              disabled={selectedAyah <= 1}
              onClick={() => stepAyah(-1)}
            >
              <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_back')}</span>
            </button>

            <Link to="/quran" className="ayah-nav-done" title={t('Back to the Qur’an page')}>
              <span className="material-symbols-rounded" aria-hidden="true">check</span>
              <span>{t('I’m done')}</span>
            </Link>

            <button
              type="button"
              className="ayah-nav-btn"
              aria-label={t('Next ayah')}
              title={t('Next ayah')}
              disabled={selectedAyah >= totalAyahs}
              onClick={() => stepAyah(1)}
            >
              <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_forward')}</span>
            </button>
          </nav>
          </div>
        </>
      ) : (
        show === 'arabic' ? (
          // Arabic only, the whole surah: one running text, as it is read,
          // each ayah closed by its number. Every ayah keeps its id, so a
          // jump and the recitation still find it.
          <div className="ayah-flow" dir="rtl" lang="ar" style={{ fontFamily: `'${data.favoriteFont}', serif` }}>
            {data.arabic.map((text, index) => {
              const ayahNo = index + 1;
              return (
                <span key={ayahNo} id={String(ayahNo)} className={`ayah-flow-ayah${playingAyah === ayahNo ? ' is-reciting' : ''}`}>
                  {text}
                  <span className="ayah-flow-end" aria-label={t('Ayah {ayahNo}', { ayahNo })}>{`\uFD3F${arabicNumber(ayahNo)}\uFD3E`}</span>
                  {' '}
                </span>
              );
            })}
          </div>
        ) : data.arabic.map((_, index) => renderAyah(index + 1))
      )}

      {/* One ayah at a time already has its own previous and next; a second
          pair for the surah under it read as the same control twice. Another
          surah is reached from the name in the bar at the top. */}
      {view !== 'single' && <nav className="surah-pager" aria-label={t('Surah navigation')}>
        {data.previousSurah ? (
          <Link
            className="surah-pager-link"
            to={`/surah/${data.previousSurah.surahNo}`}
            aria-label={t('Previous surah: {surahNo}. {surahName}', { surahNo: data.previousSurah.surahNo, surahName: data.previousSurah.surahName })}
          >
            <span className="surah-pager-direction">
              <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_back')}</span>
              <span className="surah-pager-label">{t('Previous surah')}</span>
            </span>
            <strong className="surah-pager-name">
              <span className="surah-pager-no">{data.previousSurah.surahNo}</span>
              <span className="surah-pager-title">{data.previousSurah.surahName}</span>
            </strong>
          </Link>
        ) : (
          <span className="surah-pager-link is-disabled" aria-disabled="true">
            <span className="surah-pager-direction">
              <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_back')}</span>
              <span className="surah-pager-label">{t('Previous surah')}</span>
            </span>
            <strong className="surah-pager-name">
              <span className="surah-pager-title">{t('Start of the Qur’an')}</span>
            </strong>
          </span>
        )}

        {data.nextSurah ? (
          <Link
            className="surah-pager-link is-next"
            to={`/surah/${data.nextSurah.surahNo}`}
            aria-label={t('Next surah: {surahNo}. {surahName}', { surahNo: data.nextSurah.surahNo, surahName: data.nextSurah.surahName })}
          >
            <span className="surah-pager-direction">
              <span className="surah-pager-label">{t('Next surah')}</span>
              <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_forward')}</span>
            </span>
            <strong className="surah-pager-name">
              <span className="surah-pager-no">{data.nextSurah.surahNo}</span>
              <span className="surah-pager-title">{data.nextSurah.surahName}</span>
            </strong>
          </Link>
        ) : (
          <span className="surah-pager-link is-next is-disabled" aria-disabled="true">
            <span className="surah-pager-direction">
              <span className="surah-pager-label">{t('Next surah')}</span>
              <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_forward')}</span>
            </span>
            <strong className="surah-pager-name">
              <span className="surah-pager-title">{t('End of the Qur’an')}</span>
            </strong>
          </span>
        )}
      </nav>}

      {shareAyahNo > 0 && (
        <ShareSheet {...ayahShareProps(data, shareAyahNo)} onClose={closeShare} onDone={shareDone} />
      )}

      {tafsirAyah > 0 && (
        <TafsirSheet
          surahNo={data.surahNo}
          surahName={data.surahName}
          ayahNo={tafsirAyah}
          totalAyah={totalAyahs}
          onMove={setTafsirAyah}
          onClose={closeTafsir}
        />
      )}
    </>
  );
}
