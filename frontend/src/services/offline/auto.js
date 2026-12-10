// The Android app keeps the Qur'an on the phone without being asked.
//
// On a phone the reader should open at once and work without a connection, so
// shortly after the app starts it downloads the Arabic text and the reader's
// translations (the default one for a guest) in the background. In a browser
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

export function inAndroidApp() {
  return typeof window !== 'undefined' && Boolean(window.HasanathAndroid);
}

function savingData() {
  const c = typeof navigator !== 'undefined' ? navigator.connection : null;
  return Boolean(c && c.saveData);
}

export async function autoDownloadQuran(editionValues) {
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
