// A person's private data, kept on the phone.
//
// In the Android app the private modules are answered here instead of by the
// server: the salah log and its customisation, personal challenges, charity,
// stats and dua bookmarks. That is what lets them work without a connection.
// Anything shared with other people still goes to the server.
//
// It is not a setting. The first time an account is used on a phone, its data
// is copied from the account to the phone (one request, so it needs a
// connection once); until that has happened the server answers as it always
// did. A browser, and an older app without the storage bridge, never come
// here.
//
// The answers come from the server's own code (device-core/core.gen.js, built from api/ by
// scripts/build-device-core.cjs), so a page cannot tell the difference. What
// this file adds is where the data lives and when it travels:
//
//   - The account's private data is one JSON file in the app's own storage,
//     written through the Android bridge after every change.
//   - With Cloud sync on (it starts on), a copy is uploaded a couple of
//     minutes after the last change (or as the app goes to the background),
//     and changes made on another device are brought in when the app is
//     opened. This is also the backup: without it the phone holds the only
//     copy.
//   - With Cloud sync off, nothing is sent to the server.
//
// The reader is asked once, after the first copy, whether to keep Cloud sync
// on (components/StoragePrompt.jsx).
//
// If the cloud copy has moved on by the time this phone uploads, the phone
// takes the newer copy and re-applies its own changes on top of it. It can do
// that because, while sync is on, it keeps a list of the changes it has not
// uploaded yet (the journal).

import { localDateKey } from '../../utils/date';
import { t } from '../../i18n';

const FILE_VERSION = 1;
// "Within minutes": two minutes after the last change, and never more than
// five after the first one that has not been uploaded.
const QUIET_MS = 2 * 60 * 1000;
const MAX_WAIT_MS = 5 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const NETWORK_TIMEOUT_MS = 25 * 1000;
// Far more changes than anyone makes between two syncs. Past this the phone
// stops listing them and, if the cloud has changed too, asks which to keep.
const JOURNAL_MAX = 4000;
// A new copy on a phone starts with Cloud sync on: the data is backed up, and
// the website and Telegram keep seeing it, unless the reader says otherwise.
const SYNC_BY_DEFAULT = true;
// How soon to try the first copy again after it could not be made.
const START_RETRY_MS = 60 * 1000;

// The requests this module answers, without the /api prefix.
const PRIVATE = /^\/(challenges|charity|salah|stats|duas\/bookmarks)(\/|\?|$)/;

let account = null;     // { id, username }
let state = null;       // the file's contents, parsed
let engine = null;
let engineLoading = null;
let user = null;        // the account, opened by the engine
let network = null;     // (method, path, body, signal) => payload; set by api.js
let chain = Promise.resolve();
let timer = null;
let syncing = null;
let lastError = '';
let starting = null;    // the first copy being made, while it is
let startError = '';    // why the last attempt failed: offline | signin | storage | engine
let startTimer = null;
const listeners = new Set();

// ---- The phone's storage ---------------------------------------------------

function bridge() {
  const native = typeof window !== 'undefined' ? window.HasanathAndroid : null;
  return native && typeof native.privateRead === 'function' && typeof native.privateWrite === 'function'
    ? native
    : null;
}

function fileName(id) {
  return `account-${id}`;
}

function readFile(id) {
  try {
    const text = bridge().privateRead(fileName(id));
    if (!text) return null;
    const parsed = JSON.parse(text);
    return parsed && parsed.v === FILE_VERSION && parsed.id === id ? parsed : null;
  } catch (err) {
    return null;
  }
}

function writeFile() {
  const ok = bridge().privateWrite(fileName(account.id), JSON.stringify(state));
  if (ok === false) throw new Error('storage');
}

function emit() {
  listeners.forEach((listener) => {
    try { listener(); } catch (err) { /* a listener must not break a save */ }
  });
}

// ---- The engine ------------------------------------------------------------

function loadEngine() {
  if (engine) return Promise.resolve(engine);
  if (!engineLoading) {
    engineLoading = import('../../../device-core/core.gen.js')
      .then((mod) => {
        engine = mod.default || mod;
        return engine;
      })
      .catch(() => {
        engineLoading = null;
        // The engine is one file of the app, fetched the first time it is
        // needed and kept for offline use after that.
        throw new Error('engine');
      });
  }
  return engineLoading;
}

// What a route saved during the request being answered; null if it saved nothing.
let pendingDoc = null;

function openUser() {
  if (state.limits) engine.limits.set(state.limits);
  user = engine.open(state.doc, (next) => { pendingDoc = next; });
}

// One thing at a time. The server gives every request its own copy of the
// account; here there is one, so requests (and a sync swapping the copy for a
// newer one) take turns.
function inTurn(work) {
  const run = chain.then(work, work);
  chain = run.then(() => undefined, () => undefined);
  return run;
}

function idsOf(doc) {
  return {
    challenge: (doc.challenges || []).map((item) => String(item._id)),
    charity: (doc.charities || []).map((item) => String(item._id)),
  };
}

function madeBetween(before, after) {
  const made = [];
  for (const kind of ['challenge', 'charity']) {
    for (const id of after[kind]) {
      if (!before[kind].includes(id)) made.push({ kind, id });
    }
  }
  return made;
}

// A donation has no id of its own; the routes name it by its place in the
// list. If the list has changed underneath a change being re-applied, the
// donation is found again by what it was.
const DONATION_PATH = /^\/charity\/([^/?]+)\/donation\/(\d+)(?:\?|$)/;

function donationAt(doc, path) {
  const found = DONATION_PATH.exec(path);
  if (!found) return null;
  const charity = (doc.charities || []).find((item) => String(item._id) === decodeURIComponent(found[1]));
  const donation = charity && (charity.donations || [])[Number(found[2])];
  return donation
    ? { amount: donation.amount, date: donation.date, note: donation.note || '' }
    : null;
}

function pathForDonation(doc, path, was) {
  const found = DONATION_PATH.exec(path);
  const charity = (doc.charities || []).find((item) => String(item._id) === decodeURIComponent(found[1]));
  const index = charity
    ? (charity.donations || []).findIndex((item) => Number(item.amount) === Number(was.amount)
        && item.date === was.date && (item.note || '') === was.note)
    : -1;
  return index === -1 ? null : `/charity/${found[1]}/donation/${index}`;
}

// ---- Answering requests ----------------------------------------------------

export function available() {
  return Boolean(bridge() && account && account.id);
}

export function isOn() {
  return Boolean(state && state.on);
}

export function handles(method, path) {
  return isOn() && PRIVATE.test(path);
}

// Whether a request is one of the private kind, whoever ends up answering it.
export function isPrivate(path) {
  return PRIVATE.test(path);
}

// Answer one request from the phone's copy. Resolves to { status, body }, or to
// null when the request is not one the engine knows (the caller then asks the
// server, as it would have).
export async function request(method, path, body) {
  await loadEngine();
  return inTurn(async () => {
    if (!isOn()) return null;
    if (!engine.handles(method, `/api${path}`)) return null;
    if (!user) openUser();

    const today = localDateKey();
    const write = method !== 'GET';
    const before = write ? idsOf(state.doc) : null;
    const donation = write ? donationAt(state.doc, path) : null;

    pendingDoc = null;
    let result;
    try {
      result = await engine.handle({ method, path: `/api${path}`, body }, user, today);
    } catch (err) {
      openUser();
      return { status: 500, body: { error: 'failed' } };
    }

    if (!pendingDoc) {
      // Nothing was saved. A refused write may still have touched the copy in
      // memory on its way to being refused; the server would simply drop its
      // copy, so this one is opened afresh.
      if (write) openUser();
      return result;
    }

    const previous = state.doc;
    const journaled = state.journal.length;
    state.doc = pendingDoc;
    pendingDoc = null;
    state.changed = true;
    state.changedAt = Date.now();
    if (state.sync && write && result.status < 400) {
      if (state.journal.length >= JOURNAL_MAX) {
        state.journal = [];
        state.journalComplete = false;
      } else if (state.journalComplete) {
        const entry = { m: method, p: path, d: today };
        if (body !== undefined) entry.b = body;
        const made = madeBetween(before, idsOf(state.doc));
        if (made.length) entry.made = made;
        if (donation) entry.don = donation;
        state.journal.push(entry);
      }
    } else if (!state.sync) {
      state.journalComplete = false;
    }
    if (!state.firstChangeAt) state.firstChangeAt = state.changedAt;

    try {
      writeFile();
    } catch (err) {
      // Not written, so not done: put everything back and say so.
      state.doc = previous;
      state.journal.length = Math.min(state.journal.length, journaled);
      openUser();
      return { status: 507, body: { message: t('Could not save on this phone. Free some storage and try again.') } };
    }

    if (state.sync) schedule();
    emit();
    return result;
  });
}

// The salah customisation as Settings shows it. The rest of /settings still
// comes from the server; this part is the phone's.
export async function salahCustomisation(fromServer) {
  await loadEngine();
  return inTurn(async () => {
    if (!isOn()) return fromServer;
    if (fromServer && fromServer.limits) {
      noteLimits({
        salahCustomPrayers: fromServer.limits.prayers,
        salahCustomOptions: fromServer.limits.options,
      });
    }
    if (!user) openUser();
    return JSON.parse(JSON.stringify(await engine.customisation(user)));
  });
}

function noteLimits(limits) {
  if (!limits || !state) return;
  const next = { ...(state.limits || {}) };
  let changed = false;
  for (const key of ['charitiesPerUser', 'salahCustomPrayers', 'salahCustomOptions']) {
    if (limits[key] === undefined || next[key] === limits[key]) continue;
    next[key] = limits[key];
    changed = true;
  }
  if (!changed) return;
  state.limits = next;
  if (engine) engine.limits.set(next);
  try { writeFile(); } catch (err) { /* kept in memory; written with the next change */ }
}

// ---- The cloud copy --------------------------------------------------------

function ask(method, path, body) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const stop = controller ? setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS) : null;
  return network(method, path, body, controller ? controller.signal : undefined)
    .finally(() => { if (stop) clearTimeout(stop); });
}

// The phone's file holds a little more than the copy that travels (the account
// it belongs to, and every field's default), so a downloaded copy is passed
// through the engine once to take that shape.
function docFrom(data) {
  const seed = {
    _id: account.id,
    username: account.username || undefined,
    salahLog: data.salahLog || [],
    challenges: data.challenges || [],
    charities: data.charities || [],
    bookmarkDuas: data.bookmarkDuas || [],
    settings: { ...(data.salah || {}) },
  };
  return engine.toStored(engine.open(seed));
}

function adopt(remote) {
  state.doc = docFrom(remote.data);
  state.baseRev = remote.rev;
  state.changed = false;
  state.firstChangeAt = 0;
  state.journal = [];
  state.journalComplete = Boolean(state.sync);
  state.needsChoice = false;
  state.syncedAt = Date.now();
  if (remote.limits) state.limits = { ...(state.limits || {}), ...remote.limits };
  writeFile();
  openUser();
}

// Put this phone's unsent changes on top of a newer cloud copy.
async function replayOnto(remote) {
  let doc = docFrom(remote.data);
  let copy = engine.open(doc, (next) => { doc = next; });
  for (const entry of state.journal) {
    let path = entry.p;
    if (entry.don) {
      path = pathForDonation(doc, entry.p, entry.don);
      // The donation is no longer there (removed on the other device).
      if (!path) continue;
    }
    const before = idsOf(doc);
    const held = doc;
    let result;
    try {
      result = await engine.handle({ method: entry.m, path: `/api${path}`, body: entry.b }, copy, entry.d);
    } catch (err) {
      result = { status: 500 };
    }
    if (result.status >= 400) {
      // It no longer applies - say, a check-in on a challenge that was deleted
      // on the other device. Dropped, and the copy opened clean again.
      doc = held;
      copy = engine.open(doc, (next) => { doc = next; });
      continue;
    }
    if (entry.made) {
      // Give what this change created the id it had here the first time, so
      // the changes after it still find it.
      const made = madeBetween(before, idsOf(doc));
      let renamed = false;
      for (const kind of ['challenge', 'charity']) {
        const wanted = entry.made.filter((item) => item.kind === kind);
        const got = made.filter((item) => item.kind === kind);
        for (let i = 0; i < Math.min(wanted.length, got.length); i += 1) {
          if (engine.restoreId(copy, kind, got[i].id, wanted[i].id)) renamed = true;
        }
      }
      if (renamed) await copy.save();
    }
  }
  state.doc = doc;
  state.baseRev = remote.rev;
  if (remote.limits) state.limits = { ...(state.limits || {}), ...remote.limits };
  writeFile();
  openUser();
}

// Upload this phone's copy. Returns 'done', or 'choice' when both sides have
// changed and the phone has no list of its own changes to re-apply.
async function upload({ force = false } = {}) {
  await loadEngine();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const sent = await inTurn(async () => {
      if (!user) openUser();
      return {
        baseRev: state.baseRev,
        data: engine.snapshot.read(user),
        journaled: state.journal.length,
        changedAt: state.changedAt || 0,
      };
    });

    let answer;
    try {
      answer = await ask('PUT', '/device/snapshot', { baseRev: sent.baseRev, data: sent.data, force: force || undefined });
    } catch (err) {
      if (!err || err.status !== 409 || !err.body || !err.body.data) throw err;
      const remote = err.body;
      const outcome = await inTurn(async () => {
        if (state.sync && state.journalComplete) {
          await replayOnto(remote);
          return 'again';
        }
        state.needsChoice = true;
        writeFile();
        return 'choice';
      });
      emit();
      if (outcome === 'choice') return 'choice';
      continue;
    }

    await inTurn(async () => {
      state.baseRev = answer.rev;
      // Changes made while the upload was in the air are still to be sent.
      state.journal = state.journal.slice(sent.journaled);
      const changedSince = (state.changedAt || 0) > sent.changedAt;
      state.changed = changedSince;
      state.firstChangeAt = changedSince ? state.changedAt : 0;
      state.journalComplete = Boolean(state.sync);
      state.needsChoice = false;
      state.syncedAt = Date.now();
      writeFile();
    });
    emit();
    return 'done';
  }
  throw new Error('sync-busy');
}

// Bring this phone and the cloud to the same copy. `keep` is the reader's
// answer when both have changed and it cannot be worked out: 'phone' or
// 'cloud'. Returns 'done' or 'choice'.
async function reconcile(keep) {
  await loadEngine();

  if (keep === 'cloud') {
    const full = await ask('GET', '/device/snapshot');
    await inTurn(async () => adopt(full));
    emit();
    return 'done';
  }
  if (keep === 'phone') return upload({ force: true });

  // This phone has changes: send them. If the cloud has moved on, the server
  // answers with its copy and upload() deals with it, so one request does for
  // both the common case and the rare one.
  if (state.changed || state.needsChoice) return upload();

  // Nothing to send: see whether another device has changed anything.
  const remote = await ask('GET', `/device/snapshot?rev=${encodeURIComponent(state.baseRev)}`);
  await inTurn(async () => {
    if (remote.limits) noteLimits(remote.limits);
    // A change made while that request was in the air goes up with the next
    // sync, which will meet the newer cloud copy then.
    if (remote.unchanged || state.changed) {
      if (remote.unchanged) { state.syncedAt = Date.now(); writeFile(); }
      return;
    }
    adopt(remote);
  });
  emit();
  return 'done';
}

function schedule() {
  if (timer) clearTimeout(timer);
  if (!isOn() || !state.sync || !state.changed) return;
  const sinceFirst = Date.now() - (state.firstChangeAt || Date.now());
  const wait = Math.max(1000, Math.min(QUIET_MS, MAX_WAIT_MS - sinceFirst));
  timer = setTimeout(() => { syncNow().catch(() => {}); }, wait);
}

// Sync, if sync is on. Safe to call at any time; calls made while one is
// running share its result.
export function syncNow(keep) {
  if (!isOn() || !state.sync || !network) return Promise.resolve('off');
  if (syncing) return syncing;
  if (timer) { clearTimeout(timer); timer = null; }
  syncing = reconcile(keep)
    .then((outcome) => {
      lastError = '';
      return outcome;
    })
    .catch((err) => {
      lastError = err && err.status === 401
        ? t('Sign in again to sync.')
        : t('Could not reach your account. Your changes are safe on this phone and will sync later.');
      // Try again later without being asked.
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { syncNow().catch(() => {}); }, RETRY_MS);
      throw err;
    })
    .finally(() => {
      syncing = null;
      emit();
    });
  emit();
  return syncing;
}

// ---- Starting, and the one switch ------------------------------------------

// Take a copy of what the account holds and keep it on the phone from here
// on. Needs a connection, once.
async function turnOn() {
  if (!available()) throw new Error('unavailable');
  if (isOn()) return;
  const forId = account.id;
  await loadEngine();
  const remote = await ask('GET', '/device/snapshot');
  // Somebody else signed in (or out) while that was in the air.
  if (!account || account.id !== forId) throw new Error('changed');
  await inTurn(async () => {
    if (isOn()) return;
    state = {
      v: FILE_VERSION,
      id: account.id,
      on: true,
      sync: SYNC_BY_DEFAULT,
      // Not yet asked whether to keep Cloud sync on.
      asked: false,
      doc: null,
      baseRev: remote.rev,
      changed: false,
      changedAt: 0,
      firstChangeAt: 0,
      journal: [],
      journalComplete: SYNC_BY_DEFAULT,
      needsChoice: false,
      syncedAt: SYNC_BY_DEFAULT ? Date.now() : 0,
      startedAt: Date.now(),
      limits: remote.limits || null,
    };
    if (state.limits) engine.limits.set(state.limits);
    state.doc = docFrom(remote.data);
    try {
      writeFile();
    } catch (err) {
      state = null;
      user = null;
      throw err;
    }
    openUser();
  });
}

// Make the first copy, if this account does not have one on the phone yet.
// Called when the app learns who is signed in, when the network returns, and
// on a timer after a failure; a call while one is running joins it.
function begin() {
  if (starting) return starting;
  if (isOn() || !available() || !network) return Promise.resolve();
  if (startTimer) { clearTimeout(startTimer); startTimer = null; }
  const forId = account.id;
  starting = turnOn()
    .then(() => { startError = ''; })
    .catch((err) => {
      if (!account || account.id !== forId) return;
      if (err && err.status === 401) startError = 'signin';
      else if (err && (err.message === 'storage' || err.message === 'engine')) startError = err.message;
      else startError = 'offline';
      // Signed out on the server: nothing to retry until somebody signs in.
      if (startError !== 'signin') startTimer = setTimeout(() => { begin(); }, START_RETRY_MS);
    })
    .finally(() => {
      starting = null;
      emit();
    });
  emit();
  return starting;
}

export function retryStart() {
  return begin();
}

// For a request of the private kind made in the moment the first copy is
// being taken: wait for it (not for long), so the request is answered by
// whoever will hold the data, and no change slips in between the copy being
// read and the phone taking over.
export function whenStarted(patience = 8000) {
  if (!starting) return Promise.resolve();
  return Promise.race([
    starting.catch(() => {}),
    new Promise((resolve) => { setTimeout(resolve, patience); }),
  ]);
}

// The reader's answer to "keep a backup in your account?", asked once per
// account on a phone: whether they want Cloud sync on. Returns 'done', or
// 'choice' when turning it on found the phone and the account holding
// different data and the reader has to say which to keep (Settings > Storage
// and sync shows that). Turning it on needs the server; if that fails the
// error is thrown and the question stays unanswered, to be asked again.
export async function answerAsk(wantSync) {
  if (!isOn()) return 'done';
  let outcome = 'done';
  if (Boolean(wantSync) !== Boolean(state.sync)) outcome = await setSync(Boolean(wantSync));
  await inTurn(async () => {
    state.asked = true;
    writeFile();
  });
  emit();
  return outcome;
}

// Turn Cloud sync on or off. Turning it on brings the two copies together
// first. Returns 'done' or 'choice'.
export async function setSync(on, keep) {
  if (!isOn()) return 'done';
  if (!on) {
    await inTurn(async () => {
      if (timer) { clearTimeout(timer); timer = null; }
      state.sync = false;
      state.journal = [];
      state.journalComplete = false;
      state.needsChoice = false;
      writeFile();
    });
    lastError = '';
    emit();
    return 'done';
  }
  const outcome = await reconcile(keep);
  if (outcome !== 'done') return outcome;
  await inTurn(async () => {
    state.sync = true;
    state.journal = [];
    state.journalComplete = !state.changed;
    writeFile();
  });
  lastError = '';
  emit();
  if (state.changed) schedule();
  return 'done';
}

export function status() {
  return {
    available: available(),
    on: isOn(),
    // The first copy: being made now, or why it could not be made.
    starting: Boolean(starting),
    startError: isOn() ? '' : startError,
    // The reader has not yet been asked whether to keep Cloud sync on.
    ask: Boolean(state && state.on && state.asked === false),
    sync: Boolean(state && state.sync),
    changed: Boolean(state && state.changed),
    needsChoice: Boolean(state && state.needsChoice),
    syncing: Boolean(syncing),
    syncedAt: state ? state.syncedAt || 0 : 0,
    changedAt: state ? state.changedAt || 0 : 0,
    error: lastError,
  };
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// ---- Wiring ----------------------------------------------------------------

// api.js hands over its way of reaching the server, so this module never has
// to import api.js back.
export function connect(send) {
  network = send;
}

// Called by the shell whenever it learns who is signed in (including from the
// copy of that it keeps for an offline start). Reading the file is immediate,
// so by the time a page asks for anything the answer to "is this phone keeping
// the data?" is already known.
export function setAccount(session) {
  const id = session && session.isLoggedIn && session.id ? String(session.id) : null;
  if (account && account.id === id) {
    if (account && session) account.username = session.username || account.username;
    // The same account, still without its copy on this phone (the last try
    // failed, or the session had run out): try again now.
    if (id && bridge() && !isOn()) begin();
    return;
  }
  if (timer) { clearTimeout(timer); timer = null; }
  if (startTimer) { clearTimeout(startTimer); startTimer = null; }
  account = id ? { id, username: (session && session.username) || '' } : null;
  state = null;
  user = null;
  lastError = '';
  startError = '';
  if (id && bridge()) {
    const stored = readFile(id);
    if (stored && stored.on && stored.doc) {
      state = stored;
      if (!Array.isArray(state.journal)) state.journal = [];
      // A copy made when this was still a switch has no record of the
      // question. With Cloud sync on there is nothing to ask. With it off the
      // phone holds the only copy, which is exactly what the question is
      // about, so its owner is asked once like everybody else.
      if (state.asked === undefined) state.asked = Boolean(state.sync);
      // Fetch the engine now rather than on the first tap, and while there is
      // a connection to fetch it with.
      loadEngine().catch(() => {});
      if (state.sync) setTimeout(() => { syncNow().catch(() => {}); }, 2500);
    } else {
      // No copy on this phone yet: make it now. Until it is made the server
      // answers, as it always did.
      begin();
    }
  }
  emit();
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (!isOn() || !state.sync) return;
    // Going to the background: send what is waiting, now, while the app is
    // still running. Coming back: look for changes from another device.
    if (document.visibilityState === 'hidden') {
      if (state.changed) syncNow().catch(() => {});
    } else {
      syncNow().catch(() => {});
    }
  });
  window.addEventListener('online', () => {
    if (isOn() && state.sync && state.changed) syncNow().catch(() => {});
    // The first copy could not be made without a connection: now it can.
    if (!isOn() && available()) begin();
  });
}
