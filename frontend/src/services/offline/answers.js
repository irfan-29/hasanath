// The last answer the server gave, kept on this device.
//
// Everything the app reads comes from the server. Without a connection a
// screen that had been open an hour earlier came up empty: Salah Timings, the
// Islamic calendar, Settings, the ayah of the day and "last read" on the
// Qur'an page. This keeps each answer as it arrives, and hands it back when
// the server cannot be reached, so a screen that has been opened once opens
// again without a connection, showing what it showed then.
//
// What it is not:
//   - It is not the service worker's cache. The worker still never touches
//     /api/ (public/sw.js); these answers are kept by the page, in the same
//     store as the downloaded Qur'an, filed under the account they belong to
//     and thrown away the moment a different account (or nobody) is signed in.
//   - It does not make changes work offline. Marking a prayer or adding a
//     charity still needs the server, unless the Android app keeps the data on
//     the phone (services/device), which answers before this is ever asked.
//   - It is never used while the server answers. A kept answer is shown only
//     when the request fails for want of a connection, or the server has said
//     nothing for several seconds.
import * as db from './db';
import { localDateKey } from '../../utils/date';

const STORE = 'meta';
const INDEX_KEY = 'answers:index';
const key = (path) => `answer:${path}`;

// Enough for every screen and a fortnight of days; the oldest go first.
const MAX_ANSWERS = 160;
// A whole long surah with several translations is the largest thing the app
// reads. Those are kept by Settings > Downloads, not here.
const MAX_CHARS = 400 * 1000;
// How long the server may stay silent before a kept answer is shown instead.
export const SILENCE_MS = 8000;

// Never kept: who is signed in (the app start keeps its own copy and needs to
// know it is one), anything an admin sees, the phone's own sync, searches,
// anything that must be different every time, and counts that are polled.
const NEVER = [
  /^\/app\/meta/,
  /^\/auth\//,
  /^\/admin\b/,
  /^\/device\//,
  /^\/users\/search/,
  /^\/locations\//,
  /^\/masjids\//,
  /^\/quran\/random-ayah/,
  /^\/notifications\/count/,
  /^\/editions\/previews/,
];

export function keeps(path) {
  return typeof path === 'string' && !NEVER.some((rule) => rule.test(path));
}

// ---- whose answers these are ----

// undefined until the app has said who is signed in; nothing is kept or handed
// back before that.
let owner;
let ready = Promise.resolve();

function ownerOf(session) {
  return session && session.isLoggedIn ? `u:${session.id || session.username || ''}` : 'guest';
}

async function readIndex() {
  const index = await db.get(STORE, INDEX_KEY);
  return index && typeof index === 'object' && index.entries ? index : { owner: null, entries: {} };
}

async function wipe(index) {
  await Promise.all(Object.keys(index.entries).map((path) => db.remove(STORE, key(path))));
}

// One change to the index at a time: it is read, changed and written back.
let queue = Promise.resolve();
function inTurn(work) {
  const next = queue.then(work, work);
  queue = next.catch(() => {});
  return next;
}

// Called with the session at every app start, sign-in and sign-out. Answers
// kept for anybody else are removed before anything is read.
export function setOwner(session) {
  const next = ownerOf(session);
  if (next === owner) return ready;
  owner = next;
  ready = inTurn(async () => {
    const index = await readIndex();
    if (index.owner === next) return;
    await wipe(index);
    await db.put(STORE, INDEX_KEY, { owner: next, entries: {} });
  }).catch(() => {});
  return ready;
}

// ---- keeping and finding ----

// The same answer under a second name, so "today" asked without a date is
// found again under its date, and "this month" under its month.
function alsoKnownAs(path, payload) {
  if (path === '/salah-timings') {
    const day = payload && (payload.dateKey || (payload.details && payload.details.dateKey));
    return day ? `/salah-timings?date=${day}` : null;
  }
  if (path === '/calendar' && payload && payload.hijriMonthNumber && payload.hijriYear) {
    return `/calendar?month=${payload.hijriMonthNumber}&year=${payload.hijriYear}`;
  }
  return null;
}

export function keep(path, payload) {
  if (owner === undefined || !keeps(path) || payload === null || payload === undefined) return Promise.resolve();
  const mine = owner;
  return ready.then(() => inTurn(async () => {
    if (owner !== mine) return;
    let text;
    try { text = JSON.stringify(payload); } catch { return; }
    if (!text || text.length > MAX_CHARS) return;

    const index = await readIndex();
    if (index.owner !== mine) return;
    const at = Date.now();
    const names = [path, alsoKnownAs(path, payload)].filter(Boolean);
    for (const name of names) {
      await db.put(STORE, key(name), { at, payload });
      index.entries[name] = at;
    }

    const all = Object.entries(index.entries).sort((a, b) => b[1] - a[1]);
    for (const [old] of all.slice(MAX_ANSWERS)) {
      await db.remove(STORE, key(old));
      delete index.entries[old];
    }
    await db.put(STORE, INDEX_KEY, index);
  })).catch(() => {});
}

async function read(path) {
  const record = await db.get(STORE, key(path));
  return record && record.payload !== undefined ? record : null;
}

// The kept answer for a request, or null. For today's prayer times asked
// without a date, the answer kept for today's date comes first: the undated
// one may have been kept yesterday.
export async function find(path) {
  if (owner === undefined || !keeps(path)) return null;
  const mine = owner;
  await ready;
  try {
    const index = await readIndex();
    if (owner !== mine || index.owner !== mine) return null;
    const names = path === '/salah-timings'
      ? [`/salah-timings?date=${localDateKey()}`, path]
      : [path];
    for (const name of names) {
      if (!index.entries[name]) continue;
      const record = await read(name);
      if (record) return { at: record.at, payload: fresh(path, record.payload) };
    }
  } catch { /* no storage on this device */ }
  return null;
}

// A kept answer as it stands, or null. Unlike find() it is not announced as
// "on show" and nothing is recalculated.
export async function peek(path) {
  if (owner === undefined) return null;
  await ready;
  try {
    const record = await read(path);
    return record ? record.payload : null;
  } catch {
    return null;
  }
}

// Change a kept answer in place, so it shows what the reader has just done
// before the server has been asked again (services/offline/outbox.js).
// `change` gets the kept payload and may alter it or return a new one. With
// nothing kept for the path there is nothing to change.
export function patch(path, change) {
  if (owner === undefined) return Promise.resolve(false);
  const mine = owner;
  return ready.then(() => inTurn(async () => {
    if (owner !== mine) return false;
    const record = await read(path);
    if (!record) return false;
    const next = change(record.payload);
    await db.put(STORE, key(path), { at: record.at, payload: next === undefined ? record.payload : next });
    return true;
  })).catch(() => false);
}

// Who the kept answers belong to: "u:<id>", "guest", or undefined before the
// app has said.
export function ownerKey() {
  return owner;
}

// Whether an answer is already kept, without reading it.
export async function has(path) {
  if (owner === undefined) return false;
  await ready;
  try {
    const index = await readIndex();
    return index.owner === owner && Boolean(index.entries[path]);
  } catch {
    return false;
  }
}

// Whether an answer was kept since midnight on this device.
export async function keptToday(path) {
  if (owner === undefined) return false;
  await ready;
  try {
    const index = await readIndex();
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    return index.owner === owner && Number(index.entries[path]) >= midnight.getTime();
  } catch {
    return false;
  }
}

// A change to the settings can move the place, the method or the Hijri date,
// so the days kept under the old ones are dropped.
export function forget(prefixes) {
  if (owner === undefined) return Promise.resolve();
  return ready.then(() => inTurn(async () => {
    const index = await readIndex();
    const gone = Object.keys(index.entries).filter((path) => prefixes.some((prefix) => path.startsWith(prefix)));
    if (!gone.length) return;
    for (const path of gone) {
      await db.remove(STORE, key(path));
      delete index.entries[path];
    }
    await db.put(STORE, INDEX_KEY, index);
  })).catch(() => {});
}

// ---- prayer times: the clock moves on after the answer was kept ----

// "5:12 AM", "05:12" or "17:40 (IST)" as minutes since midnight.
function minuteOf(text) {
  const match = /(\d{1,2}):(\d{2})\s*([AaPp][Mm])?/.exec(String(text || ''));
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const half = match[3] ? match[3].toLowerCase() : '';
  if (half === 'pm' && hour < 12) hour += 12;
  if (half === 'am' && hour === 12) hour = 0;
  return hour * 60 + minute;
}

// The day and the minute it is now at the place the times are for.
function nowAt(timezone) {
  const now = new Date();
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || undefined,
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now);
    const part = (type) => parts.find((p) => p.type === type).value;
    return { day: `${part('year')}-${part('month')}-${part('day')}`, minute: Number(part('hour')) * 60 + Number(part('minute')) };
  } catch {
    return { day: localDateKey(), minute: now.getHours() * 60 + now.getMinutes() };
  }
}

// The server says which prayer is on now, which have begun and how long until
// the next change, all as of the moment it answered. Read back hours later
// those would be wrong, so they are worked out again from the kept times, the
// way the server does it (api/services/prayerTimes.js).
export function reclock(details) {
  if (!details || !Array.isArray(details.prayerTimes)) return details;
  const at = {};
  for (const row of details.prayerTimes) at[row.timeType] = minuteOf(row.time);
  const starts = {
    fajr: at.Fajr ?? null,
    dhuhr: at.Dhuhr ?? at.Jummah ?? null,
    asr: at.Asr ?? null,
    maghrib: at.Maghrib ?? null,
    isha: at.Isha ?? null,
  };
  const sunrise = at.Sunrise ?? null;
  const here = nowAt(details.timezone);
  const now = details.dateKey && here.day === details.dateKey ? here.minute : null;

  let activePrayer = null;
  let started = null;
  let nextChangeInMinutes = null;
  if (now !== null) {
    const windows = [
      ['fajr', starts.fajr, sunrise],
      ['dhuhr', starts.dhuhr, starts.asr],
      ['asr', starts.asr, starts.maghrib],
      ['maghrib', starts.maghrib, starts.isha],
      ['isha', starts.isha, 24 * 60],
    ];
    for (const [id, from, to] of windows) {
      if (from === null || to === null) continue;
      if (now >= from && now < to) { activePrayer = id; break; }
    }
    started = Object.fromEntries(
      Object.entries(starts).filter(([, minute]) => minute !== null).map(([id, minute]) => [id, now >= minute])
    );
    const ahead = [sunrise, ...Object.values(starts)].filter((minute) => minute !== null && minute > now);
    nextChangeInMinutes = ahead.length ? Math.min(...ahead) - now : null;
  }
  return { ...details, activePrayer, started, nextChangeInMinutes };
}

function fresh(path, payload) {
  if (path.startsWith('/salah-timings') && payload && payload.details) {
    return { ...payload, details: reclock(payload.details) };
  }
  return payload;
}

// ---- telling the page ----

// What the screen in front of the reader is made of:
//   copy  - at least one thing on it is a kept answer, not the server's
//   at    - when the oldest of those was kept
//   back  - the server has answered something since, so a refresh would help
let status = { copy: false, at: null, back: false };
// The kept answers on show, by the request they stood in for.
const shown = new Map();
let back = false;
const listeners = new Set();

function announce() {
  const times = [...shown.values()];
  if (!times.length) back = false;
  const next = times.length
    ? { copy: true, at: Math.min(...times), back }
    : { copy: false, at: null, back: false };
  if (next.copy === status.copy && next.at === status.at && next.back === status.back) return;
  status = next;
  for (const listener of listeners) {
    try { listener(status); } catch { /* a listener's own problem */ }
  }
}

export function current() {
  return status;
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function copyShown(path, at) {
  shown.set(path, at);
  // The server has just failed to answer, whatever it did a moment ago.
  back = false;
  announce();
}

// The server answered. `path` is the request when it was one of the kept kind:
// that part of the screen is fresh again. Anything else still showing a kept
// answer can now be refreshed.
export function serverAnswered(path) {
  if (path) shown.delete(path);
  if (shown.size) back = true;
  announce();
}

// A new screen starts with nothing kept on it.
export function pageChanged() {
  shown.clear();
  announce();
}

// For tests.
export function resetForTests() {
  owner = undefined;
  ready = Promise.resolve();
  shown.clear();
  back = false;
  status = { copy: false, at: null, back: false };
}
