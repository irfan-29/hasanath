// Tafsir: the explanation of each ayah, in the edition the reader chooses.
//
// The texts come from spa5k/tafsir_api, a public collection of 123 tafsir
// editions (mostly exported from QUL, qul.tarteel.ai) served as static files:
// one file per ayah and one per surah. They are read straight from the CDN,
// never through the app's server: a surah of Ibn Kathir is a few megabytes,
// more than a server answer may carry, and nothing personal is involved.
//
// The tag is pinned (@v1.2.3) so a change upstream cannot alter what readers
// see without a release here; the project itself asks for pinned tags.
//
// The choice is kept on this device, like the other reading choices. With no
// choice yet, the reader gets the most widely read tafsir in the app's
// language.

import * as db from './offline/db';
import { language } from '../i18n';

const TAG = 'v1.2.3';
export const TAFSIR_CDNS = [
  `https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@${TAG}/tafsir`,
  // The same files from GitHub itself, for a network that blocks the CDN.
  `https://raw.githubusercontent.com/spa5k/tafsir_api/${TAG}/tafsir`,
];

const CHOICE_KEY = 'hasanath-tafsir';
const CATALOGUE_KEY = 'tafsirEditions';

// The most widely read tafsir in each app language. Tamil has one edition.
const DEFAULT_FOR = {
  en: 'en-tafisr-ibn-kathir',
  ta: 'tamil-mokhtasar',
  ur: 'ur-tafseer-ibn-e-kaseer',
};

// Known before the full list has loaded (and when it cannot be loaded), so
// the defaults and the common choices always have a name.
const BUILT_IN = [
  { slug: 'en-tafisr-ibn-kathir', name: 'Tafsir Ibn Kathir', author: 'Hafiz Ibn Kathir', language: 'english' },
  { slug: 'en-tafsir-al-mukhtasar', name: 'English Al-Mukhtasar', author: 'Tafsir Center for Quranic Studies', language: 'english' },
  { slug: 'en-tafsir-maarif-ul-quran', name: 'Maarif-ul-Quran', author: 'Mufti Muhammad Shafi', language: 'english' },
  { slug: 'en-al-jalalayn', name: 'Al-Jalalayn', author: 'Al-Jalalayn', language: 'english' },
  { slug: 'tamil-mokhtasar', name: 'Tamil Mokhtasar', author: 'Tafsir Center for Quranic Studies', language: 'tamil' },
  { slug: 'ur-tafseer-ibn-e-kaseer', name: 'Tafsir Ibn Kathir', author: 'Hafiz Ibn Kathir', language: 'urdu' },
  { slug: 'ur-tafsir-bayan-ul-quran', name: 'Tafsir Bayan ul Quran', author: 'Dr. Israr Ahmad', language: 'urdu' },
  { slug: 'ur-tafsir-as-saadi-urdu', name: 'Tafsir As-Saadi', author: 'As-Saadi', language: 'urdu' },
  { slug: 'ur-tazkirul-quran', name: 'Tazkirul Quran', author: 'Maulana Wahiduddin Khan', language: 'urdu' },
  { slug: 'ar-tafsir-muyassar', name: 'Tafsir Muyassar', author: 'المیسر', language: 'arabic' },
  { slug: 'ar-tafsir-ibn-kathir', name: 'Tafsir Ibn Kathir', author: 'Hafiz Ibn Kathir', language: 'arabic' },
];

const SLUG = /^[a-z0-9-]+$/i;

function capital(word) {
  const text = String(word || '').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

function fromCatalogue(entry) {
  return {
    slug: String(entry.slug || ''),
    name: String(entry.name || entry.slug || ''),
    author: String(entry.author_name || ''),
    language: String(entry.language_name || '').toLowerCase(),
    source: String(entry.source || ''),
  };
}

// The language an app language reads its tafsir in.
const APP_LANGUAGE_NAME = { en: 'english', ta: 'tamil', ur: 'urdu' };

// The order the list is offered in: the app's own language first, then
// English and Arabic, then every other language alphabetically, and by name
// within a language.
export function sortEditions(editions, appLanguage = language()) {
  const own = APP_LANGUAGE_NAME[appLanguage] || 'english';
  const rank = (lang) => (lang === own ? 0 : lang === 'english' ? 1 : lang === 'arabic' ? 2 : 3);
  return [...editions].sort((a, b) => (
    rank(a.language) - rank(b.language)
    || a.language.localeCompare(b.language)
    || a.name.localeCompare(b.name)
  ));
}

export function labelOf(edition) {
  if (!edition) return '';
  return `${capital(edition.language)} · ${edition.name}`;
}

let catalogue = null;

// Every edition: from memory, then this device's copy, then the CDN (kept for
// next time). Falls back to the built-in few when none of those can answer.
export async function editions() {
  if (catalogue) return catalogue;
  const kept = await db.get('meta', CATALOGUE_KEY);
  if (Array.isArray(kept) && kept.length) {
    catalogue = kept;
    return catalogue;
  }
  for (const base of TAFSIR_CDNS) {
    try {
      const response = await fetch(`${base}/editions.json`, { mode: 'cors', credentials: 'omit' });
      if (!response.ok) continue;
      const list = (await response.json()).map(fromCatalogue).filter((e) => SLUG.test(e.slug));
      if (list.length) {
        catalogue = list;
        db.put('meta', CATALOGUE_KEY, list).catch(() => {});
        return catalogue;
      }
    } catch {
      // Try the next address.
    }
  }
  return BUILT_IN;
}

export function knownEdition(slug) {
  return (catalogue || BUILT_IN).find((e) => e.slug === slug)
    || BUILT_IN.find((e) => e.slug === slug)
    || (SLUG.test(String(slug || '')) ? { slug, name: slug, author: '', language: '' } : null);
}

export function defaultChoice(appLanguage = language()) {
  return DEFAULT_FOR[appLanguage] || DEFAULT_FOR.en;
}

export function chosenTafsir() {
  try {
    const value = window.localStorage.getItem(CHOICE_KEY);
    if (value && SLUG.test(value)) return value;
  } catch {
    // Private mode: the default still works.
  }
  return defaultChoice();
}

export function chooseTafsir(slug) {
  if (!SLUG.test(String(slug || ''))) return;
  try {
    window.localStorage.setItem(CHOICE_KEY, slug);
  } catch {
    // Not remembered; the choice still applies until the page is reloaded.
  }
  window.dispatchEvent(new CustomEvent('hasanath:tafsir', { detail: slug }));
}

// A surah's tafsir as a list of texts, ayah 1 at index 0. Files come in two
// shapes upstream (a bare list, or { ayahs: [...] }) and not always in order.
// An ayah with no text of its own is left empty: its explanation sits with an
// earlier ayah (see explain()).
export function surahTexts(json, totalAyah) {
  const rows = Array.isArray(json) ? json : Array.isArray(json && json.ayahs) ? json.ayahs : [];
  const size = Math.max(Number(totalAyah) || 0, ...rows.map((row) => Number(row.ayah) || 0));
  const texts = Array.from({ length: size }, () => '');
  for (const row of rows) {
    const n = Number(row.ayah);
    if (n >= 1 && n <= size) texts[n - 1] = String(row.text || '').trim();
  }
  return texts;
}

const memory = new Map();

async function fetchJson(path) {
  let lastError = null;
  for (const base of TAFSIR_CDNS) {
    try {
      const response = await fetch(`${base}/${path}`, { mode: 'cors', credentials: 'omit' });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('unreachable');
}

// One ayah's own text, or '' when the edition has none for it. Downloaded
// editions answer from the phone.
async function ayahText(slug, surahNo, ayahNo) {
  const key = `${slug}:${surahNo}:${ayahNo}`;
  if (memory.has(key)) return memory.get(key);
  const stored = await db.get('tafsir', `${slug}:${surahNo}`);
  if (Array.isArray(stored)) return stored[ayahNo - 1] || '';
  const json = await fetchJson(`${slug}/${surahNo}/${ayahNo}.json`);
  const text = json && typeof json.text === 'string' ? json.text.trim() : '';
  memory.set(key, text);
  return text;
}

// How far back to look for the explanation of an ayah that is explained
// together with the ones before it. Long passages are explained as one.
const LOOK_BACK = 25;

// The explanation of an ayah: { text, fromAyah, edition }. `fromAyah` is the
// ayah the text is filed under, which is an earlier one when this ayah is
// explained together with it. `text` is '' when there is none at all.
export async function explain(surahNo, ayahNo, slug = chosenTafsir()) {
  const edition = knownEdition(slug);
  if (!edition) throw new Error('unknown-edition');
  const s = Number(surahNo);
  const a = Number(ayahNo);
  for (let n = a; n >= 1 && n > a - LOOK_BACK; n -= 1) {
    const text = await ayahText(edition.slug, s, n);
    if (text) return { text, fromAyah: n, edition };
  }
  return { text: '', fromAyah: a, edition };
}

// ---- Downloads (used by services/offline/downloads.js) ----------------------

export async function storedEditions() {
  const slugs = new Set();
  for (const key of await db.keys('meta')) {
    const match = /^tafsirDone:(.+)$/.exec(String(key));
    if (match) slugs.add(match[1]);
  }
  return [...slugs];
}

export function forgetMemory(slug) {
  for (const key of [...memory.keys()]) if (key.startsWith(`${slug}:`)) memory.delete(key);
}

export { fetchJson as fetchTafsirJson };
