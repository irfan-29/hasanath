// Changes made without a connection, kept on this device and sent, in order,
// when there is one.
//
// Only changes that are the reader's own, simple, and safe to send late are
// allowed to wait (RULES below): where they stopped reading, a favourite ayah,
// a bookmark, the recitation's position and reciter. Each one also changes the
// answers kept on this device (answers.js), so the screen shows it at once and
// keeps showing it, connection or not.
//
// What may NOT wait, and why:
//   - anything whose answer the page needs from the server (a streak, a total,
//     a new record's id): salah, challenges and charity. Those work offline
//     in the Android app, which keeps that data on the phone and runs the
//     server's own rules there (services/device).
//   - anything involving other people or the account itself: posts, friends,
//     sign-in, passwords, settings. Sent late they could fail or surprise.
//
// The waiting list belongs to one account, like the kept answers: a different
// account, or nobody, signed in means it is discarded unsent.
import * as db from './db';
import * as answers from './answers';

const STORE = 'meta';
const KEY = 'outbox';
const MAX_WAITING = 400;
const MAX_TRIES = 5;
const LAST_READ_KEPT = 5; // MAX_LAST_READ in api/services/userData.js

const int = (value) => {
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
};

// ---- what may wait, and what it looks like meanwhile ----
//
// Each rule:
//   match(path, body)  -> the details it needs, or null when this is not its
//                         request (or the request is not valid enough to keep)
//   signedIn           -> only for a signed-in reader (the server refuses
//                         guests, so keeping it would only fail later)
//   key(details)       -> changes with the same key replace one another; with
//                         `cancels`, a second one undoes the first instead
//   local(details, known) -> change the kept answers and give back what the
//                         server would have answered. `known` is the server's
//                         own answer when the change did reach it.
const RULES = [
  {
    // Where the reader stopped in a surah. The newest position for a surah is
    // the only one worth sending.
    name: 'last-read',
    method: 'POST',
    match(path, body) {
      if (path !== '/quran/last-read') return null;
      const surahNo = int(body && body.surahNo);
      const ayahNo = int(body && body.ayahNo);
      if (!surahNo || surahNo < 1 || surahNo > 114 || !ayahNo || ayahNo < 1 || ayahNo > 300) return null;
      return { surahNo, ayahNo };
    },
    key: ({ surahNo }) => `last-read:${surahNo}`,
    async local({ surahNo, ayahNo }) {
      const lastRead = { surahNo, ayahNo };
      await answers.patch('/quran/index', (index) => {
        const others = (index.lastReadHistory || []).filter((row) => Number(row.surahNo) !== surahNo);
        index.lastReadHistory = [lastRead, ...others].slice(0, LAST_READ_KEPT);
        index.lastReadSurahs = index.lastReadHistory.map((row) => `${row.surahNo}:${row.ayahNo}`);
      });
      await answers.patch(`/quran/surah/${surahNo}/state`, (state) => { state.lastRead = lastRead; });
      await answers.patch(`/quran/surah/${surahNo}`, (surah) => { surah.lastRead = lastRead; });
      return { lastRead };
    },
  },
  {
    // The recitation's position, and closing the player. Only the latest
    // matters, whichever of the two it was.
    name: 'audio-position',
    method: 'POST',
    match(path, body) {
      if (path !== '/quran/progress') return null;
      const surahNo = int(body && body.surahNo);
      const time = Number(body && body.time);
      if (!surahNo || surahNo < 1 || surahNo > 114 || !Number.isFinite(time) || time < 0) return null;
      return { surahNo, time };
    },
    key: () => 'audio-position',
    async local({ surahNo, time }) {
      await answers.patch('/quran/progress', (kept) => {
        if (kept.track && Number(kept.track.surahNo) === surahNo) kept.track.startAt = time;
      });
      return { ok: true };
    },
  },
  {
    name: 'audio-closed',
    method: 'DELETE',
    match: (path) => (path === '/quran/progress' ? {} : null),
    key: () => 'audio-position',
    async local() {
      await answers.patch('/quran/progress', () => ({ track: null }));
      return { ok: true };
    },
  },
  {
    name: 'reciter',
    method: 'POST',
    match(path, body) {
      if (path !== '/quran/reciter') return null;
      const reciter = String((body && body.reciter) || '');
      return reciter ? { reciter } : null;
    },
    key: () => 'reciter',
    async local({ reciter }) {
      await answers.patch('/quran/index', (index) => { index.activeReciter = reciter; });
      return { ok: true };
    },
  },
  {
    // A favourite ayah. A toggle: sent twice it would undo itself, so a second
    // tap on the same ayah while waiting removes the first from the list.
    name: 'favourite-ayah',
    method: 'POST',
    signedIn: true,
    cancels: true,
    match(path, body) {
      if (path !== '/quran/favourites/toggle') return null;
      const surahNo = int(body && body.surahNo);
      const ayahNo = int(body && body.ayahNo);
      if (!surahNo || surahNo < 1 || surahNo > 114 || !ayahNo || ayahNo < 1 || ayahNo > 300) return null;
      return { surahNo, ayahNo };
    },
    key: ({ surahNo, ayahNo }) => `favourite:${surahNo}:${ayahNo}`,
    async local({ surahNo, ayahNo }, known) {
      const mark = `${surahNo}:${ayahNo}`;
      const same = (entry) => Number(entry.surahNo) === surahNo && Number(entry.ayahNo) === ayahNo;
      const list = await answers.peek('/quran/favourites');
      const state = await answers.peek(`/quran/surah/${surahNo}/state`);
      const wasOn = list && Array.isArray(list.entries)
        ? list.entries.some(same)
        : Boolean(state && (state.favouriteKeys || []).includes(mark));
      const on = known && typeof known.favorited === 'boolean' ? known.favorited : !wasOn;

      const index = await answers.peek('/quran/index');
      const named = index && Array.isArray(index.surahs) ? index.surahs[surahNo - 1] : null;
      await answers.patch('/quran/favourites', (kept) => {
        const rest = (kept.entries || []).filter((entry) => !same(entry));
        // The words of the ayah are filled in by the server the next time the
        // list is read; until then the card shows the reference.
        kept.entries = on
          ? [{
            surahNo,
            ayahNo,
            surahName: (named && named.surahName) || `Surah ${surahNo}`,
            surahNameArabic: (named && named.surahNameArabic) || '',
            arabicText: '',
            translationText: '',
            translationLabel: '',
          }, ...rest]
          : rest;
      });
      const setKeys = (kept) => {
        const keys = (kept.favouriteKeys || []).filter((k) => k !== mark);
        kept.favouriteKeys = on ? [...keys, mark] : keys;
      };
      await answers.patch(`/quran/surah/${surahNo}/state`, setKeys);
      await answers.patch(`/quran/surah/${surahNo}`, setKeys);
      return { ok: true, favorited: on, surahNo, ayahNo };
    },
  },
  {
    name: 'hadith-bookmark',
    method: 'POST',
    signedIn: true,
    cancels: true,
    match(path, body) {
      if (path !== '/hadiths/bookmarks/toggle') return null;
      const collection = String((body && body.collection) || '');
      const number = int(body && body.number);
      if (!collection || !number || number < 1) return null;
      return { collection, number };
    },
    key: ({ collection, number }) => `hadith:${collection}:${number}`,
    async local({ collection, number }, known) {
      const same = (entry) => entry.collection === collection && Number(entry.number) === number;
      const list = await answers.peek('/hadiths/bookmarks');
      const wasOn = Boolean(list && (list.entries || []).some(same));
      const on = known && typeof known.bookmarked === 'boolean' ? known.bookmarked : !wasOn;
      await answers.patch('/hadiths/bookmarks', (kept) => {
        const rest = (kept.entries || []).filter((entry) => !same(entry));
        kept.entries = on ? [{ collection, number }, ...rest] : rest;
      });
      return { ok: true, bookmarked: on, collection, number };
    },
  },
  {
    name: 'dua-bookmark',
    method: 'POST',
    signedIn: true,
    cancels: true,
    match(path, body) {
      if (path !== '/duas/bookmarks/toggle') return null;
      const id = String((body && body.id) || '');
      return id ? { id } : null;
    },
    key: ({ id }) => `dua:${id}`,
    async local({ id }, known) {
      const list = await answers.peek('/duas/bookmarks');
      const wasOn = Boolean(list && (list.ids || []).map(String).includes(id));
      const on = known && typeof known.bookmarked === 'boolean' ? known.bookmarked : !wasOn;
      await answers.patch('/duas/bookmarks', (kept) => {
        const rest = (kept.ids || []).filter((other) => String(other) !== id);
        kept.ids = on ? [...rest, id] : rest;
      });
      return { ok: true, bookmarked: on, id };
    },
  },
];

// The rule a change falls under, with its details; or null when it has to
// reach the server now or fail.
export function ruleFor(method, path, body) {
  const owner = answers.ownerKey();
  if (owner === undefined) return null;
  for (const rule of RULES) {
    if (rule.method !== method) continue;
    if (rule.signedIn && !String(owner).startsWith('u:')) continue;
    const details = rule.match(path, body);
    if (details) {
      return {
        name: rule.name,
        key: rule.key(details),
        cancels: Boolean(rule.cancels),
        local: (known) => rule.local(details, known).catch(() => null),
      };
    }
  }
  return null;
}

// ---- the waiting list ----

// How many are waiting, known without asking the store, so every request can
// check it for free.
let waiting = 0;
let loadedFor;

let queue = Promise.resolve();
function inTurn(work) {
  const next = queue.then(work, work);
  queue = next.catch(() => {});
  return next;
}

async function readList() {
  const owner = answers.ownerKey();
  const record = await db.get(STORE, KEY);
  if (!record || record.owner !== owner || !Array.isArray(record.items)) return [];
  return record.items;
}

async function writeList(items) {
  waiting = items.length;
  await db.put(STORE, KEY, { owner: answers.ownerKey(), items });
}

// Called when the app learns who is signed in (after answers.setOwner). What
// was waiting for somebody else is dropped.
export function load() {
  const owner = answers.ownerKey();
  if (owner === loadedFor) return queue;
  loadedFor = owner;
  return inTurn(async () => {
    const record = await db.get(STORE, KEY);
    if (record && record.owner !== owner) {
      await db.remove(STORE, KEY);
      waiting = 0;
      return;
    }
    waiting = record && Array.isArray(record.items) ? record.items.length : 0;
  }).catch(() => { waiting = 0; });
}

export function count() {
  return waiting;
}

// Resolves once the list has been read after the app start, so the first
// requests of a session do not mistake "not read yet" for "nothing waiting".
export function whenLoaded() {
  return loadedFor === undefined ? Promise.resolve() : queue;
}

let serial = 0;
// The change being sent right now. It may already have reached the server, so
// it can no longer be undone or replaced by taking it off the list.
let inFlight = null;

export function add(rule, method, path, body) {
  return inTurn(async () => {
    let items = await readList();
    const earlier = items.some((item) => item.key === rule.key && item.id !== inFlight);
    items = items.filter((item) => item.key !== rule.key || item.id === inFlight);
    // A toggle that was already waiting is undone by the second tap: neither
    // needs sending.
    if (!(rule.cancels && earlier)) {
      serial += 1;
      items.push({ id: `${Date.now()}-${serial}`, key: rule.key, method, path, body: body || null, at: Date.now(), tries: 0 });
    }
    await writeList(items.slice(-MAX_WAITING));
  }).catch(() => {});
}

// ---- sending ----

let sending = null;

// Send what is waiting, oldest first. `send(item)` makes the request;
// `unreachable(err)` says whether a failure was the connection (stop, try
// again later) or the server refusing (that change can never succeed: drop
// it). One run at a time; a second caller gets the run in progress.
export function flush(send, unreachable) {
  if (sending) return sending;
  if (!waiting) return Promise.resolve();
  sending = (async () => {
    for (;;) {
      const items = await inTurn(readList).catch(() => []);
      const item = items[0];
      if (!item) break;
      let outcome = 'sent';
      inFlight = item.id;
      try {
        await send(item);
      } catch (err) {
        if (unreachable(err)) outcome = 'later';
        else if (err && (err.status === 429 || err.status >= 500)) outcome = 'retry';
        else outcome = 'refused';
      }
      inFlight = null;
      if (outcome === 'later') break;
      const stop = await inTurn(async () => {
        const now = await readList();
        const at = now.findIndex((other) => other.id === item.id);
        if (at === -1) return false;
        if (outcome === 'retry') {
          now[at] = { ...now[at], tries: (now[at].tries || 0) + 1 };
          if (now[at].tries >= MAX_TRIES) now.splice(at, 1);
          await writeList(now);
          return true;
        }
        now.splice(at, 1);
        await writeList(now);
        return false;
      }).catch(() => true);
      if (stop) break;
    }
  })().finally(() => { sending = null; });
  return sending;
}

// For a read that should include what was waiting: let a send in progress (or
// one started now) finish first, but never hold the page for long.
export function settle(send, unreachable, patience = 4000) {
  if (!waiting) return Promise.resolve();
  return Promise.race([
    flush(send, unreachable).catch(() => {}),
    new Promise((resolve) => { setTimeout(resolve, patience); }),
  ]);
}

// For tests.
export function resetForTests() {
  waiting = 0;
  loadedFor = undefined;
  sending = null;
  inFlight = null;
}
