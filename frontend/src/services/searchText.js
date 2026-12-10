// Forgiving text search for the app's lists (surahs, duas).
//
// People type what they hear: "fatiha" for "Al-Faatiha", "yasin" for
// "Yaseen", "subhanallah" for "Subḥān Allāh", or Arabic without its marks.
// A plain substring test misses all of these, so both sides are reduced to
// the same simple form first:
//
//   - lower case, Latin accents removed (ā → a, ḥ → h)
//   - Arabic vowel marks and the stretching line removed; the alef and ya
//     variants folded together
//   - apostrophes dropped, other punctuation turned into spaces
//
// A query matches when every word in it is found, in any order, either as
// typed or with the spaces closed up. For names there is one more step,
// "loose" matching, which also ignores doubled letters and vowels, so
// "rahman" finds "Ar-Rahmaan".

const ARABIC_MARKS = /[ؐ-ًؚ-ٰٟۖ-ۭـ]/g;

export function normalizeSearch(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(ARABIC_MARKS, '')
    .replace(/[آأإٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/[’'`ʿʾʻ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// Doubled letters closed up: "naas" and "nas" both become "nas".
function squeeze(text) {
  return text.replace(/(.)\1+/g, '$1');
}

// The consonant outline of a Latin word: doubled letters and vowels removed,
// q read as k, and a silent h at the end dropped. "faatiha" and "fatiha"
// both become "fth"; "baqarah" and "bakara" both become "bkr".
function outline(word) {
  return squeeze(word)
    .replace(/q/g, 'k')
    .replace(/(?!^)[aeiou]/g, '')
    .replace(/(?<=.)h$/, '');
}

// Prepare a piece of text once; search it many times.
export function searchable(text) {
  const plain = normalizeSearch(text);
  return {
    plain,
    tight: plain.replace(/ /g, ''),
    squeezed: squeeze(plain.replace(/ /g, '')),
    loose: plain.split(' ').map(outline).join(''),
  };
}

// 2: every word found as typed. 1: found only loosely (names). 0: no match.
export function searchScore(entry, query, { loose = false } = {}) {
  const words = normalizeSearch(query).split(' ').filter(Boolean);
  if (!words.length) return 2;
  if (words.every((word) => entry.plain.includes(word) || entry.tight.includes(word))) return 2;
  const joined = words.join('');
  if (entry.tight.includes(joined)) return 2;
  if (!loose) return 0;
  // Names: first forgive doubled letters ("nas" for "An-Naas") ...
  const closed = squeeze(joined);
  if (closed.length >= 3 && entry.squeezed.includes(closed)) return 1;
  // ... then spelling by ear ("bakara" for "Al-Baqarah").
  // An outline of one or two letters matches almost anything, so loose
  // matching waits for a little more to go on.
  const shape = words.map(outline).join('');
  return shape.length >= 3 && entry.loose.includes(shape) ? 1 : 0;
}

// Filter a list, best matches first, keeping the original order within each.
export function searchList(items, entries, query, options) {
  const exact = [];
  const near = [];
  items.forEach((item, i) => {
    const score = searchScore(entries[i], query, options);
    if (score === 2) exact.push(item);
    else if (score === 1) near.push(item);
  });
  return exact.concat(near);
}
