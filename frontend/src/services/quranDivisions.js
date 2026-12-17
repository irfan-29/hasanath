// The Qur'an by page, juz, hizb and ruku: where each part starts and ends,
// and which part an ayah falls in. Pure functions over the lists in
// data/quranDivisions.js, so they work offline and need no server.

import { AYAH_COUNTS, PAGE_STARTS, JUZ_STARTS, HIZB_STARTS, RUKU_STARTS } from '../data/quranDivisions';

const LISTS = { page: PAGE_STARTS, juz: JUZ_STARTS, hizb: HIZB_STARTS, ruku: RUKU_STARTS };

export const KINDS = ['page', 'juz', 'hizb', 'ruku'];

// Ayahs before a surah begins: 0 for Al-Faatiha, 7 for Al-Baqara, ...
const BEFORE = (() => {
  const out = [0];
  for (let i = 0; i < AYAH_COUNTS.length; i += 1) out.push(out[i] + AYAH_COUNTS[i]);
  return out;
})();

export const TOTAL_AYAHS = BEFORE[114];

export function ayahCount(surahNo) {
  return AYAH_COUNTS[surahNo - 1] || 0;
}

// An ayah's place in the whole Qur'an, 1 to 6236. 0 for one that does not exist.
export function position(surahNo, ayahNo) {
  const s = Number(surahNo);
  const a = Number(ayahNo);
  if (!Number.isInteger(s) || s < 1 || s > 114) return 0;
  if (!Number.isInteger(a) || a < 1 || a > AYAH_COUNTS[s - 1]) return 0;
  return BEFORE[s - 1] + a;
}

function ayahAt(pos) {
  let s = 1;
  while (s < 114 && BEFORE[s] < pos) s += 1;
  return { surahNo: s, ayahNo: pos - BEFORE[s - 1] };
}

export function count(kind) {
  return LISTS[kind] ? LISTS[kind].length / 2 : 0;
}

function valid(kind, n) {
  return Number.isInteger(n) && n >= 1 && n <= count(kind);
}

// The first ayah of a part: { surahNo, ayahNo }. Null for a part that does
// not exist.
export function startOf(kind, n) {
  const number = Number(n);
  if (!valid(kind, number)) return null;
  const list = LISTS[kind];
  return { surahNo: list[(number - 1) * 2], ayahNo: list[(number - 1) * 2 + 1] };
}

// The last ayah of a part: the one before the next part's first.
export function endOf(kind, n) {
  const number = Number(n);
  if (!valid(kind, number)) return null;
  const next = startOf(kind, number + 1);
  return ayahAt(next ? position(next.surahNo, next.ayahNo) - 1 : TOTAL_AYAHS);
}

// A part as runs of ayahs, one run per surah it touches:
// [{ surahNo, from, to, startsSurah }]. A page near the end of the Qur'an can
// hold three surahs; a juz holds many.
export function segments(kind, n) {
  const start = startOf(kind, n);
  const end = endOf(kind, n);
  if (!start || !end) return [];
  const out = [];
  for (let s = start.surahNo; s <= end.surahNo; s += 1) {
    const from = s === start.surahNo ? start.ayahNo : 1;
    const to = s === end.surahNo ? end.ayahNo : AYAH_COUNTS[s - 1];
    out.push({ surahNo: s, from, to, startsSurah: from === 1 });
  }
  return out;
}

// Which part an ayah is in: the last part that starts at or before it.
// 0 for an ayah that does not exist.
export function partOf(kind, surahNo, ayahNo) {
  const list = LISTS[kind];
  const pos = position(surahNo, ayahNo);
  if (!list || !pos) return 0;
  let low = 0;
  let high = list.length / 2 - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (position(list[mid * 2], list[mid * 2 + 1]) <= pos) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

export const pageOf = (surahNo, ayahNo) => partOf('page', surahNo, ayahNo);
export const juzOf = (surahNo, ayahNo) => partOf('juz', surahNo, ayahNo);
