// The Qur'an on the phone: building a surah, the surah list and a recitation
// from what has been downloaded, in the same shapes the server answers with.

import * as db from './db';
import { t } from '../../i18n';

// What the reader's account says about how to show a surah, remembered from
// the server's last answer so a surah can be laid out the same way offline.
export async function prefs() {
  return (await db.get('meta', 'readerPrefs')) || {};
}

export async function savePrefs(patch) {
  const current = await prefs();
  try {
    await db.put('meta', 'readerPrefs', { ...current, ...patch });
  } catch {
    // Not being able to remember a preference only affects offline layout.
  }
}

export async function hasSurah(no) {
  return db.has('quran', Number(no));
}

function neighbour(index, n) {
  const meta = Array.isArray(index) ? index[n - 1] : null;
  return {
    surahNo: n,
    surahName: (meta && meta.surahName) || t('Surah {n}', { n }),
    surahNameArabic: (meta && meta.surahNameArabic) || '',
  };
}

// The translation ids to show, in order. `wanted` comes from the server when
// it can be asked; offline it is whatever was last remembered.
export async function translationsFor(no, wanted) {
  const out = [];
  for (const id of wanted) {
    const stored = await db.get('translations', id);
    if (!stored) return null;
    out.push({ id, label: stored.label, texts: stored.verses[no - 1] || [] });
  }
  return out;
}

// `state` is the reader-specific part (favourites, last read, sign-in) from
// the server, or null when the server cannot be reached.
// `remembered` stands in for the reader's own part when the server could not
// be asked: what this device last knew of their favourites and where they
// stopped (see rememberedState in services/api.js).
export async function localSurah(no, translations, state, remembered = null) {
  const surah = await db.get('quran', Number(no));
  if (!surah) return null;
  const p = await prefs();
  const index = await db.get('meta', 'quranIndex');
  return {
    surahNo: surah.surahNo,
    surahName: surah.surahName,
    surahNameArabic: surah.surahNameArabic,
    surahNameTranslation: surah.surahNameTranslation,
    revelationPlace: surah.revelationPlace,
    totalAyah: surah.totalAyah,
    arabic: surah.arabic,
    translations,
    primaryTranslationId: (state && state.primaryTranslationId) || p.primaryTranslationId || (translations[0] ? translations[0].id : null),
    favoriteFont: (state && state.favoriteFont) || p.favoriteFont || 'QPC-Hafs',
    favouriteKeys: (state && state.favouriteKeys) || (remembered && remembered.favouriteKeys) || [],
    isLoggedIn: Boolean(state ? state.isLoggedIn : remembered && remembered.isLoggedIn),
    lastRead: state ? state.lastRead : (remembered ? remembered.lastRead : null),
    previousSurah: surah.surahNo > 1 ? neighbour(index, surah.surahNo - 1) : null,
    nextSurah: surah.surahNo < 114 ? neighbour(index, surah.surahNo + 1) : null,
    offline: !state,
  };
}

// A downloaded surah's Arabic alone, in the shape of /api/quran/arabic/:n.
// Null when the surah is not on this device.
export async function localArabic(no) {
  const surah = await db.get('quran', Number(no));
  if (!surah || !Array.isArray(surah.arabic)) return null;
  return {
    surahNo: surah.surahNo,
    surahName: surah.surahName,
    surahNameArabic: surah.surahNameArabic || '',
    totalAyah: surah.totalAyah,
    arabic: surah.arabic,
  };
}

// The Qur'an home's list, for when the server cannot be reached.
export async function localIndex() {
  const index = await db.get('meta', 'quranIndex');
  if (!Array.isArray(index)) return null;
  const p = await prefs();
  const first = await db.get('quran', 1);
  return {
    surahs: index,
    ayahOfTheDay: null,
    lastReadSurahs: [],
    lastReadHistory: [],
    favoriteFont: p.favoriteFont || 'QPC-Hafs',
    activeReciter: p.reciterId || '1',
    reciters: first ? Object.entries(first.audio || {}).map(([id, a]) => ({ id: String(id), name: a.reciter })) : [],
    edition: null,
    favouriteKeys: [],
    isLoggedIn: false,
    offline: true,
  };
}

// A saved recitation as a playable address. The same address is reused while
// the app is open, so the player sees the same track it already has.
const objectUrls = new Map();

export async function localAudio(surahNo, reciterId) {
  const key = `${reciterId}:${surahNo}`;
  const entry = await db.get('audio', key);
  if (!entry || !entry.blob) return null;
  let url = objectUrls.get(key);
  if (!url) {
    url = URL.createObjectURL(entry.blob);
    objectUrls.set(key, url);
  }
  const surah = await db.get('quran', Number(surahNo));
  return {
    url,
    reciter: entry.reciter,
    reciterId: String(entry.reciterId),
    surahNo: Number(surahNo),
    surahName: entry.surahName || (surah && surah.surahName) || t('Surah {surahNo}', { surahNo }),
    totalAyah: surah ? surah.totalAyah : undefined,
    offline: true,
  };
}

export async function hasAudio(surahNo, reciterId) {
  return db.has('audio', `${reciterId}:${surahNo}`);
}

// Where a reciter's recording of a surah lives, from the downloaded text.
export async function audioSource(surahNo, reciterId) {
  const surah = await db.get('quran', Number(surahNo));
  const a = surah && surah.audio && surah.audio[String(reciterId)];
  return a ? { url: a.url, reciter: a.reciter, surahName: surah.surahName } : null;
}
