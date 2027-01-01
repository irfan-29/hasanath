import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { api, settings as settingsApi } from '../services/api';
import { useSession } from '../hooks/useSession.jsx';
import { useToast, useErrorToast } from '../components/ToastProvider';
import Loader from '../components/Loader';
import LocationPicker from '../components/LocationPicker';
import PhoneNotifications from '../components/PhoneNotifications';
import PostNotificationsPanel from '../components/settings/PostNotificationsPanel';
import ChallengeReminderPanel from '../components/settings/ChallengeReminderPanel';
import FooterOrderPanel from '../components/settings/FooterOrderPanel';
import DownloadsPanel from '../components/settings/DownloadsPanel';
import { editions as tafsirEditions, chosenTafsir, chooseTafsir, sortEditions, labelOf, knownEdition } from '../services/tafsir';
import { afterAyah, setAfterAyah } from '../services/ayahAudio';
import SalahPanel from '../components/settings/SalahPanel';
import StoragePanel from '../components/settings/StoragePanel';
import LanguagePanel from '../components/settings/LanguagePanel';
import * as deviceData from '../services/device';
import { downloadTranslation, removeTranslation, translationJob, parseEditionValue, displayAuthor } from '../services/offline/downloads';
import { useDownloads, percentOf } from '../hooks/useDownloads';
import { applyTypography } from '../services/typography';
import { SETTINGS_SECTIONS, LANGUAGE_LISTED } from '../services/settingsSections';
import useDropdownPlacement from '../hooks/useDropdownPlacement';
import { useIsPhone } from '../hooks/useIsPhone';
import PickerSheet from '../components/PickerSheet';
import { t, chosenLanguage, dirIcon, tx } from '../i18n';

const TG_ERRORS = {
  'bot-not-configured': t('Notifications are off: the app\'s Telegram bot isn\'t configured on the server yet.'),
  'no-code': t('That code has expired. Get a new one and try again.'),
  'no-messages': t('The bot has not seen a message from you yet. Send it the code, then press Connect.'),
  'unknown': t('Could not connect that chat. Try again.'),
  'missing-chat': t('Connect your Telegram chat first.'),
  'send-failed': t('Telegram did not accept that message.'),
  'no-location': t('Choose your location on the Salah Timings page first.'),
};

// App Font choices: the current face kept as default plus five widely used
// Google faces whose stacks are defined once in styles.css keyed off
// html[data-app-font=...]. The ids here and in App.jsx must stay in step.
const APP_FONTS = [
  { value: 'default', label: t('Default · Plus Jakarta Sans (current)') },
  { value: 'inter', label: 'Inter' },
  { value: 'roboto', label: 'Roboto' },
  { value: 'poppins', label: 'Poppins' },
  { value: 'nunito', label: 'Nunito' },
  { value: 'lora', label: 'Lora' },
];

// Accent palettes. The ids and colour stops mirror the html[data-accent]
// blocks in styles.css; these values only paint the swatch. Each swatch is
// split diagonally - the accent gradient on one half, that palette's chrome
// on the other - so the ring shows both tones. The label is just the colour
// name; the chrome half is visible in the ring itself.
const APP_ACCENTS = [
  { value: 'green', label: t('Emerald'), from: '#0f766e', to: '#2dd4bf', chrome: '#092b27' },
  { value: 'blue', label: t('Blue'), from: '#2563eb', to: '#60a5fa', chrome: '#05080f' },
  { value: 'violet', label: t('Violet'), from: '#7c3aed', to: '#a78bfa', chrome: '#08050f' },
  { value: 'gold', label: t('Gold'), from: '#b45309', to: '#fbbf24', chrome: '#171006' },
  { value: 'rose', label: t('Rose'), from: '#be123c', to: '#fb7185', chrome: '#12050a' },
  { value: 'ocean', label: t('Ocean'), from: '#0e7490', to: '#22d3ee', chrome: '#041016' },
];

// Hijri date adjustment: how far the app's Hijri date should move to agree
// with the reader's local sighting. The prayer times themselves never move -
// only the Hijri label on them. Values are whole days and match the server's
// -2...+2 range in api/services/userData.js.
const HIJRI_ADJUSTMENTS = [
  { value: -2, label: t('Two Days Ago') },
  { value: -1, label: t('One Day Ago') },
  { value: 0, label: t('None') },
  { value: 1, label: t('One Day Ahead') },
  { value: 2, label: t('Two Days Ahead') },
];

// The settings index: four headings, each opening its own page. The labels,
// icons and hints live in services/settingsSections.js so the mobile top bar
// can name the open section from the same list.

// The heading list shared by the Settings index and each section page's
// "Other settings" footer. Every row is a link, so the browser handles the
// history and a phone gets its usual back gesture for free.
// `children` are extra rows for the same list, drawn after the sections, so
// they share its spacing.
function SettingsLinks({ entries, children = null }) {
  return (
    <div className="settings-nav">
      {entries.map((entry) => (
        <Link key={entry.id} to={`/settings/${entry.id}`} className="settings-nav-row">
          <span className="settings-nav-icon material-symbols-rounded" aria-hidden="true">{entry.icon}</span>
          <span className="settings-nav-text">
            <span className="settings-nav-label">{entry.label}</span>
            <span className="settings-nav-hint">{entry.hint}</span>
          </span>
          <span className="settings-nav-chevron material-symbols-rounded" aria-hidden="true">{dirIcon('chevron_right')}</span>
        </Link>
      ))}
      {children}
    </div>
  );
}

// Native-script names shown at the right of edition rows so a language is
// recognisable even if the English label is not. Keys match the Quran API
// `language` field exactly.
const LANGUAGE_PREVIEW = {
  Achinese: 'Bahsa Acèh',
  Afar: 'Qafaraf',
  Afrikaans: 'Afrikaans',
  Albanian: 'Shqip',
  Amharic: 'አማርኛ',
  Arabic: 'العربية',
  Assamese: 'অসমীয়া',
  Azerbaijani: 'Azərbaycan',
  Bambara: 'Bamanankan',
  Bengali: 'বাংলা',
  Berber: 'Tamaziɣt',
  Bosnian: 'Bosanski',
  Bulgarian: 'Български',
  Burmese: 'မြန်မာ',
  Catalan: 'Català',
  Chichewa: 'Chichewa',
  'Chinese(simplified)': '简体中文',
  'Chinese(traditional)': '繁體中文',
  Croatian: 'Hrvatski',
  Czech: 'Čeština',
  Dagbani: 'Dagbanli',
  Danish: 'Dansk',
  Dari: 'دری',
  Divehi: 'ދިވެހި',
  Dutch: 'Nederlands',
  English: 'English',
  Esperanto: 'Esperanto',
  Filipino: 'Filipino',
  Finnish: 'Suomi',
  French: 'Français',
  Fulah: 'Pulaar',
  Ganda: 'Luganda',
  German: 'Deutsch',
  Gujarati: 'ગુજરાતી',
  Hausa: 'Hausa',
  Hebrew: 'עברית',
  Hindi: 'हिन्दी',
  Hungarian: 'Magyar',
  Indonesian: 'Bahasa Indonesia',
  Iranun: 'Iranun',
  Italian: 'Italiano',
  Japanese: '日本語',
  Javanese: 'Basa Jawa',
  Kannada: 'ಕನ್ನಡ',
  Kazakh: 'Қазақша',
  Kendayan: 'Kendayan',
  Khmer: 'ខ្មែរ',
  Kinyarwanda: 'Ikinyarwanda',
  Kirghiz: 'Кыргызча',
  Korean: '한국어',
  Kurdish: 'کوردی',
  Kurmanji: 'Kurmancî',
  Latin: 'Latina',
  Lingala: 'Lingála',
  Luyia: 'Luhya',
  Macedonian: 'Македонски',
  Malay: 'Bahasa Melayu',
  Malayalam: 'മലയാളം',
  Maltese: 'Malti',
  Maranao: 'Meranaw',
  Marathi: 'मराठी',
  Nepali: 'नेपाली',
  Norwegian: 'Norsk',
  Oromo: 'Afaan Oromoo',
  Panjabi: 'ਪੰਜਾਬੀ',
  Persian: 'فارسی',
  Polish: 'Polski',
  Portuguese: 'Português',
  Pushto: 'پښتو',
  Romanian: 'Română',
  Rundi: 'Ikirundi',
  Russian: 'Русский',
  Serbian: 'Српски',
  Shona: 'ChiShona',
  Sindhi: 'سنڌي',
  Sinhala: 'සිංහල',
  Slovak: 'Slovenčina',
  Somali: 'Soomaali',
  Sotho: 'Sesotho',
  Spanish: 'Español',
  Swahili: 'Kiswahili',
  Swedish: 'Svenska',
  Tajik: 'Тоҷикӣ',
  Tamil: 'தமிழ்',
  Tatar: 'Татарча',
  Telugu: 'తెలుగు',
  Thai: 'ไทย',
  Turkish: 'Türkçe',
  Twi: 'Twi',
  Uighur: 'ئۇيغۇرچە',
  Ukrainian: 'Українська',
  Urdu: 'اردو',
  Uzbek: 'Oʻzbekcha',
  Vietnamese: 'Tiếng Việt',
  Xhosa: 'isiXhosa',
  Yau: 'Yau',
  Yoruba: 'Yorùbá',
  Zulu: 'isiZulu',
};

const RTL_LANGUAGES = new Set([
  'Arabic', 'Dari', 'Divehi', 'Hebrew', 'Kurdish', 'Persian', 'Pushto', 'Sindhi', 'Uighur', 'Urdu',
]);

// Text-size picker with a live sample, one row for each kind of type the app
// shows: the interface, the Arabic ayah and the translated text. Dragging only
// moves the sample - the page keeps its saved size until Set is pressed, which
// is the behaviour the reader asked for.
const SIZE_MIN = 80;
const SIZE_MAX = 150;
const SIZE_STEP = 5;

function SizeControl({ label, value, hint, saving, onCommit, preview, kind = 'app', fontFamily }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => {
    // Keep the draft in step with the stored value after externally driven
    // changes (a failed save reverts here).
    setDraft(value);
  }, [value]);

  const commit = useCallback(async () => {
    if (saving || draft === value) return;
    const ok = await onCommit(draft);
    if (!ok) setDraft(value); // Save failed: the label rolls back to the saved size.
  }, [draft, value, saving, onCommit]);

  const id = `size-${label.replace(/\s+/g, '-').toLowerCase()}`;
  // The sample is live while the thumb moves: it is drawn at the draft size
  // relative to the saved one, so "130%" looks 30% bigger whether the saved
  // size is 100 or 120. The rest of the page waits for Set.
  const ratio = draft / Math.max(1, Number(value));
  const base = kind === 'arabic'
    ? '1.5rem * var(--quran-font-scale, 1)'
    : kind === 'translation'
      ? '1rem * var(--translation-font-scale, 1)'
      : '1rem';
  return (
    <div className="settings-size">
      <div className="settings-size-head">
        <label className="settings-size-label" htmlFor={id}>{label}</label>
        <span className="settings-size-value">{draft}%</span>
      </div>
      {hint && <p className="settings-size-hint">{hint}</p>}
      <input
        type="range" id={id} className="form-range"
        min={SIZE_MIN} max={SIZE_MAX} step={SIZE_STEP} value={draft}
        aria-label={label}
        onChange={(e) => setDraft(Number(e.target.value))}
      />
      <div
        className={`settings-size-preview settings-size-preview--${kind}`}
        style={{
          fontSize: `calc(${base} * ${ratio})`,
          fontFamily: fontFamily || undefined,
        }}
        dir={kind === 'arabic' ? 'rtl' : undefined}
        lang={kind === 'arabic' ? 'ar' : undefined}
      >
        {preview}
      </div>
      <div className="settings-size-foot">
        <button type="button" className="btn btn-primary btn-sm"
                disabled={saving || draft === value}
                onClick={commit}>
          <span className="material-symbols-rounded" aria-hidden="true">check</span>
          {t('Set')}
        </button>
      </div>
    </div>
  );
}

// One funnel for every setting row. A save that worked and a save that did
// not are both said in a popup, over whichever row was tapped: the failure
// used to be a strip at the top of the section, out of sight from a row
// further down (and behind the shade, in a page's own settings sheet).
function useSection() {
  const [state, setState] = useState({ saving: false });
  const toast = useToast();
  const save = useCallback(async (patch) => {
    setState({ saving: true });
    try {
      await api.post('/settings', patch);
      setState({ saving: false });
      // A page's own settings sheet (components/PageSettings) listens, so the
      // page reloads only when something was actually changed.
      window.dispatchEvent(new Event('hasanath:settings-saved'));
      // One funnel serves every setting row; the confirmation is the same
      // whichever switch the visitor just threw.
      toast(t('Settings updated'));
      return true;
    } catch (err) {
      setState({ saving: false });
      // The server's own words when it sent a sentence; a bare code
      // ("unknown-reciter") says nothing to a reader.
      const words = err && typeof err.message === 'string' && /\s/.test(err.message.trim()) ? err.message : '';
      toast(words || t('Could not save.'), { kind: 'error' });
      return false;
    }
  }, [toast]);
  return { ...state, save };
}

// One open menu at a time. A pointerdown outside closes the menu before the
// next trigger's click runs, so two dropdowns can never be open together and
// tapping anywhere else on the page dismisses the open one.
function useCloseOutside(open, setOpen) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => {
      if (!ref.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open, setOpen]);
  return ref;
}

// The Qur'an reader's own choices kept on this device: which tafsir opens
// from an ayah, and what happens when an ayah's recitation ends.
function ReaderChoices() {
  const [list, setList] = useState([]);
  const [tafsir, setTafsir] = useState(chosenTafsir);
  const [after, setAfter] = useState(afterAyah);
  useEffect(() => {
    tafsirEditions().then((all) => setList(sortEditions(all))).catch(() => {});
  }, []);
  const current = knownEdition(tafsir);
  // In the phone sheet: grouped by language, the name over its scholar.
  const options = (list.length ? list : [current].filter(Boolean)).map((e) => ({
    value: e.slug, label: labelOf(e), short: e.name, detail: e.author, group: e.language,
  }));
  return (
    <>
      <SelectRow label={t('Tafsir')}
        hint={tx('Opens from the {icon} button on each ayah. To read it offline, download it in {link}.', {
          icon: <span className="material-symbols-rounded settings-inline-icon" aria-hidden="true">menu_book</span>,
          link: <Link to="/settings/downloads">{t('Downloads')}</Link>,
        })}
        value={tafsir}
        options={options}
        onChange={(value) => { chooseTafsir(value); setTafsir(value); }}
        renderLabel={(v) => labelOf(knownEdition(v)) || t('Choose…')} />

      <SelectRow label={t('After an ayah is recited')}
        hint={t('For the play button on each ayah.')}
        value={after}
        options={[
          { value: 'view', label: t('Go on in the list, stop in one-ayah view') },
          { value: 'always', label: t('Always go on to the next ayah') },
          { value: 'never', label: t('Always stop after the ayah') },
        ]}
        onChange={(value) => { setAfterAyah(value); setAfter(value); }} />
    </>
  );
}

// One setting chosen from a list, as a row: its name in bold, the current
// choice in grey under it, and a chevron. Rows that follow each other join
// into one panel with thin lines between them (the tafsir sheet's look). On a
// phone the choices open as a sheet from the bottom; on a wider screen as a
// menu under the row.
function SelectRow({ label, hint, value, options, onChange, renderLabel, renderOption }) {
  const [open, setOpen] = useState(false);
  const phone = useIsPhone();
  const rootRef = useCloseOutside(open && !phone, setOpen);
  const placement = useDropdownPlacement(open && !phone, rootRef);
  const selected = options.find((opt) => String(opt.value) === String(value));
  const close = useCallback(() => setOpen(false), []);
  return (
    <div className="custom-select-wrapper settings-pick" ref={rootRef}>
      <button
        type="button"
        className={`settings-pick-row${open ? ' is-open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
      >
        <span className="settings-pick-text">
          {label && <strong className="settings-pick-label">{label}</strong>}
          <span className="settings-pick-value">{renderLabel ? renderLabel(value) : (selected?.label || value || t('Choose…'))}</span>
        </span>
        <span className="material-symbols-rounded settings-pick-chevron" aria-hidden="true">{phone ? dirIcon('chevron_right') : 'expand_more'}</span>
      </button>
      {/* Under the row, not in it: a hint can hold a link. */}
      {hint && <p className="settings-pick-hint">{hint}</p>}
      {open && phone && (
        <PickerSheet
          title={label || t('Choose…')}
          options={options}
          value={value}
          onPick={onChange}
          onClose={close}
          renderOption={renderOption ? (opt, isSelected) => (
            <span className="sheet-option-text">{renderOption(opt, isSelected)}</span>
          ) : undefined}
        />
      )}
      {/* Opened with an inline display, matching views/settings.ejs. The base
          .custom-dropdown-menu rule is display:none and there is no .show rule,
          so adding a class here would leave it permanently closed. */}
      {open && !phone && (
        <div
          className={`custom-dropdown-menu${placement.up ? ' is-up' : ''}`}
          style={{
            display: 'block',
            maxHeight: placement.maxHeight,
            overflowY: 'auto',
            ...(placement.up ? { bottom: placement.bottom } : null),
          }}
          role="listbox"
        >
          <div className="options-list">
            {options.map((opt) => {
              const isSelected = String(opt.value) === String(value);
              return (
                <div key={opt.value}
                     className={`option-item-custom${isSelected ? ' is-selected' : ''}`}
                     role="option" aria-selected={isSelected}
                     onClick={() => { onChange(opt.value); setOpen(false); }}>
                  {renderOption ? renderOption(opt, isSelected) : <span>{opt.label}</span>}
                  {isSelected && <span className="material-symbols-rounded" aria-hidden="true">check</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// The Android app's version, and a way to its Play Store page. Google Play
// installs updates by itself; the button is for anyone who wants to check now.
// Renders nothing on the website, or in an app too old to report its version.
function AndroidAppVersion() {
  const bridge = typeof window !== 'undefined' ? window.HasanathAndroid : null;
  let version = '';
  try { version = bridge && typeof bridge.appVersion === 'function' ? String(bridge.appVersion() || '') : ''; } catch { version = ''; }
  if (!version) return null;
  return (
    <div className="settings-app-version">
      <span>{tx('Hasanath for Android {version}', {
  version: version,
})}</span>
      {typeof bridge.checkForUpdates === 'function' && (
        <button type="button" className="btn btn-outline btn-sm" onClick={() => bridge.checkForUpdates()}>
          {t('Check for updates')}
        </button>
      )}
    </div>
  );
}

// `embedded`: drawn inside a page's own settings sheet (components/PageSettings)
// instead of as the Settings page. Then `section` names the part to show,
// there is no page heading, and `only` can narrow Preferences to the rows that
// page uses (prayer times, the calendar, masjids).
export default function SettingsPage({ embedded = false, section: embeddedSection = '', only = null } = {}) {
  // setTheme keeps the shell's boot metadata in step with the choice, and writes
  // the value the pre-paint script reads; refresh re-reads the rest of the meta
  // (default home) so a save does not need a page reload.
  const { isLoggedIn, setTheme, setAccent, setGlass, refresh, footerOrder, setFooterOrder } = useSession();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const theme = useSection();
  const params = useParams();
  const section = embedded ? embeddedSection : params.section;
  const shows = (key) => !only || only.includes(key);
  // No :section in the URL means the index list; an unknown one falls back to
  // the index too, so a stale bookmark never shows a blank page.
  // "Storage and sync" exists only where the app can keep data on the phone.
  const sections = SETTINGS_SECTIONS.filter((entry) => (entry.id !== 'storage' || deviceData.available())
    && (entry.id !== 'language' || LANGUAGE_LISTED || chosenLanguage() !== 'en'));
  // A section can be opened by its address even when it is not listed.
  const known = SETTINGS_SECTIONS.filter((entry) => entry.id !== 'storage' || deviceData.available());
  const sectionEntry = known.find((entry) => entry.id === section) || null;

  const [editions, setEditions] = useState([]);
  // Translations downloading to the phone, for the progress on their pills.
  const downloadJobs = useDownloads();
  const [editionSearch, setEditionSearch] = useState('');
  const [primary, setPrimary] = useState('');
  const [tg, setTg] = useState(null);
  // Telegram: a code that could not be sent or a chat that would not connect
  // is a popup too.
  const setTgError = useErrorToast();
  const [setupCode, setSetupCode] = useState('');
  const [busy, setBusy] = useState('');
  const [editionPreviews, setEditionPreviews] = useState({});
  // Mirror of editionPreviews for the loader loop below: it asks for the rows
  // that are not in here yet, and state alone would be a stale snapshot by the
  // time a later chunk comes back.
  const editionPreviewsRef = useRef({});

  useEffect(() => {
    let cancelled = false;
    settingsApi.get()
      .then((payload) => {
        if (cancelled) return;
        setData(payload);
        setEditions(payload.settings.favoriteEdition || []);
        setPrimary(payload.settings.primaryTranslation || '');
        setTg({
          enabled: payload.telegram.prefs.enabled,
          events: { ...payload.telegram.prefs.events },
          times: { ...payload.telegram.prefs.times },
        });
      })
      .catch((err) => { if (!cancelled) setLoadError(t('Could not load your settings.')); });
    return () => { cancelled = true; };
  }, []);

  // The shell applies the theme at boot from /api/app/meta, so this is a
  // fallback for the case where that request failed and this page is the only
  // place that knows the stored value. It goes through setTheme rather than
  // setting the attribute directly, so the pre-paint storage key stays in step.
  useEffect(() => {
    if (data && data.settings.theme) setTheme(data.settings.theme);
  }, [data, setTheme]);

  // Editions stay off the settings payload (~32KB). The full language list is
  // loaded the first time the dropdown opens so every language is visible,
  // then filtered locally as the user types.
  const [editionOpen, setEditionOpen] = useState(false);
  const [editionGroups, setEditionGroups] = useState(null);
  const [editionLoading, setEditionLoading] = useState(false);
  // On a phone the list opens as a sheet from the bottom, which closes
  // itself; on a wider screen as a menu under the field.
  const phone = useIsPhone();
  const editionRef = useCloseOutside(editionOpen && !phone, setEditionOpen);
  const closeEditions = useCallback(() => setEditionOpen(false), []);
  // The picker's menu is absolutely positioned, so it does not add to the
  // page height. It has to stop above the fixed tab bar / audio dock, or its
  // last rows (and the search field, when flipped) sit under the chrome.
  const editionMenu = useDropdownPlacement(editionOpen && !phone, editionRef, 350);

  useEffect(() => {
    if (!editionOpen || editionGroups) return undefined;
    let cancelled = false;
    setEditionLoading(true);
    api.get('/editions')
      .then((result) => {
        if (cancelled) return;
        // Previews memoised on the server ride along with the list, so a
        // second visit to the picker needs no preview requests at all.
        if (result.previews) mergeEditionPreviews(result.previews);
        setEditionGroups(result.groups || {});
      })
      .catch(() => {
        if (!cancelled) setEditionGroups({});
      })
      .finally(() => {
        if (!cancelled) setEditionLoading(false);
      });
    return () => { cancelled = true };
  }, [editionOpen, editionGroups]);


  // Search is deliberately forgiving about spacing, accents and punctuation:
  // "Abdul Hameed" finds "Abdulhameed", and "Qur'an" finds "Quran". A short
  // query only matches the start of a word, so "tam" means Tamil rather than
  // every author whose name happens to contain those letters.
  const foldEditionSearch = (value) => String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

  function editionMatches(query, value) {
    const q = foldEditionSearch(query);
    if (!q) return true;
    const hay = foldEditionSearch(value);
    if (!hay) return false;
    const qCompact = q.replace(/\s+/g, '');
    if (hay === q) return true;
    if (hay.split(' ').some((word) => word.startsWith(qCompact))) return true;
    // Longer queries may match inside a run-together word ("hameed" inside
    // "Abdulhameed"); short ones must start a word to stay precise.
    return qCompact.length >= 4 && hay.replace(/\s+/g, '').includes(qCompact);
  }

  // Previews load behind the list rather than in front of it: the rows draw as
  // soon as /editions answers, then each chunk of first-ayah text slots in as
  // it arrives. The request is one batched server call per chunk instead of one
  // browser call per edition to jsdelivr.
  const visibleEditionGroups = useMemo(() => {
    if (!editionGroups) return [];
    const q = editionSearch.trim();
    const qFold = foldEditionSearch(q);
    const qCompact = qFold.replace(/\s+/g, '');
    return Object.keys(editionGroups).map((lang) => {
      const rows = editionGroups[lang] || [];
      if (!q) return { lang, rows, score: 0 };
      const langFold = foldEditionSearch(lang);
      const preview = LANGUAGE_PREVIEW[lang] || '';
      // The native-script name is a visual aid, not a search field: only let
      // it answer a query of four or more letters, so "tam" does not pull in
      // Berber's "Tamaziɣt" alongside Tamil.
      const langHit = editionMatches(q, lang)
        || (qCompact.length >= 4 && editionMatches(q, preview));
      const filtered = langHit
        ? rows
        : rows.filter((e) => editionMatches(q, `${e.author || ''} ${e.name || ''}`));
      // Put the language the reader asked for above authors that merely
      // mention the query, so a direct language search starts with its rows.
      const score = langFold === qFold ? 100
        : langFold.startsWith(qFold) ? 90
          : langHit ? 80 : 50;
      return { lang, rows: filtered, score };
    }).filter((group) => group.rows.length > 0)
      .sort((a, b) => b.score - a.score || a.lang.localeCompare(b.lang));
  }, [editionGroups, editionSearch]);

  useEffect(() => {
    if (!editionOpen || !editionGroups) return undefined;
    let cancelled = false;

    // Only what is on screen right now: a search for one language should not
    // spend requests on the other 97.
    const pending = visibleEditionGroups
      .flatMap(({ rows }) => rows.map((e) => e.name))
      .filter((name) => !(name in editionPreviewsRef.current));
    if (!pending.length) return undefined;

    const chunks = [];
    for (let i = 0; i < pending.length; i += 25) chunks.push(pending.slice(i, i + 25));

    // Three streams over the chunks, in order: the rows at the top of the list
    // get their preview first, and the tail fills in three times faster than a
    // single sequential pass. Each stream still sends one request at a time.
    let cursor = 0;
    const pull = async () => {
      while (!cancelled && cursor < chunks.length) {
        const chunk = chunks[cursor++];
        const query = chunk.map((name) => encodeURIComponent(name)).join(',');
        let previews = {};
        try {
          const result = await api.get(`/editions/previews?names=${query}`);
          previews = result.previews || {};
        } catch {
          // Mark the chunk as answered so a failure does not loop forever; the
          // rows simply keep the author name alone.
        }
        if (cancelled) return;
        mergeEditionPreviews(Object.fromEntries(chunk.map((name) => [name, previews[name] || ''])));
      }
    };
    for (let i = 0; i < Math.min(3, chunks.length); i += 1) pull();

    return () => { cancelled = true };
  }, [editionOpen, editionGroups, visibleEditionGroups]);

  if (loadError) {
    return <><div className="page-header"><h1>{t('Settings')}</h1></div>
      <div className="container1"><p className="post-empty">{loadError}</p></div></>;
  }
  if (!data) return <Loader variant={embedded ? 'inline' : 'page'} label={t('Loading settings')} />;

  // The settings index: just the four headings. Each opens its own page, so a
  // phone never has to fit a tab strip or scroll past the other sections.
  if (!sectionEntry) {
    return (
      <>
        <div className="page-header">
          <h1>{t('Settings')}</h1>
          <p>{t('Customise your experience')}</p>
        </div>
        <div className="settings-nav-wrap">
          <SettingsLinks entries={sections}>
            {/* The short tour of what the app has, shown once after the first
                sign-in, for anyone who wants to see it again. The app shell
                opens it (App.jsx). A row of the same list, so it keeps the
                list's spacing. */}
            <button type="button" className="settings-nav-row settings-nav-button"
                    onClick={() => window.dispatchEvent(new Event('hasanath:tour'))}>
              <span className="settings-nav-icon material-symbols-rounded" aria-hidden="true">explore</span>
              <span className="settings-nav-text">
                <span className="settings-nav-label">{t('App tour')}</span>
                <span className="settings-nav-hint">{t('A short look at what Hasanath has and where to find it.')}</span>
              </span>
              <span className="settings-nav-chevron material-symbols-rounded" aria-hidden="true">{dirIcon('chevron_right')}</span>
            </button>
          </SettingsLinks>
          <AndroidAppVersion />
        </div>
      </>
    );
  }

  const s = data.settings;
  const currentAccent = s.accent || 'green';

  // One saver for the three text sizes. The applier runs straight away, so the
  // page reflows at the new size without a reload; refresh() then keeps the
  // shell's boot metadata (and the pre-paint localStorage copy) in step.
  async function saveTextSize(key, value) {
    const ok = await theme.save({ [key]: value });
    if (!ok) return false;
    const next = { ...s, [key]: value };
    setData({ ...data, settings: next });
    applyTypography({
      appFont: next.appFont,
      appFontSize: Number(next.appFontSize) || 100,
      quranFontSize: Number(next.quranFontSize) || 100,
      translationFontSize: Number(next.translationFontSize) || 100,
    });
    refresh();
    return true;
  }

  async function saveTg(patch) {
    setBusy('tg');
    setTgError('');
    try {
      await api.post('/telegram/prefs', patch);
      toast(t('Notification settings updated'));
      return true;
    } catch (err) {
      setTgError(TG_ERRORS[err.body?.error] || err.message || t('Could not save.'));
      return false;
    } finally {
      setBusy('');
    }
  }

  function mergeEditionPreviews(patch) {
    editionPreviewsRef.current = { ...editionPreviewsRef.current, ...patch };
    setEditionPreviews(editionPreviewsRef.current);
  }

  async function toggleEdition(value, on) {
    const previous = editions;
    const next = on ? editions.filter((x) => x !== value) : [...editions, value];
    setEditions(next);
    // A translation that is added starts downloading to the phone at once,
    // before the save lands; its progress shows on its pill here and in the
    // download tray on every screen until it finishes. One that is removed is
    // deleted from the phone too.
    if (!on) downloadTranslation(value);
    // Put the list back if the save did not land, so the page never shows a
    // choice the account does not actually have.
    if (!(await theme.save({ edition: next }))) {
      setEditions(previous);
      if (!on) removeTranslation(value);
      return;
    }
    if (on) removeTranslation(value);
  }
  // The search and the languages' lists, in the menu or the phone sheet.
  const editionList = (
    <>
      <input type="text" className="dropdown-search-custom" placeholder={t('Search language or author...')}
             value={editionSearch} onChange={(e) => setEditionSearch(e.target.value)} />
      <div id="editionOptions">
        {editionLoading && (
          <div className="p-2 small text-muted">{t('Loading all languages…')}</div>
        )}
        {!editionLoading && visibleEditionGroups.length === 0 && (
          <div className="p-2 small text-muted">
            {editionSearch.trim() ? t('No editions match that search.') : t('Could not load editions.')}
          </div>
        )}
        {visibleEditionGroups.map(({ lang, rows }) => (
          <div key={lang} className="language-group">
            <div className="language-label">
              <span>{lang}</span>
              <LanguagePreview language={lang} />
            </div>
            {rows.map((e) => (
              <EditionRow key={`${lang}-${e.name}`} e={e} language={lang}
                          preview={editionPreviews[e.name] || ''}
                          selected={editions} onToggle={toggleEdition} />
            ))}
          </div>
        ))}
      </div>
    </>
  );


  function toggleEvent(key) {
    setTg((t) => ({ ...t, events: { ...t.events, [key]: !t.events[key] } }));
    saveTg({ events: { ...tg.events, [key]: !tg.events[key] }, times: tg.times });
  }

  function setTime(key, value) {
    setTg((t) => ({ ...t, times: { ...t.times, [key]: value } }));
    saveTg({ events: tg.events, times: { ...tg.times, [key]: value } });
  }

  async function getSetupCode() {
    setBusy('code');
    setTgError('');
    try {
      const result = await api.post('/telegram/setup-code', {
        tgEnabled: 'on', tgTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        tgEventAyah: tg.events.ayahOfTheDay ? 'on' : '',
        tgAyahTime: tg.times.ayahOfTheDay
      });
      setSetupCode(result.code);
    } catch (err) {
      setTgError(TG_ERRORS[err.body?.error] || t('Could not send a code.'));
    } finally {
      setBusy('');
    }
  }

  async function connectChat() {
    setBusy('connect');
    setTgError('');
    try {
      await api.post('/telegram/chat-id', {
        tgEnabled: 'on', tgTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone
      });
      const fresh = await settingsApi.get();
      setData(fresh);
      setTg({ enabled: fresh.telegram.prefs.enabled, events: { ...fresh.telegram.prefs.events }, times: { ...fresh.telegram.prefs.times } });
      toast(t('Telegram connected'));
    } catch (err) {
      setTgError(TG_ERRORS[err.body?.error] || t('Could not connect.'));
    } finally {
      setBusy('');
    }
  }

  async function sendTest(module) {
    setBusy(`test-${module}`);
    setTgError('');
    try {
      await api.post('/telegram/test', { module });
      toast(t('Test message sent'));
    } catch (err) {
      setTgError(TG_ERRORS[err.body?.error] || t('Could not send that message.'));
    } finally {
      setBusy('');
    }
  }

  return (
    <>
      {!embedded && (
      <div className="page-header">
        <Link to="/settings" className="settings-back-link">
          <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_back')}</span>
          {t('Settings')}
        </Link>
        <h1>{sectionEntry.label}</h1>
        <p>{sectionEntry.hint}</p>
      </div>
      )}

      <div className="settings-panel">
      {section === 'appearance' && (
      <div className="settings-tabpanel">
      {/* Appearance - .theme-picker markup copied from views/settings.ejs, so the
          existing styles apply. My first pass invented .theme-options and
          rendered raw radio buttons. */}
      <div className="form-section-title">{t('Theme')}</div>
      <div className="theme-picker">
        {[
          // Follows the phone's or computer's own light/dark setting. Its
          // glyph is drawn here (half light, half dark) because the icon font
          // that ships with the app has none for it.
          { value: 'system', label: t('System') },
          { value: 'light', icon: 'light_mode', label: t('Light') },
          { value: 'dark', icon: 'dark_mode', label: t('Dark') },
        ].map((opt) => (
          <label key={opt.value}
                 className={`theme-picker-option${s.theme === opt.value ? ' active' : ''}`}>
            <input type="radio" name="theme" value={opt.value}
                   checked={s.theme === opt.value}
                   onChange={async () => {
                     // Paint immediately through the shared setter, so the
                     // change is visible before the round-trip and the value is
                     // already in storage for the next first paint.
                     setTheme(opt.value);
                     if (await theme.save({ theme: opt.value })) {
                       setData({ ...data, settings: { ...s, theme: opt.value } });
                       // Keep the shell's meta copy in step; no reload needed.
                       refresh();
                     } else {
                       // The save failed. Undo the optimistic paint so what is
                       // on screen matches what is actually stored.
                       setTheme(s.theme);
                     }
                   }} />
            {opt.icon ? (
              <span className="material-symbols-rounded">{opt.icon}</span>
            ) : (
              <svg className="theme-picker-glyph" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="8.25" fill="none" stroke="currentColor" strokeWidth="1.9" />
                <path d="M12 3.75a8.25 8.25 0 0 1 0 16.5z" fill="currentColor" />
              </svg>
            )}
            <span>{opt.label}</span>
          </label>
        ))}
      </div>

      {/* Accent palette. Painted immediately through the shell's setter, then
          saved; a failed save rolls the paint back to the stored choice. */}
      <div className="form-section-title">{t('Accent Color')}</div>
      <p className="form-section-hint">
        {t('Recolours buttons, links, progress bars and the header/footer. The gradient shape stays the same.')}
      </p>
      <div className="accent-picker" role="radiogroup" aria-label={t('Accent color')}>
        {APP_ACCENTS.map((opt) => {
          const active = currentAccent === opt.value;
          return (
            <label key={opt.value} className={`accent-option${active ? ' is-active' : ''}`}>
              <input
                type="radio" name="accent" value={opt.value}
                checked={active}
                onChange={async () => {
                  if (active) return;
                  setAccent(opt.value);
                  if (await theme.save({ accent: opt.value })) {
                    setData({ ...data, settings: { ...s, accent: opt.value } });
                    // Keep the shell's meta copy in step; no reload needed.
                    refresh();
                  } else {
                    setAccent(currentAccent);
                  }
                }}
              />
              <span
                className="accent-swatch"
                style={{ background: `linear-gradient(135deg, ${opt.from} 0 46%, ${opt.chrome} 46% 100%)` }}
                aria-hidden="true"
              />
              <span className="accent-label">{opt.label}</span>
            </label>
          );
        })}
      </div>

      {/* The glass look. Painted at once through the shell's setter, then
          saved; a failed save puts it back. Off unless switched on, and the
          hint says why someone might leave it off. */}
      <div className="form-section-title">{t('Glass Effect')}</div>
      <p className="form-section-hint">
        {t('A frosted, translucent look for cards, menus and the top and bottom bars. It can make scrolling less smooth on older phones. If the app feels slower with it on, switch it off.')}
      </p>
      <label className="glass-switch">
        <input
          type="checkbox"
          role="switch"
          checked={s.glass === true}
          onChange={async (e) => {
            const next = e.target.checked;
            setGlass(next);
            if (await theme.save({ glass: next })) {
              setData({ ...data, settings: { ...s, glass: next } });
              refresh();
            } else {
              setGlass(!next);
            }
          }}
        />
        <span className="glass-switch-track" aria-hidden="true"><span className="glass-switch-thumb" /></span>
        <span className="glass-switch-label">{s.glass === true ? t('On') : t('Off')}</span>
      </label>

      {/* Typography - applies via the shell when the refreshed meta arrives:
          App.jsx writes data-app-font plus the three scale custom properties
          and mirrors them into localStorage for the pre-paint script. */}
      <SelectRow label={t('App Font')} value={s.appFont || 'default'}
        options={APP_FONTS}
        onChange={async (value) => {
          if (await theme.save({ appFont: value })) {
            setData({ ...data, settings: { ...s, appFont: value } });
            refresh();
          }
        }}
        hint={t('Typeface used across the whole app - menus, pages and cards.')}
        renderLabel={(v) => (APP_FONTS.find((f) => f.value === v) || APP_FONTS[0]).label} />

      {/* Three size controls: the interface, the Arabic ayah and the
          translation. Each saves on Set and applies at once (no reload), so a
          reader can see the change on this very page. */}
      <div className="form-section-title">{t('Text Size')}</div>

      <SizeControl label={t('App')} value={Number(s.appFontSize) || 100}
        saving={theme.saving}
        hint={t('Menus, buttons and page text.')}
        kind="app"
        preview={t('Settings, menus and page text look like this.')}
        onCommit={(value) => saveTextSize('appFontSize', value)} />

      <SizeControl label={t('Arabic')} value={Number(s.quranFontSize) || 100}
        saving={theme.saving}
        hint={t('The Arabic ayah text.')}
        kind="arabic"
        fontFamily={`'${s.favoriteFont || 'QPC-Hafs'}', serif`}
        preview="بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ"
        onCommit={(value) => saveTextSize('quranFontSize', value)} />

      <SizeControl label={t('Translation')} value={Number(s.translationFontSize) || 100}
        saving={theme.saving}
        hint={t('Translated ayah and hadith text.')}
        kind="translation"
        preview={t('The translation of the ayah appears at this size.')}
        onCommit={(value) => saveTextSize('translationFontSize', value)} />
      </div>
      )}

      {section === 'preferences' && (
      <div className="settings-tabpanel">
      {/* Home */}
      {shows('home') && (
      <SelectRow label={t('Default Home Page')} value={s.defaultHome}
        options={Object.entries(data.homeOptions).map(([value, label]) => ({ value, label: t(label) }))}
        onChange={async (value) => {
          if (await theme.save({ defaultHome: value })) {
            setData({ ...data, settings: { ...s, defaultHome: value } });
            // "/" reads homePath from the shell's meta, so it has to be told.
            refresh();
          }
        }} />)}

      {/* Location - any place on earth, not just the five old cities. The
          picker saves the label together with its coordinates and timezone,
          which is what prayer times are computed from. */}
      {shows('location') && (
      <LocationPicker
        className="settings-location-picker"
        rowLabel={t('Location')}
        rowHint={t('Prayer times and the Qibla compass use this place.')}
        value={s.location}
        disabled={theme.saving}
        onSelect={async (place) => {
          const ok = await theme.save({
            location: place.label,
            locationLat: place.latitude,
            locationLng: place.longitude,
            locationTimezone: place.timezone,
          });
          if (ok) {
            setData({
              ...data,
              settings: {
                ...s,
                location: place.label,
                locationLat: place.latitude,
                locationLng: place.longitude,
                locationTimezone: place.timezone,
              },
            });
          }
        }} />)}

      {shows('calculationMethod') && (
      <SelectRow label={t('Calculation Method')}
        hint={t('Authorities differ on the solar angles used for Fajr and Isha.')}
        value={s.calculationMethod}
        options={(data.calculationMethods || []).map((m) => ({ value: m.id, label: m.label }))}
        onChange={async (value) => {
          if (await theme.save({ calculationMethod: Number(value) })) {
            setData({ ...data, settings: { ...s, calculationMethod: Number(value) } });
          }
        }}
        renderLabel={(v) => (data.calculationMethods || []).find((m) => Number(m.id) === Number(v))?.label || 'Muslim World League (MWL)'} />)}

      {shows('asrSchool') && (
      <SelectRow label={t('Asr Calculation')}
        hint={t('Hanafi uses the later, longer shadow.')}
        value={s.asrSchool}
        options={(data.asrSchools || []).map((entry) => ({ value: entry.value, label: t(entry.label) }))}
        onChange={async (value) => {
          if (await theme.save({ asrSchool: Number(value) })) {
            setData({ ...data, settings: { ...s, asrSchool: Number(value) } });
          }
        }}
        renderLabel={(v) => (Number(v) === 1 ? 'Hanafi' : t('Standard (Shafi, Maliki, Hanbali)'))} />)}

      {shows('timeFormat') && (
      <SelectRow label={t('Time Format')}
        hint={t('Applies to prayer times on the timings page and in Telegram messages.')}
        value={s.timeFormat}
        options={(data.timeFormats || []).map((entry) => ({
          value: entry.value,
          label: `${t(entry.label)} · ${entry.sample}`,
        }))}
        onChange={async (value) => {
          if (await theme.save({ timeFormat: value })) {
            setData({ ...data, settings: { ...s, timeFormat: value } });
          }
        }}
        renderLabel={(v) => {
          const entry = (data.timeFormats || []).find((item) => item.value === v);
          return entry ? `${t(entry.label)} · ${entry.sample}` : `${t('12-hour')} · 6:05 PM`;
        }} />)}

      {/* Hijri date adjustment, as a normal settings row so it matches the
          calculation and time-format choices above. The timings page, the
          calendar and the Telegram digest read it on their next fetch, so
          there is nothing else to refresh here. */}
      {shows('hijriAdjustment') && (
      <SelectRow
        label={t('Hijri Date Adjustment')}
        hint={t('Move the Hijri date to match your masjid\'s calendar. Prayer times stay the same.')}
        value={Number(s.hijriAdjustment) || 0}
        options={HIJRI_ADJUSTMENTS}
        onChange={async (value) => {
          if (await theme.save({ hijriAdjustment: Number(value) })) {
            setData({ ...data, settings: { ...s, hijriAdjustment: Number(value) } });
          }
        }} />)}

      </div>
      )}

      {section === 'footer' && (
      <div className="settings-tabpanel">
      {/* The phone footer: which four modules, in what order. Saved with
          the section's Save, then the real footer changes. */}
      <FooterOrderPanel
        order={footerOrder}
        onSave={async (order) => {
          if (await theme.save({ footerOrder: order })) setFooterOrder(order);
        }} />
      </div>
      )}

      {section === 'salah' && (
      <div className="settings-tabpanel">
        <SalahPanel
          salah={data.salah}
          isLoggedIn={isLoggedIn}
          onChange={(next) => setData({ ...data, salah: next })}
        />
      </div>
      )}

      {section === 'quran' && (
      <div className="settings-tabpanel">
      {/* Font */}
      <SelectRow label={t('Quran Font')} value={s.favoriteFont}
        options={Object.entries(data.fonts).map(([value, f]) => ({ value, label: `${f.label} · ${f.tag}` }))}
        onChange={async (value) => {
          if (await theme.save({ font: value })) setData({ ...data, settings: { ...s, favoriteFont: value } });
        }}
        renderOption={(opt) => (
          <span className="settings-font-option">
            <span className="settings-font-option-label">{opt.label}</span>
            <span className="settings-font-option-sample" dir="rtl" lang="ar"
                  style={{ fontFamily: `'${opt.value}', serif` }}>بِسْمِ اللَّهِ</span>
          </span>
        )}
        renderLabel={(v) => {
          const font = data.fonts[v];
          if (!font) return t('Choose Font');
          return (
            <span className="settings-font-selected">
              <span>{font.label}</span>
              <span className="settings-font-option-sample" dir="rtl" lang="ar"
                    style={{ fontFamily: `'${v}', serif` }}>بِسْمِ اللَّهِ</span>
            </span>
          );
        }} />

      {/* Reciter */}
      <SelectRow label={t('Reciter')} value={String(s.favoriteReciter)}
        options={(data.reciters || []).map((r) => ({ value: r.id, label: r.name }))}
        onChange={async (value) => {
          if (await theme.save({ reciter: value })) setData({ ...data, settings: { ...s, favoriteReciter: value } });
        }}
        renderLabel={(v) => (data.reciters || []).find((r) => r.id === v)?.name || t('Choose a reciter')} />

      <ReaderChoices />

      {/* Editions - fetched on demand when the dropdown opens. */}
      <div className="form-section-title">{t('Translation Editions')}</div>
      <p className="form-section-hint">
        {tx('Each translation you add is downloaded to this phone, so surahs open with it even offline. Manage downloads in {link}.', {
  link: <Link to="/settings/downloads">{t('Downloads')}</Link>,
})}
      </p>
      <div className="custom-select-wrapper" ref={editionRef}>
        <div className="custom-selector form-control d-flex flex-wrap align-items-center gap-2"
             style={{ minHeight: 58, cursor: 'pointer' }}
             onClick={() => setEditionOpen((o) => !o)}>
          {editions.length === 0
            ? <span className="text-muted">{t('Select preferred Quran editions')}</span>
            : editions.map((e) => {
                const author = displayAuthor(String(e).split(':')[2]);
                // views/settings.ejs builds these with .edition-pill plus a
                // nested .remove-pill x, not a Bootstrap badge. The version here
                // used `badge badge-primary pill` - "pill" is not a class
                // anywhere in this project, so it rendered as an unstyled badge.
                const job = downloadJobs.find((j) => j.id === translationJob(parseEditionValue(e).id));
                const pct = job && job.status === 'running' ? percentOf(job) : null;
                return (
                  <span key={e} className={`edition-pill${job && job.status === 'running' ? ' is-downloading' : ''}`}>
                    {job && job.status === 'running' && (
                      <span className="edition-pill-progress" style={{ width: `${pct === null ? 12 : pct}%` }} aria-hidden="true" />
                    )}
                    {author || e}
                    {job && job.status === 'running' && (
                      <span className="edition-pill-status">{pct === null ? t('Downloading…') : `${pct}%`}</span>
                    )}
                    <span className="remove-pill" role="button" tabIndex={0}
                          title={t('Remove {author}', { author: author || e })}
                          onClick={(ev) => { ev.stopPropagation(); toggleEdition(e, true); }}
                          onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') toggleEdition(e, true); }}
                    >&times;</span>
                  </span>
                );
              })}
        </div>
        {editionOpen && !phone && (
          <div
            className={`custom-dropdown-menu edition-menu${editionMenu.up ? ' is-up' : ''}`}
            style={{
              display: 'block',
              maxHeight: editionMenu.maxHeight,
              overflowY: 'auto',
              ...(editionMenu.up ? { bottom: editionMenu.bottom } : null),
            }}
          >
            {editionList}
          </div>
        )}
        {editionOpen && phone && (
          <EditionSheet onClose={closeEditions}>{editionList}</EditionSheet>
        )}
      </div>

      {/* Primary translation */}
      <SelectRow label={t('Primary Translation')}
        hint={t('Shown on Ayah of the Day and listed first on the surah page.')}
        value={primary}
        options={editions.map((e) => {
          const [, lang, author] = String(e).split(':');
          return { value: e, label: `${displayAuthor(author) || lang} · ${lang}` };
        })}
        onChange={async (value) => {
          const previous = primary;
          setPrimary(value);
          if (!(await theme.save({ primaryTranslation: value }))) setPrimary(previous);
        }}
        renderLabel={(v) => {
          if (!v) return t('Select editions first');
          const [, lang, author] = String(v).split(':');
          return `${displayAuthor(author)} · ${lang || ''}`;
        }} />
      </div>
      )}

      {section === 'downloads' && (
      <div className="settings-tabpanel">
        <DownloadsPanel editions={editions} />
      </div>
      )}

      {section === 'language' && (
      <div className="settings-tabpanel">
        <LanguagePanel />
      </div>
      )}

      {section === 'storage' && (
      <div className="settings-tabpanel">
        <StoragePanel toast={toast} />
      </div>
      )}

      {section === 'notifications' && (
      <div className="settings-tabpanel">
      {/* ---- Phone notifications (Android app only; renders nothing elsewhere) ---- */}
      <PhoneNotifications toast={toast} />

      {/* ---- New posts: whose are announced (an account choice, any device) ---- */}
      {isLoggedIn && <PostNotificationsPanel toast={toast} />}
      {isLoggedIn && <ChallengeReminderPanel toast={toast} />}

      {/* ---- Telegram ---- */}
      <div className="form-section-title">{t('Telegram Notifications')}</div>

      <div className="tg-row tg-row-head">
        <div>
          <div className="tg-title">{t('Telegram notifications')}</div>
          <div className="tg-sub">{t('Daily reminders and streak summaries')}</div>
        </div>
        {isLoggedIn ? (
          <label className="tg-switch">
            <input type="checkbox" checked={tg.enabled}
                   onChange={async (e) => {
                     const enabled = e.target.checked;
                     setTg({ ...tg, enabled });
                     await saveTg({ tgEnabled: enabled ? 'on' : '', events: tg.events, times: tg.times });
                   }} />
            <span className="tg-slider"></span>
          </label>
        ) : (
          /* Signed out: the switch is disabled but the label stays readable, so
             the feature stays discoverable rather than hidden. */
          <label className="tg-switch tg-switch-locked" aria-disabled="true" title={t('Sign in to enable')}>
            <input type="checkbox" disabled />
            <span className="tg-slider"></span>
            <span className="tg-lock-dot material-symbols-rounded" aria-hidden="true">lock</span>
          </label>
        )}
      </div>

      {!isLoggedIn ? (
        <div className="tg-locked-note">
          <span className="material-symbols-rounded">lock</span>
          {tx('{link} to turn on Telegram notifications.', {
            link: <a href="/login">{t('Sign in')}</a>,
          })}
        </div>
      ) : (
        <>
          {!data.telegram.botConfigured && (
            <div className="wa-status wa-status-bad">
              <span className="material-symbols-rounded">error</span>
              {t('Notifications are off: the app\'s Telegram bot isn\'t configured on the server yet.')}
            </div>
          )}

          {data.telegram.chatId && (
            <div className="wa-status wa-status-ok">
              <span className="material-symbols-rounded">check_circle</span>
              {tx('Connected to chat {chatId}.', {
  chatId: data.telegram.chatId,
})}
            </div>
          )}

          {setupCode && (
            <div className="wa-status wa-status-ok">
              <span className="material-symbols-rounded">key</span>
              {tx('Send this code to the bot, then press Connect: {strong}', {
  strong: <strong className="tg-code">{setupCode}</strong>,
})}
            </div>
          )}

          {tg.enabled && (
            <>
              <div className="tg-modules">
                <div className="tg-title tg-title-sm">{t('What to send')}</div>
              <TelegramModule
                label={t('Challenges')} hint={t('Sent when you update your streaks')} checked={tg.events.challenges}
                onToggle={() => toggleEvent('challenges')}
                onTest={() => sendTest('challenges')}
                busy={busy === 'test-challenges'} />

              <TelegramModule
                label={t('Salah Tracker')} hint={t('Sent when you log a prayer')} checked={tg.events.salahTracker}
                onToggle={() => toggleEvent('salahTracker')}
                onTest={() => sendTest('salahTracker')}
                busy={busy === 'test-salahTracker'} />

              <TelegramModule
                label={t('New post')} hint={t('When a post or video is added')} checked={tg.events.newPost}
                onToggle={() => toggleEvent('newPost')}
                onTest={() => sendTest('newPost')}
                busy={busy === 'test-newPost'} />

              <TelegramModule
                label={t('Salah timings')} hint={t('Sent once a day')} checked={tg.events.salahTimings}
                onToggle={() => toggleEvent('salahTimings')}
                time={tg.times.salahTimings} timeId="tgSalahTime"
                onTime={(v) => setTime('salahTimings', v)}
                onTest={() => sendTest('salahTimings')}
                busy={busy === 'test-salahTimings'} />

              <TelegramModule
                label={t('Ayah of the day')} hint={t('Sent once a day')} checked={tg.events.ayahOfTheDay}
                onToggle={() => toggleEvent('ayahOfTheDay')}
                time={tg.times.ayahOfTheDay} timeId="tgAyahTime"
                onTime={(v) => setTime('ayahOfTheDay', v)}
                onTest={() => sendTest('ayahOfTheDay')}
                busy={busy === 'test-ayahOfTheDay'} />
              </div>
            </>
          )}

          {tg.enabled && !data.telegram.chatId && (
            <div className="wa-test-form tg-panel">
              <button type="button" className="btn btn-primary" onClick={getSetupCode} disabled={busy === 'code'}>
                <span className="material-symbols-rounded">key</span>
                {t('Get setup code')}
              </button>
              <button type="button" className="btn btn-outline" onClick={connectChat} disabled={busy === 'connect'}>
                <span className="material-symbols-rounded">link</span>
                {t('Connect')}
              </button>
            </div>
          )}
        </>
      )}
      </div>
      )}
      </div>
    </>
  );
}

function LanguagePreview({ language }) {
  const preview = LANGUAGE_PREVIEW[language];
  if (!preview) return null;
  return (
    <span
      className="edition-lang-preview"
      dir={RTL_LANGUAGES.has(language) ? 'rtl' : 'ltr'}
    >
      {preview}
    </span>
  );
}

// The translation list as a sheet from the bottom of a phone screen, in the
// tafsir list's look. Choosing adds or removes an edition and leaves the
// sheet open, so several can be picked in one go.
function EditionSheet({ onClose, children }) {
  const closeButton = useRef(null);
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);
  return createPortal(
    <>
      <div className="sheet-scrim" aria-hidden="true" onPointerDown={onClose} />
      <div className="bottom-sheet picker-sheet edition-sheet" role="dialog" aria-modal="true" aria-labelledby="edition-sheet-title">
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-head">
          <div className="sheet-heading">
            <h2 className="sheet-title" id="edition-sheet-title">{t('Translation Editions')}</h2>
          </div>
          <button ref={closeButton} type="button" className="sheet-close" aria-label={t('Close')} onClick={onClose}>
            <span className="material-symbols-rounded" aria-hidden="true">close</span>
          </button>
        </div>
        <div className="edition-sheet-body">{children}</div>
      </div>
    </>,
    document.body,
  );
}

function EditionRow({ e, language, preview, selected, onToggle }) {
  // Same combined "id:language:author" shape the rest of the app stores, so
  // getFavoriteEditions and the reader keep working unchanged.
  const value = `${e.name}:${language}:${e.author}`;
  const on = selected.includes(value);
  return (
    <div className={`option-item-custom option-item${on ? ' selected' : ''} edition-row`}
         onClick={() => onToggle(value, on)}
         role="option"
         aria-selected={on}>
      <strong className="edition-row-author">{displayAuthor(e.author)}</strong>
      {preview && (
        <span className="edition-row-preview" dir={e.direction === 'rtl' ? 'rtl' : 'ltr'}>
          {preview}
        </span>
      )}
    </div>
  );
}

// Markup mirrors views/settings.ejs exactly - same class names, same nesting.
// An earlier version used `tg-module-row` and a bare checkbox, neither of which
// exists in the stylesheet, so the whole block rendered unstyled: no row
// layout, no custom checkbox, no description text.
function TelegramModule({ label, hint, checked, onToggle, onTest, time, onTime, busy, timeId }) {
  return (
    <div className="tg-module">
      <label className="tg-row tg-row-module">
        <input type="checkbox" checked={checked} onChange={onToggle} />
        <span className="tg-check material-symbols-rounded" aria-hidden="true"></span>
        <span><strong>{label}</strong><em>{hint}</em></span>
      </label>
      <button type="button" className="tg-send-btn" onClick={onTest} disabled={busy}
              title={t('Send a {label} notification now', { label })}>
        <span className="material-symbols-rounded">send</span>
        {busy ? '…' : t('Send now')}
      </button>
      {time !== undefined && (
        <div className="form-floating tg-time">
          <input className="form-control" type="time" id={timeId} value={time}
                 onChange={(e) => onTime(e.target.value)} />
          <label htmlFor={timeId}>{t('Send at')}</label>
        </div>
      )}
    </div>
  );
}