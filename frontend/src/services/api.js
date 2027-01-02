// Thin fetch wrapper over the backend.
//
// Same-origin on purpose. The frontend calls /api/* on its own domain and Vercel
// rewrites those to the Express backend, so requests never leave the origin and
// the session cookie plus the signed guest cookie are sent automatically.
//
// This is the one deliberate divergence from the nafahperfumes frontend, which
// points axios straight at the backend URL with `withCredentials: false` and a
// Bearer token in localStorage. That is fine there because it has no cookies;
// this app does, and a cross-origin call would force SameSite=None and break
// the guest store that holds a signed-out visitor's data.

// The local calendar day rides on every request. The API runs in UTC, so a
// reader in India at 02:00 used to have their "today" read as yesterday; the
// header lets the server file the day where the reader actually is.
import { localDateKey } from '../utils/date';
import * as offlineQuran from './offline/quran';
import * as offlineHadith from './offline/hadith';
import { storedTranslationIds, storedHadith } from './offline/downloads';
import * as device from './device';
import * as answers from './offline/answers';
import { keepAgain } from './offline/ahead';
import * as outbox from './offline/outbox';
import { t } from '../i18n';

const BASE = '/api';

class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

// What a refused request becomes, whoever refused it: the server, or the phone
// answering for the data it keeps (services/device).
function failure(status, payload) {
  // Prefer the human-readable message; fall back to something that does not
  // just repeat the status code, which told the reader nothing.
  const raw = payload && (payload.message || payload.error);
  const fallback = status >= 500
    ? t('Something went wrong on our side. Please try again.')
    : t('Request failed ({status})', { status });
  const message = (typeof raw === 'string' && raw && raw !== 'failed') ? raw : fallback;
  return new ApiError(message, status, payload);
}

async function request(path, { method = 'GET', body, formData, signal, direct = false } = {}) {
  // In the Android app the private modules are answered from the phone and
  // never reach the network (services/device). So are a guest's, anywhere:
  // without an account they are kept on the device alone. `direct` is how the
  // phone's own sync asks for the server.
  // In the moment the phone is taking its first copy of the account's private
  // data, a private request waits for it, so that whoever answers this one
  // goes on holding the data.
  if (!direct && !formData && device.isPrivate(path)) await device.whenStarted();

  if (!direct && !formData && device.handles(method, path)) {
    let local;
    try {
      local = await device.request(method, path, body);
    } catch (err) {
      throw new ApiError(t('Could not open your data on this device. Connect to the internet once and try again.'), 0, null);
    }
    if (local) {
      if (local.status >= 400) throw failure(local.status, local.body);
      return local.body;
    }
  }

  // What the app reads is kept on this device as it arrives, and stands in
  // when the server cannot be reached (services/offline/answers.js). Never for
  // the phone's own sync, which must see the server or fail.
  // A change that is the reader's own and safe to send late (where they
  // stopped reading, a favourite, a bookmark) does not fail for want of a
  // connection: it is kept and sent later (services/offline/outbox.js).
  const mayWait = !direct && !formData && method !== 'GET' ? outbox.ruleFor(method, path, body) : null;
  if (mayWait) return orWait(mayWait, path, { method, body, signal });

  const kept = method === 'GET' && !direct && !formData && answers.keeps(path);

  // What was changed offline goes first, so this answer includes it. Never
  // for long: with no connection the kept answer is shown anyway.
  if (kept) {
    await outbox.whenLoaded();
    if (outbox.count()) await outbox.settle(sendWaiting, unreachable);
  }

  let payload;
  let fromCopy = false;
  if (kept) {
    ({ payload, fromCopy } = await orKeptAnswer(path, signal, () => fromServer(path, { method, body, formData, signal })));
  } else {
    payload = await fromServer(path, { method, body, formData, signal });
  }

  // Any answer from the server means it can be reached again.
  if (!direct && !fromCopy) {
    answers.serverAnswered(kept ? path : null);
    if (outbox.count()) flushWaiting();
  }

  // Settings come from the server, except the salah customisation when the
  // phone keeps the salah log: the prayers and values belong with the log.
  if (!direct && method === 'GET' && path === '/settings' && payload && payload.salah && device.isOn()) {
    try {
      payload.salah = await device.salahCustomisation(payload.salah);
    } catch (err) { /* the server's answer stands */ }
  }

  // In the Android app, prayer reminders are scheduled on the phone from the
  // user's Salah Timings settings. A settings save or a sign-in/out can change
  // the location, method or account, so let the app re-schedule them.
  if (method !== 'GET' && (path.startsWith('/settings') || path.startsWith('/auth/'))) {
    try {
      const native = typeof window !== 'undefined' && window.HasanathAndroid;
      if (native && typeof native.refreshPrayerReminders === 'function') native.refreshPrayerReminders();
    } catch (err) { /* not in the app, or an older app version */ }
  }

  // A settings save can move the place, the method or the Hijri date: the days
  // kept under the old ones would be wrong.
  if (!direct && method !== 'GET' && path.startsWith('/settings')) {
    answers.forget(['/salah-timings', '/calendar']).then(keepAgain);
  }

  return payload;
}

// One waiting change, sent as it was made.
function sendWaiting(item) {
  return fromServer(item.path, { method: item.method, body: item.body || undefined });
}

// Send whatever is waiting; safe to call at any time and as often as wanted.
export function flushWaiting() {
  return outbox.flush(sendWaiting, unreachable).catch(() => {});
}

// A change that may wait. With a connection it goes to the server as always.
// Without one (or with earlier changes still waiting, which must arrive
// first) it joins the waiting list. Either way the answers kept on this
// device are changed to match, and the page gets the answer the server gives.
async function orWait(rule, path, { method, body, signal }) {
  if (!outbox.count()) {
    try {
      const payload = await fromServer(path, { method, body, signal });
      answers.serverAnswered(null);
      await rule.local(payload);
      return payload;
    } catch (err) {
      if (!unreachable(err, signal)) throw err;
    }
  }
  await outbox.add(rule, method, path, body);
  const answer = await rule.local();
  flushWaiting();
  if (!answer) throw new ApiError('offline', 0, null);
  return answer;
}

// A failure that says nothing about the request itself: no connection, or the
// hosting platform between us and the server not answering.
function unreachable(err, signal) {
  if (signal && signal.aborted) return false;
  if (err instanceof ApiError) return [502, 503, 504].includes(err.status);
  return err instanceof TypeError;
}

// The server's answer; or, when it cannot be reached or stays silent, the
// answer kept from last time, if there is one. Otherwise the failure stands.
async function orKeptAnswer(path, signal, ask) {
  const asked = ask();
  const SILENT = {};
  let timer;
  const silence = new Promise((resolve) => { timer = setTimeout(() => resolve(SILENT), answers.SILENCE_MS); });
  const showCopy = (copy) => {
    answers.copyShown(path, copy.at);
    // Marked (invisibly to JSON, so it is never stored or sent) for the few
    // callers that must know the server did not see this request.
    if (copy.payload && typeof copy.payload === 'object') {
      Object.defineProperty(copy.payload, 'fromKeptAnswer', { value: true, enumerable: false });
    }
    return { payload: copy.payload, fromCopy: true };
  };

  try {
    const first = await Promise.race([asked, silence]);
    if (first !== SILENT) {
      answers.keep(path, first);
      return { payload: first, fromCopy: false };
    }
    // Silent for several seconds. With something kept, show that; the answer
    // is still worth having when it does arrive, for next time.
    const copy = await answers.find(path);
    if (copy) {
      asked.then((late) => {
        answers.keep(path, late);
        answers.serverAnswered(null);
      }).catch(() => {});
      return showCopy(copy);
    }
    const late = await asked;
    answers.keep(path, late);
    return { payload: late, fromCopy: false };
  } catch (err) {
    if (!unreachable(err, signal)) throw err;
    const copy = await answers.find(path);
    if (!copy) throw err;
    return showCopy(copy);
  } finally {
    clearTimeout(timer);
  }
}

async function fromServer(path, { method = 'GET', body, formData, signal, retried = false } = {}) {
  const response = await fetch(BASE + path, {
    method,
    // Explicit even though same-origin: it documents the requirement and keeps
    // this working if the backend is ever called cross-origin.
    credentials: 'same-origin',
    // The server sends no-store on every API answer. Repeating it here means a
    // browser that ignored the header (or a proxy that stripped it) still
    // cannot hand one account's settings to the next request.
    cache: 'no-store',
    // A FormData body must not get a Content-Type header: the browser adds the
    // multipart boundary itself, and overriding it would make the upload
    // unparseable on the server.
    headers: {
      'X-Local-Day': localDateKey(),
      // Which of the two the reader is using: the Android app adds an object
      // to the page that a browser does not have. The admin's users list
      // shows it; nothing is decided by it.
      'X-Hasanath-Client': typeof window !== 'undefined' && window.HasanathAndroid ? 'android' : 'web',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: formData || (body ? JSON.stringify(body) : undefined),
    signal,
  });

  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch (err) {
      // A non-JSON body means we hit a page route rather than an API route.
      // Surfacing it as an error is more useful than silently passing on HTML.
      throw new ApiError(`Unexpected non-JSON response (${response.status})`, response.status, text.slice(0, 200));
    }
  }

  if (!response.ok) {
    // 502/503/504 from the platform are usually a cold start or a deploy blip,
    // not a real answer. Retrying a GET once turns "Request failed" into a
    // slightly slower page. Writes are never retried: they may have landed.
    if (!retried && method === 'GET' && [502, 503, 504].includes(response.status)) {
      await new Promise((resolve) => setTimeout(resolve, 700));
      return fromServer(path, { method, body, formData, signal, retried: true });
    }

    throw failure(response.status, payload);
  }

  return payload;
}

device.connect((method, path, body, signal) => request(path, { method, body, signal, direct: true }));

export const api = {
  request,
  get: (path, opts) => request(path, opts),
  post: (path, body, opts) => request(path, { ...opts, method: 'POST', body }),
  delete: (path, body, opts) => request(path, { ...opts, method: 'DELETE', body }),
};

// ---- Quran module --------------------------------------------------------
//
// The Qur'an and hadith readers check the phone before the server. Anything
// the reader has downloaded (Settings > Downloads) opens from the phone, so it
// works with no connection, while the server is down, and without the server
// fetching the text again. Anything not downloaded loads from the server as
// before. See services/offline/.

const STATE_WAIT_MS = 2500;

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

// Opening a surah is itself a visit: the server moves it to the front of
// "Continue Reading" when it answers. When it did not (no connection: the
// text came from the phone or from a kept answer), the visit is recorded
// here instead, at the verse already saved for that surah, and sent later.
function recordVisit(no, lastRead) {
  const ayahNo = lastRead && Number(lastRead.ayahNo) >= 1 ? Number(lastRead.ayahNo) : 1;
  api.post('/quran/last-read', { surahNo: Number(no), ayahNo }).catch(() => {});
}

// What this device remembers of the reader's own part of a surah, for a
// surah opened from the phone when the server has never been asked about it.
async function rememberedState(no) {
  const [index, list] = await Promise.all([answers.peek('/quran/index'), answers.peek('/quran/favourites')]);
  const row = index && Array.isArray(index.lastReadHistory)
    ? index.lastReadHistory.find((entry) => Number(entry.surahNo) === Number(no) && entry.ayahNo)
    : null;
  return {
    lastRead: row ? { surahNo: Number(row.surahNo), ayahNo: Number(row.ayahNo) } : null,
    favouriteKeys: list && Array.isArray(list.entries) ? list.entries.map((entry) => `${entry.surahNo}:${entry.ayahNo}`) : [],
    isLoggedIn: String(answers.ownerKey() || '').startsWith('u:'),
  };
}

async function surahFromServer(no, { visit = true } = {}) {
  const data = await api.get(`/quran/surah/${no}`);
  if (data && data.fromKeptAnswer && visit) recordVisit(no, data.lastRead);
  offlineQuran.savePrefs({
    primaryTranslationId: data.primaryTranslationId || null,
    favoriteFont: data.favoriteFont || 'QPC-Hafs',
    editionIds: (data.translations || []).map((t) => t.id),
  });
  return data;
}

// A downloaded surah: the text comes from the phone; only the reader's own
// part (favourites, where they stopped, which translations) is asked of the
// server, and the surah opens without it if the server does not answer soon.
// `visit: false` (sharing the Ayah of the Day) reads the surah without
// counting it as opened, so it does not join Continue Reading.
async function surah(no, { visit = true } = {}) {
  const n = Number(no);
  if (!(await offlineQuran.hasSurah(n))) return surahFromServer(n, { visit });

  let state = null;
  try {
    state = await withTimeout(api.get(`/quran/surah/${n}/state`), STATE_WAIT_MS);
  } catch {
    state = null;
  }

  if (state) {
    const editionIds = state.editionIds || [];
    offlineQuran.savePrefs({ primaryTranslationId: state.primaryTranslationId, favoriteFont: state.favoriteFont, editionIds });
    const translations = await offlineQuran.translationsFor(n, editionIds);
    // A translation added on another device, not on this phone yet.
    if (!translations) return surahFromServer(n, { visit });
    if (state.fromKeptAnswer && visit) recordVisit(n, state.lastRead);
    return offlineQuran.localSurah(n, translations, state);
  }

  const remembered = (await offlineQuran.prefs()).editionIds;
  const stored = await storedTranslationIds();
  const ids = (Array.isArray(remembered) ? remembered : stored).filter((id) => stored.includes(id));
  const translations = (await offlineQuran.translationsFor(n, ids)) || [];
  const own = await rememberedState(n);
  if (visit) recordVisit(n, own.lastRead);
  return offlineQuran.localSurah(n, translations, null, own);
}

async function quranIndex() {
  try {
    const data = await api.get('/quran/index');
    offlineQuran.savePrefs({ reciterId: data.activeReciter || '1', favoriteFont: data.favoriteFont || 'QPC-Hafs' });
    return data;
  } catch (err) {
    const local = await offlineQuran.localIndex();
    if (local) return local;
    throw err;
  }
}

// A surah's Arabic alone, for the page reader. From the phone when the Qur'an
// has been downloaded (so pages turn offline), otherwise from the server; and
// remembered while the app is open, since consecutive pages share a surah.
const arabicLoaded = new Map();
async function surahArabic(no) {
  const n = Number(no);
  if (arabicLoaded.has(n)) return arabicLoaded.get(n);
  const data = (await offlineQuran.localArabic(n)) || (await api.get(`/quran/arabic/${n}`));
  arabicLoaded.set(n, data);
  return data;
}

// A saved recitation plays from the phone. Without a reciter, the account's
// saved reciter is used, as the server does.
async function surahAudio(surahNo, reciter) {
  const remembered = (await offlineQuran.prefs()).reciterId;
  const wanted = String(reciter || remembered || '');
  if (wanted) {
    const local = await offlineQuran.localAudio(surahNo, wanted);
    if (local) return local;
  }
  const track = await api.get(`/quran/audio?surahNo=${encodeURIComponent(surahNo)}` + (reciter ? `&reciter=${encodeURIComponent(reciter)}` : ''));
  if (!reciter && track && track.reciterId) offlineQuran.savePrefs({ reciterId: String(track.reciterId) });
  return track;
}

export const quran = {
  index: quranIndex,
  // One ayah with the primary translation, for a shared ayah link in a post.
  ayah: (surahNo, ayahNo) => api.get(`/quran/ayah/${surahNo}/${ayahNo}`),
  // Transient: the server picks a surah and ayah at random and does not store
  // it, so the daily ayah is unchanged when the page is opened again.
  randomAyah: () => api.get('/quran/random-ayah'),
  surah,
  arabic: surahArabic,
  // The reader's chosen Qur'an font, as last heard from the server.
  font: async () => (await offlineQuran.prefs()).favoriteFont || 'QPC-Hafs',
  reciters: () => api.get('/quran/reciters'),
  audio: surahAudio,
  saveReciter: (reciter) => {
    offlineQuran.savePrefs({ reciterId: String(reciter) });
    return api.post('/quran/reciter', { reciter });
  },
  // The exact verse the reader is on, written as the single-ayah view moves.
  // Guests are allowed: the server stores it in the signed cookie.
  saveLastRead: (surahNo, ayahNo) => api.post('/quran/last-read', { surahNo, ayahNo }),
  favourites: () => api.get('/quran/favourites'),
  progress: () => api.get('/quran/progress'),
  saveProgress: (payload) => api.post('/quran/progress', payload),
  // Told to the server when the player is dismissed, so the next page load does
  // not restore a bar the user just closed. See AudioProvider.close().
  clearProgress: () => api.request('/quran/progress', { method: 'DELETE' }),
  toggleFavourite: (surahNo, ayahNo) => api.post('/quran/favourites/toggle', { surahNo, ayahNo }),
};

// ---- Hadith module --------------------------------------------------------
//
// A downloaded collection is read from the phone; others from the server.

async function hadithCollections() {
  try {
    return await api.get('/hadiths/collections');
  } catch (err) {
    const stored = await storedHadith();
    const collections = Object.values(stored).map((m) => ({ id: m.id, name: m.name, translator: m.translator, languages: m.languages || [] }));
    if (collections.length) return { collections, offline: true };
    throw err;
  }
}

async function hadithCollection(id) {
  const local = await offlineHadith.localCollection(id);
  if (local) return local;
  return api.get(`/hadiths/${encodeURIComponent(id)}`);
}

async function hadithSection(id, sectionId, { page = 1, per = 25, lang = 'eng' } = {}) {
  const font = (await offlineQuran.prefs()).favoriteFont || 'QPC-Hafs';
  if (await offlineHadith.hasLanguage(id, lang)) {
    const local = await offlineHadith.localSection(id, sectionId, { page, per, lang }, font);
    if (local) return local;
  }
  try {
    return await api.get(`/hadiths/${encodeURIComponent(id)}/section/${encodeURIComponent(sectionId)}?page=${page}&per=${per}&lang=${encodeURIComponent(lang)}`);
  } catch (err) {
    // Offline in a language that was not downloaded: show the one that was.
    const local = await offlineHadith.localSection(id, sectionId, { page, per, lang }, font);
    if (local) return local;
    throw err;
  }
}

async function hadithFind(id, no, per = 25) {
  const local = await offlineHadith.localFind(id, no, per);
  if (local) return local;
  if (await offlineHadith.localCollection(id)) {
    throw new ApiError('hadith-not-found', 404, { error: 'hadith-not-found' });
  }
  return api.get(`/hadiths/${encodeURIComponent(id)}/find?no=${encodeURIComponent(no)}&per=${per}`);
}

export const hadiths = {
  collections: hadithCollections,
  collection: hadithCollection,
  section: hadithSection,
  find: hadithFind,
  bookmarks: () => api.get('/hadiths/bookmarks'),
  toggleBookmark: (collection, number) => api.post('/hadiths/bookmarks/toggle', { collection, number }),
};

// ---- Dua bookmarks --------------------------------------------------------
// The duas themselves are generated modules in the browser; only the saved
// ids travel to the account, so they follow the reader across devices.

export const duas = {
  bookmarks: () => api.get('/duas/bookmarks'),
  toggleBookmark: (id) => api.post('/duas/bookmarks/toggle', { id }),
};

// ---- Challenges, salah, posts, profile, account, settings ----

export const challenges = {
  list: () => api.get('/challenges'),
  // `startDate`/`period`/`endDate` describe the challenge window; a one-time
  // task ignores them. The server validates the family (start within the last
  // six days or the future, end not before start).
  create: (payload) => {
    const data = typeof payload === 'string' ? { name: payload } : payload;
    return api.post('/challenges', {
      challenge: data.name,
      oneTime: Boolean(data.oneTime),
      // A "quran" challenge is counted from the reader, one ayah at a time.
      // Omitted for manual challenges so old callers keep the default.
      kind: data.kind,
      dailyTarget: data.dailyTarget,
      startDate: data.startDate,
      period: data.period,
      endDate: data.endDate,
    });
  },
  rename: (id, challenge, extra = {}) => api.post(`/challenges/${id}`, { challenge, ...extra }),
  remove: (id) => api.request(`/challenges/${id}`, { method: 'DELETE' }),
  // One challenge, one day: the server decides whether the day is still inside
  // the rolling 7-day window.
  checkin: (id, date) => api.post(`/challenges/${id}/checkin`, date ? { date } : {}),
  // Reading progress: one call per verse opened. The server dedupes and
  // completes the day's check-in when the daily target is reached.
  recordAyah: (id, surahNo, ayahNo) => api.post(`/challenges/${id}/ayah`, { surahNo, ayahNo }),
  saveStreaks: (payload) => api.post('/challenges/streaks', payload),
};

export const salah = {
  list: (date) => api.get('/salah' + (date ? `?date=${encodeURIComponent(date)}` : '')),
  record: (payload) => api.post('/salah', payload),
  // "Not logged" removes the entry rather than writing a blank status, which
  // the record route refuses and the day's report would still count.
  clear: (payload) => api.delete('/salah', payload),
  // Several days at once: { from, to, names, value, fill, date }. `fill`
  // (the default) writes only the prayers with nothing logged; `date` is the
  // day the page is showing, which comes back as `day`.
  bulk: (payload) => api.post('/salah/bulk', payload),
  // The prayers logged as not prayed, which are still to be made up.
  owed: () => api.get('/salah/owed'),
};

// "?a=1&b=2" from the values that are set; "" when none are.
function pageQuery(params) {
  const parts = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

export const posts = {
  // Posts arrive a page at a time. `before` is the id of the last post already
  // shown (the server's nextCursor); `liked` narrows the feed to liked posts.
  list: ({ before, liked, friends } = {}) => api.get(`/posts${pageQuery({ before, liked: liked ? 1 : '', friends: friends ? 1 : '' })}`),
  // Who liked a post, friends first.
  likes: (id) => api.get(`/posts/${id}/likes`),
  comments: (id) => api.get(`/posts/${id}/comments`),
  addComment: (id, content) => api.post(`/posts/${id}/comments`, { content }),
  deleteComment: (commentId) => api.request(`/comments/${commentId}`, { method: 'DELETE' }),
  reportComment: (commentId, reason) => api.post(`/comments/${commentId}/report`, { reason }),
  // Take yourself off a post you were tagged in.
  untag: (id) => api.request(`/posts/${id}/mention`, { method: 'DELETE' }),
  // A photo, already scaled down, uploaded before the post is sent.
  uploadImage: ({ blob, width, height, type }) => {
    const formData = new FormData();
    formData.append('width', String(width));
    formData.append('height', String(height));
    formData.append('file', blob, type === 'image/jpeg' ? 'photo.jpg' : 'photo.webp');
    return api.request('/posts/images', { method: 'POST', formData });
  },
  create: (payload) => api.post('/posts', payload),
  one: (id) => api.get(`/posts/${id}`),
  // PATCH, not PUT: only content/reference are accepted, and the server keeps
  // the post type (text vs video) fixed at creation.
  update: (id, payload) => api.request(`/posts/${id}`, { method: 'PATCH', body: payload }),
  remove: (id) => api.request(`/posts/${id}`, { method: 'DELETE' }),
  toggleLike: (id) => api.post(`/posts/${id}/like`),
  // Without `before`: the whole profile and its newest posts. With it: only the
  // next page of that profile's posts.
  profile: (username, { before } = {}) => api.get(`/u/${encodeURIComponent(username)}${pageQuery({ before })}`),
  // One report per account per post; repeats are accepted and change nothing.
  report: (id, payload) => api.post(`/posts/${id}/report`, payload),
  block: (userId) => api.post(`/users/${userId}/block`, {}),
  unblock: (userId) => api.request(`/users/${userId}/block`, { method: 'DELETE' }),
  blocks: () => api.get('/account/blocks'),
};

// Moderation is server-gated by the admin check (ADMIN_EMAILS plus accounts
// granted the flag); these calls answer 403 for every other account, so the
// client page is a convenience rather than the guard.
export const moderation = {
  queue: () => api.get('/admin/moderation'),
  approve: (id) => api.post(`/admin/posts/${id}/approve`, {}),
  reject: (id) => api.post(`/admin/posts/${id}/reject`, {}),
  // A reported comment: 'keep' (restore) or 'remove'.
  comment: (id, action) => api.post(`/admin/comments/${id}/${action}`, {}),
};

// The admin portal. Same gate as moderation, split by task so each panel only
// asks for what it draws.
export const admin = {
  // The portal's own sign-in. Rejects a valid non-admin account with 403
  // `not-admin` instead of establishing a session.
  login: (identifier, password) => api.post('/admin/login', { identifier, password }),
  stats: () => api.get('/admin/stats'),
  // The signing keys the Android app has reported, and whether the site lists
  // each one (api/services/signingKeys.js).
  appSigning: () => api.get('/admin/app-signing'),
  // Ignore a reported key that is not ours (true), or watch it again (false).
  setSigningKeyIgnored: (key, ignored) => api.post('/admin/app-signing', { key, ignored }),
  // Every adjustable limit (signups and posting), with what has been used so far.
  // Early access (temporary): the addresses allowed to sign up while signups are limited.
  earlyAccess: () => api.get('/admin/early-access'),
  addEarlyAccess: (email) => api.post('/admin/early-access', { email }),
  removeEarlyAccess: (id) => api.request(`/admin/early-access/${id}`, { method: 'DELETE' }),
  limits: () => api.get('/admin/limits'),
  // payload: { values: { <key>: number | null }, thresholdPercent }. null = off.
  updateLimits: (payload) => api.request('/admin/limits', { method: 'PUT', body: payload }),
  users: ({ q = '', page = 1, limit = 25 } = {}) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (page) params.set('page', page);
    if (limit) params.set('limit', limit);
    const qs = params.toString();
    return api.get(`/admin/users${qs ? `?${qs}` : ''}`);
  },
  // Grants or revokes the portal flag. ADMIN_EMAILS addresses always stay
  // admins, and the server refuses a change to your own account.
  setUserAdmin: (id, isAdmin) => api.request(`/admin/users/${id}`, { method: 'PATCH', body: { isAdmin } }),
  // Suspends or restores an account. A suspended account cannot sign in, is
  // signed out everywhere and has its posts hidden; nothing is deleted.
  setUserSuspended: (id, suspended, reason = '') => api.request(`/admin/users/${id}`, { method: 'PATCH', body: { suspended, reason } }),
  banners: () => api.get('/admin/banners'),
  createBanner: (payload) => api.post('/admin/banners', payload),
  updateBanner: (id, payload) => api.request(`/admin/banners/${id}`, { method: 'PATCH', body: payload }),
  removeBanner: (id) => api.request(`/admin/banners/${id}`, { method: 'DELETE' }),
  // One picture for a popup. `image` is { blob, width, height } from
  // services/imageResize.js: already scaled down, with its own size.
  addBannerImage: (id, image) => {
    const formData = new FormData();
    formData.append('file', image.blob, 'image');
    formData.append('width', String(image.width));
    formData.append('height', String(image.height));
    return api.request(`/admin/banners/${id}/images`, { method: 'POST', formData });
  },
  removeBannerImage: (id, imageId) => api.request(`/admin/banners/${id}/images/${imageId}`, { method: 'DELETE' }),
  // Re-show a live campaign without creating a second one.
  retriggerBanner: (id) => api.post(`/admin/banners/${id}/retrigger`, {}),
  broadcasts: () => api.get('/admin/broadcasts'),
  sendBroadcast: (payload) => api.post('/admin/broadcasts', payload),
  contactMessages: ({ status = '', page = 1, limit = 50 } = {}) => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (page) params.set('page', page);
    if (limit) params.set('limit', limit);
    const qs = params.toString();
    return api.get(`/admin/contact-messages${qs ? `?${qs}` : ''}`);
  },
  replyContactMessage: (id, payload) => api.request(`/admin/contact-messages/${id}`, { method: 'PATCH', body: payload }),
};

// Signed-in users contact the admin.
export const contact = {
  send: (payload) => api.post('/contact-admin', payload),
  mine: () => api.get('/contact-admin/mine'),
};

// Acknowledgement for the one-time popup. Deliberately not under /admin: every
// signed-in reader calls it.
export const banners = {
  seen: (id) => api.post(`/banners/${id}/seen`, {}),
};

// ---- Friends, notifications and shared challenges ----
//
// A request or an invitation can be answered from more than one page (the
// notifications, Friends, a profile, the challenge itself). Once the server
// has taken the answer, the copy of the notifications this device keeps for
// offline loses that row too, so a saved list never shows a request that has
// already been answered. Passes the server's answer through unchanged.
function answered(type, field, id) {
  return (result) => {
    answers.patch('/notifications', (kept) => {
      if (!kept || !Array.isArray(kept.items)) return kept;
      const items = kept.items.filter(
        (row) => !(row.type === type && row.data && String(row.data[field]) === String(id)),
      );
      const gone = kept.items.filter((row) => !items.includes(row) && !row.read).length;
      return { ...kept, items, unread: Math.max(0, (Number(kept.unread) || 0) - gone) };
    });
    return result;
  };
}

export const friends = {
  list: () => api.get('/friends'),
  // People you may know: friends of friends first, then new accounts.
  suggestions: () => api.get('/friends/suggestions'),
  search: (q) => api.get(`/users/search?q=${encodeURIComponent(q)}`),
  request: (username) => api.post('/friends/requests', { username }),
  accept: (friendshipId) => api.post(`/friends/requests/${friendshipId}/accept`, {})
    .then(answered('friend_request', 'friendshipId', friendshipId)),
  decline: (friendshipId) => api.post(`/friends/requests/${friendshipId}/decline`, {})
    .then(answered('friend_request', 'friendshipId', friendshipId)),
  remove: (username) => api.request(`/friends/${encodeURIComponent(username)}`, { method: 'DELETE' }),
  respondChallenge: (challengeId, action) =>
    api.post(`/friend-challenges/${challengeId}/respond`, { action })
      .then(answered('challenge_invite', 'challengeId', challengeId)),
};

export const notifications = {
  list: () => api.get('/notifications'),
  count: () => api.get('/notifications/count'),
  // Whose new posts this account is told about: { posts: 'everyone' | 'friends' | 'off' },
  // and when to be reminded of unchecked challenges: { challengeReminder: '21:00' | ... | 'off' }.
  preferences: () => api.get('/notifications/preferences'),
  savePreferences: (change) => api.post('/notifications/preferences', change).then((result) => {
    // The copy this device keeps for offline shows the new choice at once.
    answers.patch('/notifications/preferences', (kept) => ({
      ...(kept || {}),
      posts: result.posts,
      challengeReminder: result.challengeReminder,
    }));
    return result;
  }),
  read: (id) => api.post(`/notifications/${id}/read`, {}),
  readAll: () => api.post('/notifications/read-all', {}),
};

export const friendChallenges = {
  list: () => api.get('/friend-challenges'),
  create: (payload) => api.post('/friend-challenges', payload),
  respond: (id, action) => api.post(`/friend-challenges/${id}/respond`, { action })
    .then(answered('challenge_invite', 'challengeId', id)),
  // Creator-only. `friends` adds new invitees; existing participants are left
  // alone, so the caller only needs to send the newly picked usernames.
  update: (id, payload) => api.request(`/friend-challenges/${id}`, { method: 'PATCH', body: payload }),
  // `date` is optional: omitted means today, otherwise an ISO day inside the
  // server's backfill window (it answers 400 outside it).
  checkin: (id, date) => api.post(`/friend-challenges/${id}/checkin`, date ? { date } : {}),
  // Reading progress for a shared Qur'an challenge: one call per verse opened.
  recordAyah: (id, surahNo, ayahNo) => api.post(`/friend-challenges/${id}/ayah`, { surahNo, ayahNo }),
  remove: (id) => api.request(`/friend-challenges/${id}`, { method: 'DELETE' }),
};

export const account = {
  me: () => api.get('/account'),
  // `file` is the square JPEG the cropper produced, not the file the user
  // picked. FormData carries the multipart boundary; the server validates the
  // type and size again.
  uploadAvatar: (file) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.request('/account/avatar', { method: 'POST', formData });
  },
  removeAvatar: () => api.request('/account/avatar', { method: 'DELETE' }),
};

export const settings = {
  get: () => api.get('/settings'),
};

// Place search for the prayer-time location pickers (city, town, any address).
export const locations = {
  search: (q) => api.get(`/locations/search?q=${encodeURIComponent(q)}`),
};

export const charity = {
  list: () => api.get('/charity'),
  create: (payload) => api.post('/charity', payload),
  saveZakat: (payload) => api.post('/charity/zakat', payload),
  splitZakat: (period) => api.post('/charity/zakat/split', { period }),
  clearZakatSplit: () => api.request('/charity/zakat/split', { method: 'DELETE' }),
  update: (id, payload) => api.request(`/charity/${id}`, { method: 'PATCH', body: payload }),
  remove: (id, moveToId) => api.request(
    `/charity/${id}${moveToId ? `?moveTo=${encodeURIComponent(moveToId)}` : ''}`,
    { method: 'DELETE' }
  ),
  moveDonations: (id, toId) => api.post(`/charity/${id}/donations/move`, { toId }),
  donate: (id, payload) => api.post(`/charity/${id}/donate`, payload),
  updateDonation: (id, index, payload) => api.request(`/charity/${id}/donation/${index}`, { method: 'PATCH', body: payload }),
  removeDonation: (id, index) => api.request(`/charity/${id}/donation/${index}`, { method: 'DELETE' }),
};

export const stats = {
  // Each stats module carries its own window on the report now, so every
  // parameter is optional and only the defined ones reach the query string.
  // `only` names the one module a page is about (salah, challenges or
  // charity); `month` (YYYY-MM) and `year` are the Salah report's own views.
  get: ({ days, charityMonths, challengeDays, today, month, year, only } = {}) => {
    const params = new URLSearchParams();
    if (days !== undefined) params.set('days', days);
    if (charityMonths !== undefined) params.set('charityMonths', charityMonths);
    if (challengeDays !== undefined) params.set('challengeDays', challengeDays);
    if (today) params.set('today', today);
    if (month) params.set('month', month);
    if (year) params.set('year', year);
    if (only) params.set('only', only);
    const qs = params.toString();
    return api.get(`/stats${qs ? `?${qs}` : ''}`);
  },
};

export { ApiError };