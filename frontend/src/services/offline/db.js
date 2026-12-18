// The phone's own copy of the Qur'an, translations, hadith and recitations.
//
// Everything a reader chooses to download lives here, in the browser's
// IndexedDB (inside the Android app this is the app's private storage). It is
// read before the server, so a downloaded surah or hadith opens with no
// network at all and costs the server nothing. Nothing personal is kept here:
// salah logs, challenges and posts stay on the server.
//
// Stores:
//   quran          surahNo -> { surahNo, surahName, ..., arabic[], audio{} }
//   translations   editionId -> { id, value, label, verses[114][] }
//   hadithMeta     collectionId -> { id, name, sections[], languages[], total, bytes }
//   hadithSections `${collection}:${lang}:${sectionId}` -> hadith[]
//   audio          `${reciterId}:${surahNo}` -> { blob, reciter, surahName, bytes }
//   tafsir         `${edition}:${surahNo}` -> text[] (ayah 1 at index 0)
//   meta           small records: the surah index, reader preferences, flags
//
// Version 2 added `tafsir`. Opening at a higher version creates any store that
// is missing and leaves the others, with what is in them, exactly as they were.
//
// Every function resolves (never rejects) for reads, so a phone where storage
// is unavailable (private mode, storage full) simply behaves as if nothing was
// downloaded and the app falls back to the server.

const DB_NAME = 'hasanath-offline';
const DB_VERSION = 2;
export const STORES = ['quran', 'translations', 'hadithMeta', 'hadithSections', 'audio', 'tafsir', 'meta'];

let opening = null;

function open() {
  if (opening) return opening;
  opening = new Promise((resolve) => {
    const idb = typeof window !== 'undefined' ? window.indexedDB : null;
    if (!idb) { resolve(null); return; }
    let request;
    try {
      request = idb.open(DB_NAME, DB_VERSION);
    } catch (err) {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      // Another tab upgrading the database closes this connection cleanly.
      db.onversionchange = () => { db.close(); opening = null; };
      resolve(db);
    };
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return opening;
}

function run(store, mode, work) {
  return open().then((db) => new Promise((resolve, reject) => {
    if (!db) { reject(new Error('storage-unavailable')); return; }
    let result;
    let tx;
    try {
      tx = db.transaction(store, mode);
      result = work(tx.objectStore(store));
    } catch (err) {
      reject(err);
      return;
    }
    tx.oncomplete = () => resolve(result && 'result' in result ? result.result : result);
    tx.onerror = () => reject(tx.error || new Error('storage-error'));
    tx.onabort = () => reject(tx.error || new Error('storage-full'));
  }));
}

export async function get(store, key) {
  try {
    return (await run(store, 'readonly', (s) => s.get(key))) ?? null;
  } catch {
    return null;
  }
}

export async function has(store, key) {
  try {
    return (await run(store, 'readonly', (s) => s.count(key))) > 0;
  } catch {
    return false;
  }
}

export async function keys(store) {
  try {
    return (await run(store, 'readonly', (s) => s.getAllKeys())) || [];
  } catch {
    return [];
  }
}

// Writes reject, so a download can report "storage full" instead of claiming
// success.
export function put(store, key, value) {
  return run(store, 'readwrite', (s) => s.put(value, key));
}

// Several records in one transaction: either all of a surah batch lands or
// none of it does.
export function putMany(store, entries) {
  return run(store, 'readwrite', (s) => {
    for (const [key, value] of entries) s.put(value, key);
  });
}

export async function remove(store, key) {
  try {
    await run(store, 'readwrite', (s) => s.delete(key));
  } catch {
    // Already gone, or storage unavailable: nothing to remove either way.
  }
}

export async function removePrefix(store, prefix) {
  const all = await keys(store);
  const doomed = all.filter((k) => String(k).startsWith(prefix));
  if (!doomed.length) return;
  try {
    await run(store, 'readwrite', (s) => { for (const k of doomed) s.delete(k); });
  } catch {
    // See remove().
  }
}

// Asks the browser not to clear this storage when the phone runs low on
// space. Granted silently for installed apps; harmless when refused.
export async function askToKeep() {
  try {
    if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
  } catch {
    // Not supported: the data is still kept, just not guaranteed.
  }
}

export async function usage() {
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const { usage: used = 0 } = await navigator.storage.estimate();
      return used;
    }
  } catch {
    // Unknown.
  }
  return null;
}
