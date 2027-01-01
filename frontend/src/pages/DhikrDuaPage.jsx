import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { searchable, searchScore } from '../services/searchText';
import { createPortal } from 'react-dom';
import FormSelect from '../components/FormSelect';
import ShareSheet from '../components/ShareSheet';
import { useToast } from '../components/ToastProvider';
import { celebrate } from '../services/celebrate';
import { settings as settingsApi } from '../services/api';
import { useDuaBookmarks } from '../hooks/useDuaBookmarks';
import { canVibrate, click, keepAwake, vibrate } from '../services/haptics';
import { localDateKey } from '../utils/date';
import { DHIKR_PRESETS } from '../data/adhkar';
import {
  DUA_LANGUAGES,
  loadDuaCollection,
  preferredDuaLanguage,
  rememberDuaLanguage,
} from '../services/duaData';
import { t, tx } from '../i18n';
import { scrollToTarget } from '../utils/scrollToTarget';
import { useRememberedTab } from '../hooks/useRememberedTab';

// An offline-first dhikr counter plus a lazily loaded dua collection. Counts
// live in localStorage, keyed by the local day, so the counter needs no account
// and no network. The dua data is a generated chunk that the service worker
// keeps offline after its first open.
const STORAGE_KEY = 'hasanath-dhikr';
const DUA_PAGE_SIZE = 30;

const TABS = [
  { id: 'dhikr', label: t('Dhikr'), icon: 'repeat' },
  { id: 'duas', label: t('Duas'), icon: 'menu_book' },
  { id: 'bookmarks', label: t('Bookmarks'), icon: 'bookmark' },
];

// The source translations write the honourific as U+FDFA (ﷺ). That glyph only
// exists in Arabic faces, so in a Tamil, Malayalam or Latin sentence it paints
// as a box. Give the symbol its own face rather than altering the wording.
function DuaText({ text }) {
  if (!text || !String(text).includes('\uFDFA')) return text;
  return String(text)
    .split('\uFDFA')
    .flatMap((part, index) =>
      index === 0
        ? [part]
        : [
            <span
              className="dua-honorific"
              role="img"
              aria-label={t('peace be upon him')}
              title={t('peace be upon him')}
              key={index}
            >
              ﷺ
            </span>,
            part,
          ]
    );
}

function loadCounts() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { date: localDateKey(), counts: {}, totals: {} };
    const parsed = JSON.parse(raw);
    if (parsed.date !== localDateKey()) return { date: localDateKey(), counts: {}, totals: {} };
    return {
      date: parsed.date,
      counts: parsed.counts && typeof parsed.counts === 'object' ? parsed.counts : {},
      totals: parsed.totals && typeof parsed.totals === 'object' ? parsed.totals : {},
    };
  } catch {
    return { date: localDateKey(), counts: {}, totals: {} };
  }
}

// Where the app's own bars end, so eyes-closed mode can fill exactly the space
// between them: below the header (and any banner under it), above the tab bar,
// and beside the sidebar on wide screens. Measured from the page rather than
// from class names, so it follows the layout whatever shape it takes.
function fixedBox(x, y) {
  let el = document.elementFromPoint(x, y);
  if (el && el.closest('.dhikr-focus')) return null;
  for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    const position = getComputedStyle(el).position;
    if (position === 'fixed' || position === 'sticky') return el.getBoundingClientRect();
  }
  return null;
}

function measureChrome() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  let top = 0;
  for (let i = 0; i < 4; i += 1) {
    const box = fixedBox(w / 2, top + 2);
    if (!box || box.bottom <= top + 2 || box.height > h * 0.45) break;
    top = Math.round(box.bottom);
  }
  let bottom = 0;
  const foot = fixedBox(w / 2, h - 3);
  if (foot && foot.height < h * 0.4 && foot.top > h * 0.5) bottom = Math.round(h - foot.top);
  let left = 0;
  const side = fixedBox(3, h / 2);
  if (side && side.width < w * 0.5 && side.height > h * 0.5) left = Math.round(side.right);
  return { top, bottom, left };
}

// How the counter answers a tap. Kept on the device, like the counts.
const PREFS_KEY = 'hasanath.dhikr.prefs';
const TASBIH_ORDER = ['subhanallah', 'alhamdulillah', 'allahuakbar'];

function loadPrefs() {
  const defaults = { vibrate: true, sound: false, autoNext: false };
  try {
    return { ...defaults, ...(JSON.parse(localStorage.getItem(PREFS_KEY)) || {}) };
  } catch {
    return defaults;
  }
}

export default function DhikrDuaPage() {
  const toast = useToast();
  // A shared dua links to /dhikr?dua=<id>. Open the Duas tab directly so the
  // recipient lands on the collection rather than the counter.
  const [deepDua] = useState(() => {
    if (typeof window === 'undefined') return 0;
    return Number(new URLSearchParams(window.location.search).get('dua')) || 0;
  });
  // Opens on the tab last used; a link to a dua opens Duas.
  const [tab, setTab] = useRememberedTab('dhikr', TABS.map((x) => x.id), 'dhikr', deepDua ? 'duas' : '');
  const [presetId, setPresetId] = useState('subhanallah');
  const [state, setState] = useState(loadCounts);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [focus, setFocus] = useState(false);
  const [chrome, setChrome] = useState({ top: 0, bottom: 0, left: 0 });
  const [category, setCategory] = useState('All');
  const [query, setQuery] = useState('');
  const [duaLang, setDuaLang] = useState(preferredDuaLanguage);
  const [collection, setCollection] = useState(null);
  const [duaStatus, setDuaStatus] = useState('idle');
  const [duaReload, setDuaReload] = useState(0);
  const [duaLimit, setDuaLimit] = useState(DUA_PAGE_SIZE);
  const [shareNotice, setShareNotice] = useState({ id: 0, status: '' });
  // The reader's Quran Font preference, fetched from the same settings the
  // reader uses. Arabic here is prose, but it should wear the face they chose.
  const [arabicFont, setArabicFont] = useState('QPC-Hafs');
  const { ids: duaBookmarkIds, signedOut: duasSignedOut, isBookmarked, toggleBookmark } = useDuaBookmarks();
  const shareTimer = useRef(null);
  const deepLinkDone = useRef(false);

  const preset = DHIKR_PRESETS.find((item) => item.id === presetId) || DHIKR_PRESETS[0];

  useEffect(() => {
    let cancelled = false;
    settingsApi
      .get()
      .then((data) => {
        if (!cancelled) setArabicFont(data?.settings?.favoriteFont || 'QPC-Hafs');
      })
      .catch(() => {
        // Signed out or offline: the app's default Arabic face still renders.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Private mode or disabled storage: the counter still works for this session.
    }
  }, [state]);

  // The dua dataset is a cached dynamic import, so opening either dua tab the
  // first time is the only network cost. The chosen language is remembered,
  // which is also why the module is imported only once per session.
  useEffect(() => {
    if (tab === 'dhikr') return undefined;
    let cancelled = false;
    setDuaStatus('loading');
    loadDuaCollection(duaLang)
      .then((data) => {
        if (cancelled) return;
        setCollection(data);
        setDuaStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setDuaStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [tab, duaLang, duaReload]);

  useEffect(() => {
    setDuaLimit(DUA_PAGE_SIZE);
  }, [category, query, duaLang]);

  const count = state.counts[presetId] || 0;
  const total = state.totals[presetId] || 0;
  const todayTotal = useMemo(
    () => Object.values(state.totals).reduce((sum, value) => sum + (Number(value) || 0), 0),
    [state.totals]
  );
  const progress = preset.target > 0 ? Math.min(100, Math.round((count / preset.target) * 100)) : 0;
  const reached = preset.target > 0 && count >= preset.target;
  const arabicStyle = { fontFamily: `'${arabicFont}', serif` };

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Storage unavailable: the choices last for this visit.
    }
  }, [prefs]);

  const togglePref = (key) => setPrefs((current) => ({ ...current, [key]: !current[key] }));

  // Every count is answered so it can be felt with eyes closed: a light tap
  // for each one, two short pulses at 33 / 66 / 99 on the way to 100, and a
  // long, unmistakable pattern the moment the target is reached.
  const increment = useCallback(() => {
    const next = count + 1;
    const target = preset.target;
    const kind = target > 0 && next === target ? 'done'
      : target > 33 && next < target && next % 33 === 0 ? 'milestone'
        : 'tick';
    if (prefs.vibrate) vibrate(kind);
    if (prefs.sound) click(kind);

    setState((current) => ({
      ...current,
      counts: { ...current.counts, [presetId]: (current.counts[presetId] || 0) + 1 },
      totals: { ...current.totals, [presetId]: (current.totals[presetId] || 0) + 1 },
    }));

    // The tasbih after salah (33, 33, 34) can flow on by itself.
    const order = TASBIH_ORDER.indexOf(presetId);
    const flowsOn = prefs.autoNext && order >= 0 && order < TASBIH_ORDER.length - 1;
    if (kind === 'done' && flowsOn) {
      window.setTimeout(() => setPresetId(TASBIH_ORDER[order + 1]), 900);
    }
    // A target reached. When the tasbih flows on, the moment is the end of its last part.
    if (kind === 'done' && !flowsOn) celebrate(`dhikr:${presetId}`);
  }, [count, preset.target, presetId, prefs.vibrate, prefs.sound, prefs.autoNext]);

  // Eyes-closed mode: the whole screen counts, the screen stays awake, and in
  // the Android app the volume keys count too.
  const incrementRef = useRef(increment);
  incrementRef.current = increment;

  useEffect(() => {
    if (!focus) return undefined;
    const bridge = typeof window !== 'undefined' ? window.HasanathAndroid : null;
    const hasKeys = bridge && typeof bridge.dhikrKeys === 'function';
    keepAwake(true);
    window.__hasanathDhikr = () => incrementRef.current();

    // The page behind must not move: no scrolling while the mode is open.
    const html = document.documentElement;
    const previous = { html: html.style.overflow, body: document.body.style.overflow };
    html.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    const onResize = () => setChrome(measureChrome());
    window.addEventListener('resize', onResize);
    if (hasKeys) bridge.dhikrKeys(true);

    // The phone's Back button leaves the mode instead of the page.
    window.history.pushState({ dhikrFocus: true }, '');
    const onPop = () => setFocus(false);
    window.addEventListener('popstate', onPop);

    return () => {
      keepAwake(false);
      delete window.__hasanathDhikr;
      html.style.overflow = previous.html;
      document.body.style.overflow = previous.body;
      window.removeEventListener('resize', onResize);
      if (hasKeys) bridge.dhikrKeys(false);
      window.removeEventListener('popstate', onPop);
    };
  }, [focus]);

  const closeFocus = () => {
    if (window.history.state && window.history.state.dhikrFocus) window.history.back();
    else setFocus(false);
  };

  const reset = useCallback(() => {
    setState((current) => ({
      ...current,
      counts: { ...current.counts, [presetId]: 0 },
    }));
  }, [presetId]);

  const activeCollection = collection?.code === duaLang ? collection : null;
  const duas = activeCollection?.duas || [];
  const categories = activeCollection?.categories || [];

  // Searched once per collection, not on every keystroke: title, category,
  // Arabic (with or without its marks), transliteration, meaning, reference.
  const duaIndex = useMemo(
    () => duas.map((dua) => searchable([
      dua.title,
      dua.category,
      dua.subcategory,
      dua.arabic,
      dua.transliteration,
      dua.translation,
      dua.reference,
    ].join(' '))),
    [duas],
  );

  const filteredDuas = useMemo(() => {
    const term = query.trim();
    const pool = duas
      .map((dua, i) => ({ dua, entry: duaIndex[i] }))
      .filter(({ dua }) => category === 'All' || dua.category === category);
    if (!term) return pool.map(({ dua }) => dua);
    // Titles first: someone typing "sleep" wants the dua for sleeping before
    // every dua that happens to mention sleep.
    const inTitle = [];
    const elsewhere = [];
    for (const { dua, entry } of pool) {
      if (!searchScore(entry, term)) continue;
      (searchScore(searchable(`${dua.title} ${dua.subcategory || ''}`), term) ? inTitle : elsewhere).push(dua);
    }
    return inTitle.concat(elsewhere);
  }, [category, duas, duaIndex, query]);

  const visibleDuas = filteredDuas.slice(0, duaLimit);

  const bookmarkedDuas = useMemo(() => {
    if (!duaBookmarkIds.length) return [];
    const byId = new Map(duas.map((dua) => [dua.id, dua]));
    return duaBookmarkIds.map((id) => byId.get(id)).filter(Boolean);
  }, [duaBookmarkIds, duas]);

  useEffect(() => () => window.clearTimeout(shareTimer.current), []);

  // A shared dua links to /dhikr?dua=<id>. Clear the filters, render enough of
  // the collection to reach that id, then bring it to the middle once.
  useEffect(() => {
    if (deepLinkDone.current || !deepDua || !activeCollection) return undefined;
    const index = activeCollection.duas.findIndex((dua) => dua.id === deepDua);
    if (index === -1) {
      deepLinkDone.current = true;
      return undefined;
    }
    setCategory('All');
    setQuery('');
    setDuaLimit((current) => Math.max(current, index + 1));
    const timer = window.setTimeout(() => {
      const node = document.getElementById(`dua-${deepDua}`);
      if (node) scrollToTarget(node);
      deepLinkDone.current = true;
    }, 80);
    return () => window.clearTimeout(timer);
  }, [deepDua, activeCollection]);

  function chooseDuaLanguage(code) {
    setDuaLang(code);
    rememberDuaLanguage(code);
  }

  // Sharing opens a sheet (components/ShareSheet.jsx): a picture or text, with
  // the Arabic, transliteration, translation and source as the reader picks,
  // and the dua's own link always with it.
  const [shareItem, setShareItem] = useState(null);
  const closeShare = useCallback(() => setShareItem(null), []);
  const shareDone = useCallback((status) => {
    const id = shareItem ? shareItem.id : 0;
    setShareNotice({ id, status: status === 'saved' ? 'copied' : status });
    window.clearTimeout(shareTimer.current);
    shareTimer.current = window.setTimeout(() => setShareNotice({ id: 0, status: '' }), 1800);
    if (status === 'saved') toast(t('Picture saved. The link is copied to paste with it.'));
  }, [shareItem, toast]);

  function shareDua(dua) {
    setShareItem(dua);
  }

  function duaShareProps(dua) {
    const name = dua.title || t('Dua');
    return {
      title: name,
      heading: name,
      arabic: { text: dua.arabic || '', font: arabicFont },
      parts: [
        { id: 'transliteration', label: t('Transliteration'), text: dua.transliteration || '' },
        { id: 'translation', label: '', chip: t('Translation'), text: dua.translation || '' },
        { id: 'source', label: t('Source'), text: dua.reference || '' },
      ],
      defaults: { arabic: true, parts: ['translation', 'source'] },
      link: `${window.location.origin}/dhikr?tab=duas&dua=${dua.id}`,
      linkNote: t('The link to this dua is always included.'),
      fileName: `hasanath-dua-${dua.id}.png`,
      choiceKey: 'hasanath-share-dua',
    };
  }

  function handleBookmark(dua) {
    if (duasSignedOut) {
      toast(t('Sign in to save duas'), { kind: 'error' });
      return;
    }
    toggleBookmark(dua.id);
  }

  function renderDua(dua) {
    const bookmarked = isBookmarked(dua.id);
    const shared = shareNotice.id === dua.id ? shareNotice.status : '';
    const shareIcon = shared === 'copied' || shared === 'shared'
      ? 'check'
      : shared === 'failed' ? 'error' : 'share';

    return (
      <article className="ayah-block" key={dua.id} id={`dua-${dua.id}`}>
        <header className="favourite-head">
          <div className="favourite-heading">
            <span
              className="dhikr-dua-title dhikr-script"
              dir={activeCollection.dir}
              lang={duaLang}
            >
              <DuaText text={dua.title} />
            </span>
            {dua.subcategory && (
              <span
                className="favourite-num dhikr-script"
                dir={activeCollection.dir}
                lang={duaLang}
              >
                <DuaText text={dua.subcategory} />
              </span>
            )}
          </div>
          <div className="ayah-actions">
            <button
              type="button"
              className={`fav-btn ayah-share-btn${shared ? ` is-${shared}` : ''}`}
              title={shared === 'copied' ? t('Copied') : t('Share dua')}
              aria-label={t('Share {title}', { title: dua.title || t('dua') })}
              onClick={() => shareDua(dua)}
            >
              <span className="material-symbols-rounded">{shareIcon}</span>
            </button>
            <button
              type="button"
              className={`fav-btn bookmark-btn${bookmarked ? ' is-active' : ''}`}
              aria-pressed={bookmarked}
              title={bookmarked ? t('Remove bookmark') : t('Bookmark this dua')}
              aria-label={bookmarked ? t('Remove bookmark') : t('Bookmark this dua')}
              onClick={() => handleBookmark(dua)}
            >
              <span className="material-symbols-rounded">{bookmarked ? 'bookmark' : 'bookmark_border'}</span>
            </button>
          </div>
        </header>

        <p className="ayah-arabic-text dhikr-dua-arabic" dir="rtl" lang="ar" style={arabicStyle}>
          {dua.arabic}
        </p>
        {dua.transliteration && (
          <p className="dhikr-dua-transliteration">{dua.transliteration}</p>
        )}

        <div className="ayah-translation">
          <p className="ayah-translation-label">{t('Translation')}</p>
          <p
            className="ayah-translation-text dhikr-script"
            dir={activeCollection.dir}
            lang={duaLang}
          >
            <DuaText text={dua.translation} />
          </p>
        </div>

        {dua.reference && (
          <p className="dhikr-dua-source">
            {tx('Source: {part}', {
  part: <span className="dhikr-script" dir={activeCollection.dir} lang={duaLang}>
              <DuaText text={dua.reference} />
            </span>,
})}
          </p>
        )}
      </article>
    );
  }

  return (
    <>
      <div className="page-header">
        <h1>{t('Dhikr & Dua')}</h1>
        <p>{t('Remember Allah and keep a gentle daily rhythm')}</p>
      </div>

      <div className="quran-tabs" role="tablist" aria-label={t('Dhikr and Dua')}>
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`quran-tab${tab === item.id ? ' is-active' : ''}`}
            onClick={() => setTab(item.id)}
          >
            <span className="material-symbols-rounded">{item.icon}</span>
            {item.label}
            {item.id === 'bookmarks' && duaBookmarkIds.length > 0 && (
              <span className="quran-tab-count">{duaBookmarkIds.length}</span>
            )}
          </button>
        ))}
      </div>

      {tab === 'dhikr' ? (
        <div className="container1 dhikr-panel">
          <div className="card-header">
            <h3>{t('Daily dhikr')}</h3>
            <span className="badge badge-primary">{tx('{todayTotal} today', {
  todayTotal: todayTotal,
})}</span>
          </div>

          <FormSelect
            id="dhikr-preset"
            label={t('Dhikr')}
            value={presetId}
            options={DHIKR_PRESETS.map((item) => ({
              value: item.id,
              label: `${item.label}${item.target ? ` · ${item.target}×` : ''}`,
            }))}
            onChange={setPresetId}
          />

          <div className="dhikr-stage">
            {preset.arabic && (
              <p className="ayah-arabic-text dhikr-arabic" dir="rtl" lang="ar" style={arabicStyle}>
                {preset.arabic}
              </p>
            )}
            {preset.transliteration && <p className="dhikr-transliteration">{preset.transliteration}</p>}
            {preset.meaning && <p className="dhikr-meaning">{preset.meaning}</p>}

            <button
              type="button"
              className="dhikr-tap"
              onClick={increment}
              aria-label={t('Count {label}. Currently {count}.', { label: preset.label, count })}
            >
              <span className="dhikr-tap-count">{count}</span>
              <span className="dhikr-tap-label">{t('Tap to count')}</span>
            </button>

            <p className="dhikr-progress" aria-live="polite">
              {preset.target > 0 ? t('{min} of {target}', { min: Math.min(count, preset.target), target: preset.target }) : t('Free count')}
              {reached && (
                <span className="dhikr-reached">
                  <span className="material-symbols-rounded" aria-hidden="true">check_circle</span>
                  {t('Target reached')}
                </span>
              )}
            </p>

            {preset.target > 0 && (
              <div
                className="dhikr-bar"
                role="progressbar"
                aria-valuemin="0"
                aria-valuemax={preset.target}
                aria-valuenow={Math.min(count, preset.target)}
                aria-label={t('{label} progress', { label: preset.label })}
              >
                <span style={{ width: `${progress}%` }} />
              </div>
            )}

            <div className="dhikr-actions">
              <button type="button" className="btn btn-outline btn-sm" onClick={reset} disabled={count === 0}>
                <span className="material-symbols-rounded" aria-hidden="true">refresh</span>
                {t('Reset count')}
              </button>
              {total > 0 && <span className="dhikr-total">{tx('{total} counted today', {
  total: total,
})}</span>}
            </div>

            <div className="dhikr-feel">
              <button type="button" className="btn btn-primary dhikr-focus-open" onClick={() => { setChrome(measureChrome()); setFocus(true); }}>
                <span className="material-symbols-rounded" aria-hidden="true">nightlight</span>
                {t('Eyes-closed mode')}
              </button>
              <p className="dhikr-feel-hint">
                {t('Tap anywhere to count. You will feel each count, and a long vibration when you reach the target.')}
              </p>
              <div className="dhikr-opts" role="group" aria-label={t('Counter feedback')}>
                {canVibrate() && (
                  <button type="button" className="dhikr-opt" aria-pressed={prefs.vibrate} onClick={() => togglePref('vibrate')}>
                    <span className="material-symbols-rounded" aria-hidden="true">vibration</span>
                    {t('Vibration')}
                  </button>
                )}
                <button type="button" className="dhikr-opt" aria-pressed={prefs.sound} onClick={() => togglePref('sound')}>
                  <span className="material-symbols-rounded" aria-hidden="true">volume_up</span>
                  {t('Sound')}
                </button>
                <button type="button" className="dhikr-opt" aria-pressed={prefs.autoNext} onClick={() => togglePref('autoNext')}>
                  <span className="material-symbols-rounded" aria-hidden="true">skip_next</span>
                  {t('Auto next (33 · 33 · 34)')}
                </button>
              </div>
            </div>
          </div>

          {focus && createPortal(
            <div
              className="dhikr-focus"
              role="dialog"
              aria-modal="true"
              aria-label={t('Counting {label}', { label: preset.label })}
              style={{ top: chrome.top, bottom: chrome.bottom, left: chrome.left }}
            >
              <button
                type="button"
                className="dhikr-focus-surface"
                onPointerDown={(event) => { event.preventDefault(); increment(); }}
                onKeyDown={(event) => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); increment(); } }}
                aria-label={t('Count {label}. Currently {count}.', { label: preset.label, count })}
                autoFocus
              >
                <span className="dhikr-focus-name">{preset.label}</span>
                <span className="dhikr-focus-count">{count}</span>
                <span className="dhikr-focus-target">
                  {preset.target > 0 ? (reached ? t('Target reached') : t('of {target}', { target: preset.target })) : t('Free count')}
                </span>
                <span className="dhikr-focus-hint">{tx('Tap anywhere{t}', {
  t: typeof window !== 'undefined' && window.HasanathAndroid && typeof window.HasanathAndroid.dhikrKeys === 'function' ? t(', or press a volume key') : '',
})}</span>
              </button>
              <button type="button" className="dhikr-focus-close" onClick={closeFocus}>
                <span className="material-symbols-rounded" aria-hidden="true">check</span>
                {t('Done')}
              </button>
            </div>,
            document.body
          )}
        </div>
      ) : tab === 'duas' ? (
        <>
          {/* Both rails mirror the hadith reader: a small pinned label and a
              horizontally scrolling chip row, so the collection filters read
              exactly like the other reading screens. */}
          <div className="hadith-langs" role="group" aria-label={t('Dua translation language')}>
            <span className="hadith-langs-label">{t('Translation')}</span>
            <div className="hadith-sections-chips">
              {DUA_LANGUAGES.map((item) => (
                <button
                  key={item.code}
                  type="button"
                  lang={item.code}
                  className={`hadith-chip hadith-lang-chip dhikr-script${duaLang === item.code ? ' is-active' : ''}`}
                  aria-pressed={duaLang === item.code}
                  onClick={() => chooseDuaLanguage(item.code)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {activeCollection && (
            <div className="hadith-langs">
              <span className="hadith-langs-label">{t('Category')}</span>
              <div className="hadith-sections-chips">
                {[{ id: 'All', label: t('All') }, ...categories].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    lang={item.id === 'All' ? undefined : duaLang}
                    className={`hadith-chip dhikr-script${category === item.id ? ' is-active' : ''}`}
                    aria-pressed={category === item.id}
                    onClick={() => setCategory(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {duaStatus === 'error' ? (
            <div className="dhikr-status">
              <p className="post-empty">
                {t('Could not load the duas. Connect once and try again; the collection is saved for offline reading afterwards.')}
              </p>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setDuaReload((value) => value + 1)}
              >
                <span className="material-symbols-rounded" aria-hidden="true">refresh</span>
                {t('Try again')}
              </button>
            </div>
          ) : !activeCollection ? (
            <p className="post-empty">{t('Loading duas…')}</p>
          ) : (
            <>
              <form className="friend-search dhikr-search" role="search" onSubmit={(event) => event.preventDefault()}>
                <input
                  className="form-control"
                  type="search"
                  placeholder={t('Search duas')}
                  aria-label={t('Search duas')}
                  value={query}
                  autoComplete="off"
                  onChange={(event) => setQuery(event.target.value)}
                />
              </form>

              <p className="dhikr-count">
                {filteredDuas.length === duas.length
                  ? t('{count} duas', { count: duas.length })
                  : t('{count} of {count2} duas', { count: filteredDuas.length, count2: duas.length })}
              </p>

              {filteredDuas.length === 0 ? (
                <p className="post-empty">{t('No duas match.')}</p>
              ) : (
                <>
                  <div className="dhikr-duas">
                    {visibleDuas.map(renderDua)}
                  </div>

                  {filteredDuas.length > duaLimit && (
                    <div className="dhikr-more">
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => setDuaLimit((value) => value + DUA_PAGE_SIZE)}
                      >
                        <span className="material-symbols-rounded" aria-hidden="true">expand_more</span>
                        {tx('Show more ({count} left)', {
  count: filteredDuas.length - duaLimit,
})}
                      </button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </>
      ) : (
        <>
          {duasSignedOut ? (
            <div className="gate-notice">
              <span className="gate-icon material-symbols-rounded" aria-hidden="true">lock</span>
              <div className="gate-body">
                <h2 className="gate-title">{t('Sign in to save duas')}</h2>
                <p className="gate-text">
                  {tx('Bookmarks are tied to your account, so they follow you across devices. {link} or {link2} to start saving.', {
  link: <a href="/login">{t('Sign in')}</a>,
  link2: <a href="/register">{t('create an account')}</a>,
})}
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="card-header bookmarks-head">
                <h3>{t('Bookmarked Duas')}</h3>
                <span className="badge badge-primary">{bookmarkedDuas.length}</span>
              </div>

              {duaStatus === 'error' ? (
                <div className="dhikr-status">
                  <p className="post-empty">
                    {t('Could not load the duas. Connect once and try again; the collection is saved for offline reading afterwards.')}
                  </p>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setDuaReload((value) => value + 1)}
                  >
                    <span className="material-symbols-rounded" aria-hidden="true">refresh</span>
                    {t('Try again')}
                  </button>
                </div>
              ) : !activeCollection ? (
                <p className="post-empty">{t('Loading duas…')}</p>
              ) : bookmarkedDuas.length === 0 ? (
                <p className="post-empty">{t('No bookmarks yet. Tap the bookmark beside any dua while reading.')}</p>
              ) : (
                <div className="dhikr-duas">{bookmarkedDuas.map(renderDua)}</div>
              )}
            </>
          )}
        </>
      )}

      {shareItem && <ShareSheet {...duaShareProps(shareItem)} onClose={closeShare} onDone={shareDone} />}
    </>
  );
}
