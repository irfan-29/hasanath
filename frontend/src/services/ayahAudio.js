// Recitation one ayah at a time.
//
// The whole-surah recordings come from quranapi.pages.dev; the same project
// (The-Quran-Project) publishes each of its reciters ayah by ayah, under the
// same reciter numbers, as Data/<reciter>/<surah>_<ayah>.mp3. They are played
// straight from there; nothing goes through the app's server.

export const AYAH_RECITERS = ['1', '2', '3', '4', '5'];

const HOSTS = [
  'https://the-quran-project.github.io/Quran-Audio/Data',
  // The same files from GitHub itself, if the first address does not answer.
  'https://raw.githubusercontent.com/The-Quran-Project/Quran-Audio/main/Data',
];

// Every address the recording can be fetched from, best first. A reciter with
// no ayah-by-ayah recording falls back to the first one that has them.
export function ayahUrls(reciterId, surahNo, ayahNo) {
  const reciter = AYAH_RECITERS.includes(String(reciterId)) ? String(reciterId) : AYAH_RECITERS[0];
  return HOSTS.map((host) => `${host}/${reciter}/${Number(surahNo)}_${Number(ayahNo)}.mp3`);
}

export function ayahReciter(reciterId) {
  return AYAH_RECITERS.includes(String(reciterId)) ? String(reciterId) : AYAH_RECITERS[0];
}

// What happens when an ayah's recitation ends:
//   'view'   - list view goes on to the next ayah, one-ayah view stops (default)
//   'always' - always go on to the next ayah
//   'never'  - always stop after the ayah
export const AFTER_AYAH = ['view', 'always', 'never'];
const AFTER_KEY = 'hasanath-after-ayah';

export function afterAyah() {
  try {
    const value = window.localStorage.getItem(AFTER_KEY);
    return AFTER_AYAH.includes(value) ? value : 'view';
  } catch {
    return 'view';
  }
}

export function setAfterAyah(value) {
  if (!AFTER_AYAH.includes(value)) return;
  try { window.localStorage.setItem(AFTER_KEY, value); } catch { /* not remembered */ }
}

// Whether to go on to the next ayah, for a recitation started from this view.
export function continuesIn(view) {
  const rule = afterAyah();
  if (rule === 'always') return true;
  if (rule === 'never') return false;
  return view !== 'single';
}
