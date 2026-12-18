// Downloads for offline reading and listening.
//
// Each download goes straight from the content's own source (the Qur'an and
// hadith publishers) to the phone, so it costs the app's server nothing. Only
// if the source cannot be reached directly (a network that blocks it, or the
// source refusing a cross-site request) does it fall back to the same content
// through the app's server, which already keeps its own copy.
//
// Progress is kept here, outside any page, so a translation that starts
// downloading in Settings keeps reporting in the download tray after the
// reader has moved on. useDownloads() is the React view of it.

import * as db from './db';
import { splitHadithEdition, mergeSections } from './hadith';
import { TAFSIR_CDNS, knownEdition, surahTexts, forgetMemory, storedEditions } from '../tafsir';
import { t } from '../../i18n';

const QURAN_API = 'https://quranapi.pages.dev/api';
const EDITIONS_CDN = 'https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/editions';
const HADITH_CDN = 'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions';
const SURAHS = 114;
const PARALLEL = 6;

// ---- Progress, shared with every screen ------------------------------------

const jobs = new Map();
const listeners = new Set();
let snapshot = [];

function emit() {
  snapshot = Array.from(jobs.values());
  for (const fn of listeners) fn(snapshot);
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function currentJobs() {
  return snapshot;
}

// A change to what is stored (finished, removed), for lists that show it.
const changeListeners = new Set();
export function onStoredChange(fn) {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}
function storedChanged() {
  for (const fn of changeListeners) fn();
}

function setJob(id, patch) {
  const previous = jobs.get(id) || { id, received: 0, total: 0, status: 'running', error: '' };
  jobs.set(id, { ...previous, ...patch });
  emit();
}

// A finished job stays visible for a few seconds so the reader sees it end.
function finishJob(id, status, error = '') {
  setJob(id, { status, error, received: status === 'done' ? (jobs.get(id)?.total || 1) : jobs.get(id)?.received || 0 });
  window.setTimeout(() => {
    const job = jobs.get(id);
    if (job && job.status !== 'running') {
      jobs.delete(id);
      emit();
    }
  }, status === 'done' ? 4000 : 9000);
  storedChanged();
}

export function isRunning(id) {
  const job = jobs.get(id);
  return Boolean(job && job.status === 'running');
}

// Starts a job unless the same one is already running, and reports its end.
async function track(id, label, work) {
  if (isRunning(id)) return false;
  setJob(id, { label, received: 0, total: 0, status: 'running', error: '' });
  db.askToKeep();
  try {
    await work((received, total) => setJob(id, { received, total }));
    finishJob(id, 'done');
    return true;
  } catch (err) {
    finishJob(id, 'error', messageFor(err));
    return false;
  }
}

function messageFor(err) {
  const text = String((err && err.message) || '');
  if (/QuotaExceeded|storage-full|quota/i.test(text)) return t('Not enough space on this phone.');
  if (text === 'storage-unavailable') return t('This browser cannot save downloads.');
  if (text === 'audio-not-saveable') return t('This recitation cannot be saved for offline listening.');
  return t('Could not download. Check the connection and try again.');
}

// ---- Fetching ---------------------------------------------------------------

// Reads a response body, reporting bytes as they arrive when the size is known.
async function readBody(response, onBytes, as) {
  const total = Number(response.headers.get('content-length')) || 0;
  if (!response.body || !response.body.getReader || !onBytes) {
    return as === 'blob' ? response.blob() : response.json();
  }
  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onBytes(received, total);
  }
  const blob = new Blob(chunks, { type: response.headers.get('content-type') || '' });
  if (as === 'blob') return blob;
  return JSON.parse(await blob.text());
}

// The first address that answers wins. Addresses on the app's own server are
// sent with the reader's sign-in, like every other app request.
async function fetchFirst(urls, { onBytes, as = 'json' } = {}) {
  let lastError = null;
  for (const url of urls) {
    try {
      const own = url.startsWith('/');
      const response = await fetch(url, own ? { credentials: 'include' } : { mode: 'cors', credentials: 'omit' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await readBody(response, onBytes, as);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('unreachable');
}

async function inBatches(items, size, work) {
  let next = 0;
  async function lane() {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await work(item);
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, lane));
}

// ---- The Qur'an text ----------------------------------------------------------

export const QURAN_JOB = 'quran-text';

// Only what the reader shows is kept: the Arabic, the names, and where each
// reciter's recording of the surah lives (for the audio downloads).
function slimSurah(no, raw) {
  const audio = {};
  for (const [id, a] of Object.entries(raw.audio || {})) {
    if (a && a.originalUrl) audio[id] = { reciter: a.reciter || '', url: a.originalUrl };
  }
  return {
    surahNo: no,
    surahName: raw.surahName || t('Surah {no}', { no }),
    surahNameArabic: raw.surahNameArabic || '',
    surahNameTranslation: raw.surahNameTranslation || '',
    revelationPlace: raw.revelationPlace || '',
    totalAyah: raw.totalAyah || (raw.arabic1 || []).length,
    arabic: raw.arabic1 || [],
    audio,
  };
}

export function downloadQuranText() {
  return track(QURAN_JOB, 'Qur’an text', async (progress) => {
    const index = await fetchFirst([`${QURAN_API}/surah.json`, '/api/offline/quran/index']);
    if (!Array.isArray(index) || index.length !== SURAHS) throw new Error('bad-index');

    const numbers = Array.from({ length: SURAHS }, (_, i) => i + 1);
    let done = 0;
    progress(0, SURAHS);
    await inBatches(numbers, PARALLEL, async (no) => {
      if (await db.has('quran', no)) {
        done += 1;
        progress(done, SURAHS);
        return;
      }
      const raw = await fetchFirst([`${QURAN_API}/${no}.json`, `/api/offline/quran/${no}`]);
      if (!raw || !Array.isArray(raw.arabic1)) throw new Error('bad-surah');
      await db.put('quran', no, slimSurah(no, raw));
      done += 1;
      progress(done, SURAHS);
    });
    await db.put('meta', 'quranIndex', index);
    await db.put('meta', 'quranText', { at: Date.now() });
  });
}

export async function quranTextStatus() {
  const flag = await db.get('meta', 'quranText');
  return flag ? { downloaded: true, at: flag.at } : { downloaded: false };
}

export async function removeQuranText() {
  for (const key of await db.keys('quran')) await db.remove('quran', key);
  await db.remove('meta', 'quranText');
  storedChanged();
}

// ---- Translations ---------------------------------------------------------------

// A translation is stored under its edition id. The "value" is the combined
// "id:language:author" string the account keeps.
// The edition list spells one publisher "Jan Turst Foundation". The stored
// value keeps that spelling (it identifies the edition); the name people read
// is corrected here.
export function displayAuthor(author) {
  return String(author || '').replace(/\bTurst\b/g, 'Trust');
}

export function parseEditionValue(value) {
  const [id = '', language = '', rawAuthor = ''] = String(value || '').split(':');
  const author = displayAuthor(rawAuthor);
  return { id, language, author, label: `${language} - ${author || id}` };
}

export const translationJob = (id) => `translation:${id}`;

export function downloadTranslation(value) {
  const edition = parseEditionValue(value);
  if (!/^[a-z0-9-]+$/i.test(edition.id)) return Promise.resolve(false);
  return track(translationJob(edition.id), `${edition.author || edition.id} translation`, async (progress) => {
    const json = await fetchFirst(
      [`${EDITIONS_CDN}/${edition.id}.min.json`, `${EDITIONS_CDN}/${edition.id}.json`, `/api/offline/edition/${encodeURIComponent(edition.id)}`],
      { onBytes: (received, total) => progress(received, total || received * 1.6) },
    );
    const rows = Array.isArray(json && json.quran) ? json.quran : null;
    if (!rows) throw new Error('bad-edition');
    const verses = Array.from({ length: SURAHS }, () => []);
    for (const row of rows) {
      const c = Number(row.chapter);
      const v = Number(row.verse);
      if (c >= 1 && c <= SURAHS && v >= 1) verses[c - 1][v - 1] = row.text || '';
    }
    await db.put('translations', edition.id, { id: edition.id, value, label: edition.label, verses });
  });
}

export async function removeTranslation(value) {
  const { id } = parseEditionValue(value);
  await db.remove('translations', id);
  storedChanged();
}

export async function storedTranslationIds() {
  return (await db.keys('translations')).map(String);
}

// ---- Tafsir -----------------------------------------------------------------------

// A tafsir is kept surah by surah, so a download that stops part way keeps what
// it fetched and the next attempt carries on from there. It counts as
// downloaded once all 114 are in.
export const tafsirJob = (slug) => `tafsir:${slug}`;

export function downloadTafsir(slug) {
  const edition = knownEdition(slug);
  if (!edition) return Promise.resolve(false);
  return track(tafsirJob(edition.slug), `${edition.name} tafsir`, async (progress) => {
    const numbers = Array.from({ length: SURAHS }, (_, i) => i + 1);
    let done = 0;
    progress(0, SURAHS);
    await inBatches(numbers, 4, async (no) => {
      if (!(await db.has('tafsir', `${edition.slug}:${no}`))) {
        const json = await fetchFirst(TAFSIR_CDNS.map((base) => `${base}/${edition.slug}/${no}.json`));
        const texts = surahTexts(json);
        if (!texts.length) throw new Error('bad-tafsir');
        await db.put('tafsir', `${edition.slug}:${no}`, texts);
      }
      done += 1;
      progress(done, SURAHS);
    });
    await db.put('meta', `tafsirDone:${edition.slug}`, { at: Date.now() });
    forgetMemory(edition.slug);
  });
}

export async function removeTafsir(slug) {
  await db.removePrefix('tafsir', `${slug}:`);
  await db.remove('meta', `tafsirDone:${slug}`);
  forgetMemory(slug);
  storedChanged();
}

export { storedEditions as storedTafsir };

// ---- Hadith ---------------------------------------------------------------------

export const HADITH_LANGUAGES = { eng: 'English', urd: 'اردو', tam: 'தமிழ்' };
export const hadithJob = (id) => `hadith:${id}`;

// Downloads one collection: its Arabic text and the translations asked for
// (English always, being the one that defines the sections).
export function downloadHadith(collection, extraLanguages = []) {
  const langs = ['eng', ...extraLanguages.filter((l) => l !== 'eng' && HADITH_LANGUAGES[l])];
  return track(hadithJob(collection.id), collection.name, async (progress) => {
    const editions = ['ara', ...langs];
    const received = new Map();
    const totals = new Map();
    const report = () => {
      let r = 0;
      let t = 0;
      for (const e of editions) { r += received.get(e) || 0; t += totals.get(e) || 0; }
      progress(r, Math.max(t, r));
    };

    const fetched = {};
    try {
      await inBatches(editions, 2, async (code) => {
        try {
          fetched[code] = await fetchFirst([`${HADITH_CDN}/${code}-${collection.id}.min.json`], {
            onBytes: (r, t) => { received.set(code, r); totals.set(code, t || r); report(); },
          });
        } catch (err) {
          // Some collections are not published in every language; only the
          // Arabic and English are required.
          if (code === 'ara' || code === 'eng') throw err;
        }
      });
    } catch (err) {
      // The publisher could not be reached directly: rebuild the collection
      // from the app's own pages of it, section by section.
      await downloadHadithFromServer(collection, langs, progress);
      return;
    }

    const { manifest, sections } = splitHadithEdition(fetched, langs);
    const entries = [];
    for (const [lang, bySection] of Object.entries(sections)) {
      for (const [sectionId, hadiths] of Object.entries(bySection)) {
        entries.push([`${collection.id}:${lang}:${sectionId}`, hadiths]);
      }
    }
    await db.removePrefix('hadithSections', `${collection.id}:`);
    await db.putMany('hadithSections', entries);
    await db.put('hadithMeta', collection.id, {
      ...manifest,
      id: collection.id,
      name: collection.name,
      translator: collection.translator || '',
      bytes: Array.from(received.values()).reduce((a, b) => a + b, 0),
      at: Date.now(),
    });
  });
}

async function downloadHadithFromServer(collection, langs, progress) {
  const manifest = await fetchFirst([`/api/hadiths/${encodeURIComponent(collection.id)}`]);
  const sectionList = manifest.sections || [];
  const work = [];
  for (const lang of langs) for (const s of sectionList) work.push({ lang, sectionId: String(s.id) });
  let done = 0;
  progress(0, work.length);
  const collected = {};
  await inBatches(work, 3, async ({ lang, sectionId }) => {
    const all = [];
    for (let page = 1; page < 400; page += 1) {
      const res = await fetchFirst([`/api/hadiths/${encodeURIComponent(collection.id)}/section/${encodeURIComponent(sectionId)}?page=${page}&per=50&lang=${lang}`]);
      if (res.language && res.language.code !== lang) return; // not published in this language
      all.push(...(res.hadiths || []));
      if (page >= (res.pages || 1)) break;
    }
    (collected[lang] = collected[lang] || {})[sectionId] = all;
    done += 1;
    progress(done, work.length);
  });
  const entries = mergeSections(collection.id, collected);
  await db.removePrefix('hadithSections', `${collection.id}:`);
  await db.putMany('hadithSections', entries);
  await db.put('hadithMeta', collection.id, {
    id: collection.id,
    name: collection.name,
    translator: collection.translator || '',
    sections: sectionList.map((s) => ({ id: String(s.id), title: s.title, first: s.first, last: s.last })),
    languages: Object.keys(collected).map((code) => ({ code, label: HADITH_LANGUAGES[code] || code, dir: code === 'urd' ? 'rtl' : 'ltr' })),
    total: manifest.total || 0,
    bytes: 0,
    at: Date.now(),
  });
}

export async function removeHadith(id) {
  await db.removePrefix('hadithSections', `${id}:`);
  await db.remove('hadithMeta', id);
  storedChanged();
}

export async function storedHadith() {
  const out = {};
  for (const id of await db.keys('hadithMeta')) {
    const meta = await db.get('hadithMeta', id);
    if (meta) out[String(id)] = meta;
  }
  return out;
}

// ---- Recitation audio -------------------------------------------------------------

export const audioJob = (reciterId, surahNo) => `audio:${reciterId}:${surahNo}`;

// `track` carries the recording's address and names, from the stored surah or
// from the server's answer (quran.audio()).
export function downloadAudio({ url, surahNo, surahName, reciter, reciterId }) {
  const key = `${reciterId}:${surahNo}`;
  return track(audioJob(reciterId, surahNo), `${surahName || `Surah ${surahNo}`} audio`, async (progress) => {
    let blob;
    try {
      blob = await fetchFirst([url], { as: 'blob', onBytes: (r, t) => progress(r, t || r) });
    } catch (err) {
      // Recordings are too large to pass through the app's server, so a source
      // that refuses the download simply cannot be saved.
      throw new Error('audio-not-saveable');
    }
    if (!blob || !blob.size) throw new Error('audio-not-saveable');
    await db.put('audio', key, { blob, url, surahNo: Number(surahNo), surahName, reciter, reciterId: String(reciterId), bytes: blob.size, at: Date.now() });
  });
}

export async function removeAudio(reciterId, surahNo) {
  await db.remove('audio', `${reciterId}:${surahNo}`);
  storedChanged();
}

export async function storedAudio() {
  const out = [];
  for (const key of await db.keys('audio')) {
    const entry = await db.get('audio', key);
    if (entry) out.push({ key: String(key), surahNo: entry.surahNo, surahName: entry.surahName, reciter: entry.reciter, reciterId: entry.reciterId, bytes: entry.bytes });
  }
  return out.sort((a, b) => a.surahNo - b.surahNo);
}
