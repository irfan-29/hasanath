// The Android app keeps the Qur'an on the phone without being asked.
//
// On a phone the reader should open at once and work without a connection.
// The app itself carries the Arabic text and the default translation (from
// version 1.4), so on first launch they are copied straight into the offline
// store: no download, no waiting, no connection needed. Anything the app does
// not carry (an older build, or a reader who has chosen other translations)
// is downloaded in the background shortly after the app starts. In a browser
// nothing happens: there, Settings > Downloads stays a choice.
//
// Two rules keep it polite:
//   - Each thing is fetched automatically once. Whatever is removed in
//     Settings > Downloads stays removed.
//   - It does not start on a connection the phone reports as data-saving.
import * as db from './db';
import {
  downloadQuranText, downloadTranslation, parseEditionValue, quranTextStatus, storedTranslationIds,
} from './downloads';

const FLAG = 'autoDownloads';
// The translation every build of the app carries (scripts/build-android-quran.js).
const DEFAULT_EDITION = 'eng-abdullahyusufal:English:Abdullah Yusuf Ali';

export function inAndroidApp() {
  return typeof window !== 'undefined' && Boolean(window.HasanathAndroid);
}

function savingData() {
  const c = typeof navigator !== 'undefined' ? navigator.connection : null;
  return Boolean(c && c.saveData);
}

// Ask the app for one of the files it carries. Older builds have no such
// method and newer ones answer "" for a file they do not have.
function bundled(name) {
  try {
    const bridge = window.HasanathAndroid;
    if (!bridge || typeof bridge.bundledQuran !== 'function') return null;
    const text = bridge.bundledQuran(name);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

// Copy what the app carries into the offline store. Each item is copied once:
// something later removed in Settings > Downloads is not put back.
export async function importBundledQuran() {
  if (!inAndroidApp()) return;
  let done;
  try {
    done = (await db.get('meta', FLAG)) || {};
  } catch {
    return;
  }
  const mark = async (key) => {
    done[key] = Date.now();
    await db.put('meta', FLAG, done).catch(() => {});
  };

  try {
    if (!done.quran && !(await quranTextStatus()).downloaded) {
      const pack = bundled('quran');
      if (pack && Array.isArray(pack.index) && pack.index.length === 114
          && Array.isArray(pack.surahs) && pack.surahs.length === 114) {
        for (const surah of pack.surahs) await db.put('quran', surah.surahNo, surah);
        await db.put('meta', 'quranIndex', pack.index);
        await db.put('meta', 'quranText', { at: Date.now(), bundled: true });
        await mark('quran');
      }
    }
    const id = parseEditionValue(DEFAULT_EDITION).id;
    if (!done[`t:${id}`] && !(await storedTranslationIds()).includes(id)) {
      const edition = bundled(id);
      if (edition && edition.id === id && Array.isArray(edition.verses) && edition.verses.length === 114) {
        await db.put('translations', id, edition);
        await mark(`t:${id}`);
      }
    }
  } catch {
    // Out of space or no storage: the download below, and the server, remain.
  }
}

export async function autoDownloadQuran(editionValues) {
  // First whatever the app carries; that needs no connection at all.
  await importBundledQuran();
  if (!inAndroidApp() || !navigator.onLine || savingData()) return;
  let done;
  try {
    done = (await db.get('meta', FLAG)) || {};
  } catch {
    return; // no storage on this phone: nothing to keep
  }
  const mark = async (key) => {
    done[key] = Date.now();
    await db.put('meta', FLAG, done).catch(() => {});
  };

  try {
    if (!done.quran) {
      const status = await quranTextStatus();
      if (!status.downloaded) {
        // A launch with no signal should not be the end of it, but a phone
        // that is out of space should not be asked on every launch either:
        // three attempts, then it is left to Settings > Downloads.
        if ((done.tries || 0) >= 3) return;
        done.tries = (done.tries || 0) + 1;
        await db.put('meta', FLAG, done).catch(() => {});
        const ok = await downloadQuranText();
        if (ok === false) return;
      }
      await mark('quran');
    }

    const stored = new Set(await storedTranslationIds());
    for (const value of Array.isArray(editionValues) ? editionValues : []) {
      const { id } = parseEditionValue(value);
      if (!id || done[`t:${id}`]) continue;
      if (!stored.has(id)) {
        const ok = await downloadTranslation(value);
        if (ok === false) continue;
      }
      await mark(`t:${id}`);
    }
  } catch {
    // Offline halfway, or out of space: the tray has already said so, and the
    // reader keeps working from the server.
  }
}
