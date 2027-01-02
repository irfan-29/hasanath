// Single place that answers "where does this user's data live right now?".
//
// Every read and write in the app goes through here, so route handlers stay
// unaware of whether the visitor is signed in. Signed-in users hit MongoDB;
// anonymous visitors hit the signed cookie, and their work merges into the
// account when they log in.

const { readGuest, writeGuest, clearGuest } = require("../utils/guestStore.js");
const {
  isoDay,
  computeStreak,
  bestRunFrom,
  isRealDay,
  shiftDay,
  recentDays,
  validateChallengeDates,
  validateChallengeStart,
  validateChallengeEnd,
  challengeStatus,
  challengeWindow,
  daysRemaining,
  MIN_DAILY_AYAHS,
  MAX_DAILY_AYAHS,
  clampDailyTarget
} = require("../utils/challengeDays.js");
// Imported rather than passed in: clearAudioProgress is the first function in
// this file that needs to reach the collection directly. Every other write goes
// through the already-loaded req.user and .save(), but an $unset cannot - which
// is the point of using it. models/User.js depends only on mongoose and
// passport-local-mongoose, so there is no cycle back into here.
const User = require("../models/User.js");
const prayerTimes = require("./prayerTimes.js");
const limits = require("./limits.js");
const salah = require("./salah.js");

// The calendar day this request belongs to. Express sets req.today from the
// browser's local day (see the /api middleware in app.js); a caller without a
// request falls back to the server's day.
function requestToday(req) {
  return (req && req.today) || isoDay();
}

// --- Settings ---------------------------------------------------------------

const SETTINGS_FIELDS = [
  "defaultHome",
  "location",
  "locationLat",
  "locationLng",
  "locationTimezone",
  "calculationMethod",
  "asrSchool",
  "timeFormat",
  // "male" or "female", or empty: asked once in the setup and changed in
  // Settings > Salah. It decides only whether "Excused" is offered.
  "gender",
  // How far the Hijri date should be moved (-2...+2 days) to agree with the
  // reader's local moon sighting. The prayer times themselves never move.
  "hijriAdjustment",
  "favoriteReciter",
  "favoriteFont",
  "favoriteEdition",
  "primaryTranslation",
  "theme",
  "accent",
  "glass",
  "audioProgress",
  // Interface typography: the app-wide font family plus a scale for regular
  // (Latin and translated) text and a separate scale for the Arabic mushaf
  // text. Percent values, 100 meaning exactly today's sizes.
  "appFont",
  "appFontSize",
  "quranFontSize",
  "translationFontSize",
  // The phone footer's order (module ids); the first four are in the footer.
  "footerOrder"
];

const GENDERS = ["male", "female"];

// The modules the phone footer can hold, in the app's own order.
const FOOTER_IDS = ["challenges", "salah", "quran", "posts", "hadith", "dhikr", "masjids", "calendar", "charity", "stats"];

// Kept in sync with DEFAULT_TRANSLATION in api/app.js: a guest (or a brand-new
// account) still gets a readable translation instead of a blank page.
const DEFAULT_EDITION = "eng-abdullahyusufal:English:Abdullah Yusuf Ali";
// A new reader starts with two translations: English (Abdullah Yusuf Ali,
// the primary one) and Tamil (Abdulhameed Baqavi). Kept in step with
// DEFAULT_EDITIONS in services/languageEditions.js.
const DEFAULT_TAMIL_EDITION = "tam-abdulhameedbaqa:Tamil:Abdulhameed Baqavi";

// The accent palettes the stylesheet defines. Stored as an id so the stored
// preference is a name, not a colour: changing a palette later updates every
// account wearing it, and an unknown id simply falls back to the default.
const ACCENT_IDS = ["green", "blue", "violet", "gold", "rose", "ocean"];

function defaults() {
  return {
    defaultHome: "quran",
    // No location default: a new account has not picked a place, and the
    // timings page invites the reader to choose one instead of guessing.
    // The coordinate fields stay absent until a place is actually picked. A
    // default there would make every legacy "Salem" record look like it has
    // Coimbatore's coordinates, which resolveLocation would then prefer over
    // the legacy name map.
    calculationMethod: prayerTimes.DEFAULT_METHOD,
    asrSchool: 0,
    timeFormat: prayerTimes.DEFAULT_TIME_FORMAT,
    // Aladhan's own Hijri date unless the reader says their masjid is a day or
    // two away from it.
    hijriAdjustment: 0,
    favoriteReciter: 1,
    favoriteFont: "QPC-Hafs",
    // A new reader's app follows the phone's own light or dark setting, and
    // wears the glass look. Both are choices in Settings > Appearance. A theme
    // already saved with an account is not touched; for glass see getSettings.
    theme: "system",
    accent: "green",
    glass: true,
    favoriteEdition: [DEFAULT_EDITION, DEFAULT_TAMIL_EDITION],
    primaryTranslation: DEFAULT_EDITION,
    appFont: "default",
    appFontSize: 100,
    quranFontSize: 100,
    translationFontSize: 100
  };
}

async function getSettings(req) {
  if (req.isAuthenticated && req.isAuthenticated()) {
    const stored = req.user.settings ? req.user.toObject().settings : null;
    const settings = { ...defaults(), ...(stored || {}) };
    // The glass look became the default on 1 January 2027. An account made
    // before then has "off" saved with it, because off was the default and a
    // default is written into the account when it is made: that "off" says
    // nothing about what its owner wants. So an account's "off" counts only
    // once its owner has used the switch (glassChosen, set in updateSettings).
    // A guest needs none of this: the cookie holds only what was chosen.
    if (!settings.glassChosen) settings.glass = true;
    return settings;
  }
  return { ...defaults(), ...(readGuest(req).settings || {}) };
}

// Merge-and-set so a partial update never wipes unrelated preferences.
async function updateSettings(req, patch) {
  const clean = {};
  for (const key of SETTINGS_FIELDS) {
    if (patch[key] !== undefined) clean[key] = patch[key];
  }

  // The text-size scales are stored as whole percents and clamped to the same
  // range the settings page offers, so a hand-built request cannot set a 2px
  // root font (nothing readable) either by accident or on purpose. A value
  // that does not survive clamping is dropped outright rather than written as
  // undefined into settings.
  for (const key of ["appFontSize", "quranFontSize", "translationFontSize"]) {
    if (clean[key] !== undefined) {
      const n = Math.round(Number(clean[key]));
      if (Number.isFinite(n)) clean[key] = Math.min(150, Math.max(80, n));
      else delete clean[key];
    }
  }
  if (clean.appFont !== undefined) clean.appFont = String(clean.appFont).slice(0, 24);
  // Accent is an id from a closed set, not free text: an unknown value is
  // dropped rather than written, so a hand-built request cannot leave the
  // account pointing at a palette that does not exist.
  if (clean.accent !== undefined && !ACCENT_IDS.includes(String(clean.accent))) {
    delete clean.accent;
  }
  // The footer order: known module ids only, each once. Anything else is
  // dropped, so a hand-built request cannot hide a module or add one.
  if (clean.footerOrder !== undefined) {
    const list = Array.isArray(clean.footerOrder) ? clean.footerOrder : [];
    clean.footerOrder = [...new Set(list.map(String).filter((id) => FOOTER_IDS.includes(id)))];
  }
  // The glass look is a plain on/off. Anything that is not clearly "on" is off.
  // Saving it either way is the owner's own choice from here on (see
  // getSettings).
  if (clean.glass !== undefined) {
    clean.glass = clean.glass === true || clean.glass === "true" || clean.glass === "on";
    clean.glassChosen = true;
  }

  // Prayer-time settings. Coordinates are what the times are computed from, so
  // they are bounded to real latitudes/longitudes and written as a pair - a
  // half-updated pair would point at the wrong place. The method must be one
  // Aladhan actually publishes; the Asr school is only ever 0 or 1.
  if (clean.locationLat !== undefined || clean.locationLng !== undefined) {
    // null/"" means "not picked yet" and must clear the pair rather than
    // becoming 0,0 - Number(null) is 0.
    const rawLat = clean.locationLat;
    const rawLng = clean.locationLng;
    const present = (value) => value !== undefined && value !== null && value !== "";
    const lat = Number(rawLat);
    const lng = Number(rawLng);
    if (present(rawLat) && present(rawLng)
        && Number.isFinite(lat) && Number.isFinite(lng)
        && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      clean.locationLat = lat;
      clean.locationLng = lng;
    } else {
      delete clean.locationLat;
      delete clean.locationLng;
    }
  }
  if (clean.location !== undefined) {
    clean.location = String(clean.location).slice(0, 120).trim();
  }
  if (clean.locationTimezone !== undefined) {
    const zone = String(clean.locationTimezone).slice(0, 64);
    // Shape check only; an unknown zone simply falls back in prayerTimes.
    clean.locationTimezone = /^[A-Za-z0-9_+\/-]+$/.test(zone) ? zone : "";
  }
  if (clean.calculationMethod !== undefined) {
    const method = Number(clean.calculationMethod);
    if (prayerTimes.METHOD_IDS.includes(method)) clean.calculationMethod = method;
    else delete clean.calculationMethod;
  }
  if (clean.asrSchool !== undefined) {
    clean.asrSchool = prayerTimes.schoolId(clean.asrSchool);
  }
  if (clean.timeFormat !== undefined) {
    const format = String(clean.timeFormat);
    if (prayerTimes.TIME_FORMAT_IDS.includes(format)) clean.timeFormat = format;
    else delete clean.timeFormat;
  }
  // One of the two, or nothing: anything else is "not said".
  if (clean.gender !== undefined) {
    const said = String(clean.gender).trim().toLowerCase();
    clean.gender = GENDERS.includes(said) ? said : "";
  }
  // Whole days only, and only within the range the Settings page offers. A
  // value that does not survive that is dropped rather than stored as NaN.
  if (clean.hijriAdjustment !== undefined) {
    const days = Number(clean.hijriAdjustment);
    if (Number.isFinite(days) && days >= -2 && days <= 2) clean.hijriAdjustment = Math.trunc(days);
    else delete clean.hijriAdjustment;
  }

  if (!Object.keys(clean).length) return getSettings(req);

  if (req.isAuthenticated && req.isAuthenticated()) {
    const user = req.user;
    user.settings = user.settings || {};
    for (const [key, value] of Object.entries(clean)) user.settings[key] = value;
    await user.save();
  } else {
    const guest = readGuest(req);
    guest.settings = { ...(guest.settings || {}), ...clean };
    writeGuest(req, res_of(req), guest);
  }
  return getSettings(req);
}

// The guest store needs `res` to set the cookie, but callers only hand us
// `req`. Cache it once per request in middleware instead of threading it
// through every signature.
function res_of(req) {
  if (!req._salahRes) throw new Error("guest cookie: response not attached");
  return req._salahRes;
}

function attachResponse(req, res, next) {
  req._salahRes = res;
  next();
}

// --- Last read history ------------------------------------------------------

// The longest surah (Al-Baqarah) has 286 ayahs. Bounding the reader's stored
// position here keeps a hand-crafted cookie or a stale client from asking for
// an ayah that cannot exist.
const MAX_AYAHS_PER_SURAH = 286;
const MAX_LAST_READ = 5;

// One entry per surah: "2:255" for the verse the reader left, or "2:1" when
// they only opened the surah in the list view. The single string carries both
// the history order and the position, so no parallel array or global "last
// ayah" field is needed.
function parseLastReadEntry(entry) {
  const [surahPart, ayahPart] = String(entry).split(':');
  const surahNo = Number(surahPart);
  if (!Number.isInteger(surahNo) || surahNo < 1 || surahNo > 114) return null;
  const parsedAyah = Number(ayahPart);
  const ayahNo = Number.isInteger(parsedAyah) && parsedAyah >= 1 && parsedAyah <= MAX_AYAHS_PER_SURAH
    ? parsedAyah
    : 1;
  return { surahNo, ayahNo };
}

// Normalise, dedupe by surah and cap. Old entries were bare surah numbers, so
// they become "surah:1" - the same default the list view uses today.
function normaliseLastReadHistory(entries) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.from(entries || [])) {
    const parsed = parseLastReadEntry(raw);
    if (!parsed || seen.has(parsed.surahNo)) continue;
    seen.add(parsed.surahNo);
    out.push(`${parsed.surahNo}:${parsed.ayahNo}`);
    if (out.length >= MAX_LAST_READ) break;
  }
  return out;
}

// Move a surah to the front. With `ayahNo` the verse is saved; without it (the
// list view opening the surah) an existing verse is kept, otherwise the reader
// continues from ayah 1.
function pushLastReadEntry(entries, surahNo, ayahNo) {
  const surah = Number(surahNo);
  if (!Number.isInteger(surah) || surah < 1 || surah > 114) {
    return normaliseLastReadHistory(entries);
  }
  const list = normaliseLastReadHistory(entries);
  const existing = list.find((entry) => Number(String(entry).split(':')[0]) === surah);
  const saved = existing ? parseLastReadEntry(existing).ayahNo : 1;
  const ayah = Number(ayahNo);
  const hasAyah = Number.isInteger(ayah) && ayah >= 1 && ayah <= MAX_AYAHS_PER_SURAH;
  const value = `${surah}:${hasAyah ? ayah : saved}`;
  return normaliseLastReadHistory([value, ...list]);
}

function rawLastReadEntries(req) {
  if (req.isAuthenticated && req.isAuthenticated()) return req.user.lastReadSurahs || [];
  return readGuest(req).lastReadSurahs || [];
}

async function getLastReadSurahs(req) {
  return normaliseLastReadHistory(rawLastReadEntries(req));
}

// The five-surah history with the verse each surah was last left on. A surah
// opened only in the list view defaults to ayah 1, so every entry has a
// position the reader can reopen.
async function getLastReadHistory(req) {
  return normaliseLastReadHistory(rawLastReadEntries(req)).map((entry) => parseLastReadEntry(entry));
}

// The verse this surah was left on, for the reader's initial position.
async function getLastReadForSurah(req, surahNo) {
  const target = Number(surahNo);
  const entry = (await getLastReadHistory(req)).find((row) => row.surahNo === target);
  return entry ? { surahNo: entry.surahNo, ayahNo: entry.ayahNo } : null;
}

async function recordSurahRead(req, surahNo) {
  if (req.isAuthenticated && req.isAuthenticated()) {
    req.user.lastReadSurahs = pushLastReadEntry(req.user.lastReadSurahs, surahNo);
    await req.user.save();
    return req.user.lastReadSurahs;
  }
  const guest = readGuest(req);
  guest.lastReadSurahs = pushLastReadEntry(guest.lastReadSurahs, surahNo);
  writeGuest(req, res_of(req), guest);
  return guest.lastReadSurahs;
}

// Opening a verse in the single-ayah view. Saves the exact position *and*
// pushes the surah into the capped history, because the reader is genuinely
// reading it - unlike the audio progress write below, which must not touch
// either list.
async function recordAyahRead(req, { surahNo, ayahNo } = {}) {
  const s = Number(surahNo);
  const a = Number(ayahNo);
  if (!Number.isInteger(s) || s < 1 || s > 114) return { error: "invalid-surah" };
  if (!Number.isInteger(a) || a < 1 || a > MAX_AYAHS_PER_SURAH) return { error: "invalid-ayah" };

  if (req.isAuthenticated && req.isAuthenticated()) {
    req.user.lastReadSurahs = pushLastReadEntry(req.user.lastReadSurahs, s, a);
    await req.user.save();
    return { lastRead: { surahNo: s, ayahNo: a } };
  }

  const guest = readGuest(req);
  guest.lastReadSurahs = pushLastReadEntry(guest.lastReadSurahs, s, a);
  writeGuest(req, res_of(req), guest);
  return { lastRead: { surahNo: s, ayahNo: a } };
}

// Playback progress only. This deliberately does NOT touch lastReadSurahs:
// that list records that a surah was opened in the reader, so listening to a
// surah from the audio tab must not push it into "Continue reading". The
// reader's POST /api/quran/surah route is what calls recordSurahRead. When this
// saved both, resuming an unfinished recitation would silently rewrite the
// reading history - which is why the two writes are separate again. One save
// per call is back, and a remote-Mongo 400ms is still cheaper than letting an
// audio action rewrite what the user read.
async function recordAudioProgress(req, { surahNo, surahName, time }) {
    if (req.isAuthenticated && req.isAuthenticated()) {
        req.user.settings = req.user.settings || {};
        req.user.settings.audioProgress = { surahNo, surahName, time };
        await req.user.save();
        return;
    }
    const guest = readGuest(req);
    guest.settings = { ...(guest.settings || {}), audioProgress: { surahNo, surahName, time } };
    writeGuest(req, res_of(req), guest);
}

// The counterpart to the write above, and the half that was missing.
//
// Closing the player used to clear only in-memory React state. The `pause()`
// that close() performs then fired the same handler that saves the position, so
// dismissing the bar wrote the track straight back and the next page load
// restored it. Without a way to clear it server-side the bar could never stay
// dismissed.
//
// It deliberately does NOT touch lastReadSurahs. That list records that a surah
// was opened, which stays true after the player is closed - only the playback
// cursor is being forgotten.
async function clearAudioProgress(req) {
    if (req.isAuthenticated && req.isAuthenticated()) {
        // Explicit $unset rather than assigning undefined and calling save().
        // audioProgress is a nested schema path, not Mixed, so change tracking
        // is *supposed* to emit a $unset for it - but whether assigning
        // `undefined` marks that path dirty is version-dependent behaviour, and
        // the failure mode is silent: save() resolves ok and the field remains.
        // An explicit operator cannot get that wrong.
        await User.updateOne(
            { _id: req.user._id },
            { $unset: { "settings.audioProgress": "" } }
        );
        // Keep the in-memory doc consistent so a later read in the same request
        // does not resurrect the cleared value.
        if (req.user.settings) delete req.user.settings.audioProgress;
        return;
    }
    const guest = readGuest(req);
    if (!guest.settings || !guest.settings.audioProgress) return;
    // Spread omits the key entirely rather than writing `audioProgress:
    // undefined` into the cookie, which would serialise as a null and be
    // truthy enough for the restore path to try to use it.
    const { audioProgress, ...rest } = guest.settings;
    guest.settings = rest;
    writeGuest(req, res_of(req), guest);
}

// --- Challenges -------------------------------------------------------------
//
// A challenge history is capped rather than made unbounded: seven hundred
// dated check-ins is enough for weekly reports, and the embedded user document
// cannot be allowed to grow without limit.
const MAX_CHALLENGE_HISTORY = 730;

// A reading challenge counts distinct ayahs per day. The bounds and the clamp
// live in utils/challengeDays.js so friends' challenges use the same numbers.

// Serialise a personal challenge the same way a shared one is serialised: the
// raw record plus the window state and the two fields the check-in card
// derives from its history.
function presentChallenge(challenge, today) {
  const raw = challenge && typeof challenge.toObject === "function"
    ? challenge.toObject()
    : { ...challenge };
  const history = (raw.history || []).filter(Boolean);
  const startDate = raw.startDate || "";
  const endDate = raw.endDate || "";
  const status = challengeStatus(today, startDate, endDate);
  // A finished challenge keeps the streak it ended with. Anchoring at today
  // would read zero as soon as the window closed.
  const anchor = status === "ended" && endDate ? endDate : today;
  // Only dated challenges recompute from history. A legacy row has no start
  // date; giving it an end date later must not replace its saved counter with
  // zero from an empty history. Undated rows keep the counter they stored.
  const dated = Boolean(startDate);
  // Reading progress belongs to one day. Yesterday's keys are kept in Mongo
  // only so a mid-day timezone oddity cannot lose them; every read presents
  // today's list, which is what the progress bar and target mean.
  const kind = raw.kind === "quran" ? "quran" : "manual";
  const dailyTarget = kind === "quran" ? clampDailyTarget(raw.dailyTarget) : 0;
  const progressAyahs = (raw.progressDate === today ? raw.progressAyahs || [] : []).filter(Boolean);
  return {
    ...raw,
    startDate,
    endDate,
    kind,
    dailyTarget,
    progressDate: raw.progressDate || "",
    progressAyahs,
    // Distinct ayahs read today and the most recent one, so the card can show
    // "3 of 5 ayahs" and link back to the exact verse.
    todayAyahs: progressAyahs.length,
    targetReached: kind === "quran" && dailyTarget > 0 && progressAyahs.length >= dailyTarget,
    lastAyah: progressAyahs[progressAyahs.length - 1] || "",
    status,
    daysRemaining: daysRemaining(today, endDate),
    checkedInToday: history.includes(today),
    currentStreak: raw.oneTime
      ? 0
      : (dated ? computeStreak(history, anchor) : Number(raw.currentStreak) || 0),
    recentDays: raw.oneTime ? [] : recentDays({ history }, today, { startDate, endDate })
  };
}

// A personal challenge's `_id` is an ObjectId, whose hex form starts with the
// creation timestamp, so it doubles as a creation sort key with no extra field.
// Shared challenges sort on `createdAt`; this keeps both tabs newest-first.
function newestFirst(challenges) {
  const list = Array.from(challenges || []);
  if (!list.some((challenge) => challenge && challenge._id)) return list;
  return list
    .map((challenge, index) => ({
      challenge,
      index,
      key: challenge && challenge._id ? String(challenge._id) : ""
    }))
    .sort((a, b) => {
      if (a.key && b.key) return b.key.localeCompare(a.key);
      if (a.key) return -1;
      if (b.key) return 1;
      return a.index - b.index;
    })
    .map((entry) => entry.challenge);
}

function presentChallenges(challenges, today) {
  return newestFirst(challenges).map((challenge) => presentChallenge(challenge, today));
}

async function listChallenges(req) {
  const challenges = (req.isAuthenticated && req.isAuthenticated())
    ? (req.user.challenges || [])
    : (readGuest(req).challenges || []);
  return presentChallenges(challenges, requestToday(req));
}

async function addChallenge(req, challenge, opts = {}) {
  // A reading challenge is counted by the reader, never by a checkbox, so it
  // cannot be a one-time task and needs a valid daily target.
  const kind = opts.kind === "quran" ? "quran" : "manual";
  let dailyTarget;
  if (kind === "quran") {
    dailyTarget = Number(opts.dailyTarget);
    if (!Number.isInteger(dailyTarget) || dailyTarget < MIN_DAILY_AYAHS || dailyTarget > MAX_DAILY_AYAHS) {
      return { error: "invalid-target" };
    }
  }
  const oneTime = kind === "quran" ? false : Boolean(opts.oneTime);
  // One-time tasks are a checkbox, not a streak, so they never get a window.
  let window = { startDate: "", endDate: "" };
  if (!oneTime) {
    const validated = validateChallengeDates(opts, requestToday(req));
    if (validated.error) return { error: validated.error };
    window = validated;
  }
  const record = {
    challenge,
    kind,
    ...(dailyTarget ? { dailyTarget } : {}),
    currentStreak: 0,
    maxStreak: 0,
    oneTime,
    completed: false,
    history: [],
    ...window
  };
  // Insert at the head so the list is newest-first even before a reload, and so
  // a guest cookie (whose entries have no id to sort on) keeps that order.
  if (req.isAuthenticated && req.isAuthenticated()) {
    req.user.challenges.unshift(record);
    await req.user.save();
    return req.user.challenges;
  }
  const guest = readGuest(req);
  guest.challenges.unshift(record);
  writeGuest(req, res_of(req), guest);
  return guest.challenges;
}

// Renaming, re-windowing and moving the start date share one path.
//
// The start date is allowed to move inside the same window a new challenge
// gets. Moving it later means check-ins before the new first day are no longer
// inside the challenge, so they are removed from history (and the streaks are
// recomputed from what remains). Moving it earlier keeps every entry: nothing
// that used to be inside the window falls outside it. The end date can move
// forward, or be cleared to make the challenge open-ended.
async function updateChallenge(req, id, changes = {}) {
  const authenticated = Boolean(req.isAuthenticated && req.isAuthenticated());
  // Hold the guest document for the whole call so the write persists the same
  // object that the edit mutated.
  const guest = authenticated ? null : readGuest(req);
  const source = authenticated ? req.user.challenges : (guest.challenges || []);
  const item = authenticated
    ? source.id(id)
    : source.find((entry) => String(entry._id) === String(id));
  if (!item) return { error: "not-found" };

  // The reader's day, so moving a start date or reading a streak does not
  // depend on where the server's clock sits.
  const today = requestToday(req);

  const name = changes.challenge === undefined ? undefined : String(changes.challenge || "").trim();
  if (name !== undefined && !name) return { error: "invalid" };

  // A reading challenge's target is editable: the window and the streak stay,
  // only how many ayahs a day counts towards the next check-in changes.
  let dailyTarget;
  if (changes.dailyTarget !== undefined && item.kind === "quran") {
    dailyTarget = Number(changes.dailyTarget);
    if (!Number.isInteger(dailyTarget) || dailyTarget < MIN_DAILY_AYAHS || dailyTarget > MAX_DAILY_AYAHS) {
      return { error: "invalid-target" };
    }
  }

  let startDate;
  if (changes.startDate !== undefined) {
    // A one-time task is a checkbox, not a window.
    if (item.oneTime) return { error: "not-supported" };
    const checked = validateChallengeStart({
      startDate: changes.startDate,
      endDate: item.endDate
    }, today);
    if (checked.error) return { error: checked.error };
    startDate = checked.startDate;
  }

  let endDate;
  if (changes.endDate !== undefined || changes.noEnd) {
    // A one-time task is a checkbox, not a window.
    if (item.oneTime) return { error: "not-supported" };
    const checked = validateChallengeEnd({
      // Validate against the start that will be stored, not the old one, so
      // moving both dates in one request cannot leave end < start.
      startDate: startDate !== undefined ? startDate : item.startDate,
      endDate: changes.endDate,
      noEnd: Boolean(changes.noEnd)
    }, today);
    if (checked.error) return { error: checked.error };
    endDate = checked.endDate;
  }

  if (name !== undefined) item.challenge = name;
  if (dailyTarget !== undefined) item.dailyTarget = dailyTarget;

  if (startDate !== undefined && startDate !== item.startDate) {
    const previousStart = item.startDate || "";
    item.startDate = startDate;
    // Only a later start can strand check-ins. Entries are ISO keys, so a
    // string comparison is the same as a date comparison.
    if (previousStart && startDate > previousStart) {
      item.history = Array.from(item.history || [])
        .filter((day) => day && day >= startDate);
      const status = challengeStatus(today, item.startDate, item.endDate);
      const anchor = status === "ended" && item.endDate ? item.endDate : today;
      item.currentStreak = computeStreak(item.history, anchor);
      item.maxStreak = bestRunFrom(item.history).best;
    }
  }

  if (endDate !== undefined) item.endDate = endDate;

  if (authenticated) await req.user.save();
  else writeGuest(req, res_of(req), guest);
  return { challenge: presentChallenge(item, today) };
}

async function deleteChallenge(req, id) {
  if (req.isAuthenticated && req.isAuthenticated()) {
    const item = req.user.challenges.id(id);
    if (!item) return false;
    item.deleteOne();
    await req.user.save();
    return true;
  }
  const guest = readGuest(req);
  const before = guest.challenges.length;
  guest.challenges = guest.challenges.filter((c) => String(c._id) !== String(id));
  if (guest.challenges.length === before) return false;
  writeGuest(req, res_of(req), guest);
  return true;
}

// Keep one dated record per challenge/day in a newest-first list. A date that
// arrives twice means the same day was re-checked/re-unchecked, so replace it
// rather than letting the chart double-count it.
function mergeChallengeHistory(challenge, completed, dateKey) {
    if (!dateKey) return;
    const history = Array.from(challenge.history || []).filter(Boolean);
    const filtered = history.filter((date) => date !== dateKey);
    challenge.history = completed
        ? [dateKey, ...filtered].slice(0, MAX_CHALLENGE_HISTORY)
        : filtered;
}

// Apply a day's checkboxes: increment the ticked ones, reset the rest.
// `historyDate` (ISO YYYY-MM-DD, optional) records the completion on the
// challenge itself, so the stats page can plot actual days later without
// having to infer them from a streak number.
async function applyStreakUpdate(req, { completedIds, historyDate, reopenId }) {
  const ids = (completedIds || []).map(String);
  const reopen = reopenId ? String(reopenId) : null;

  if (req.isAuthenticated && req.isAuthenticated()) {
    for (const challenge of req.user.challenges) {
      // Reading challenges complete themselves from the reader. The batch
      // route must not reset their streak just because no checkbox named them.
      if (challenge.kind === "quran") continue;
      const cid = String(challenge._id);
      if (challenge.oneTime) {
        if (reopen && reopen === cid) {
          challenge.completed = false;
          mergeChallengeHistory(challenge, false, historyDate);
          continue;
        }
        if (ids.includes(cid)) {
          challenge.completed = true;
          mergeChallengeHistory(challenge, true, historyDate);
        }
        challenge.currentStreak = 0;
        challenge.maxStreak = 0;
        continue;
      }
      const done = ids.includes(cid);
      if (done) {
        challenge.currentStreak = (challenge.currentStreak || 0) + 1;
        if (challenge.currentStreak > (challenge.maxStreak || 0)) {
          challenge.maxStreak = challenge.currentStreak;
        }
      } else {
        challenge.currentStreak = 0;
      }
      mergeChallengeHistory(challenge, done, historyDate);
    }
    await req.user.save();
    return req.user.challenges;
  }

  const guest = readGuest(req);
  for (const challenge of guest.challenges) {
    // Same guard as the account loop: a reading challenge is never reset by a
    // batch that does not know about it.
    if (challenge.kind === "quran") continue;
    const cid = String(challenge._id);
    if (challenge.oneTime) {
      if (reopen && reopen === cid) {
        challenge.completed = false;
        mergeChallengeHistory(challenge, false, historyDate);
        continue;
      }
      if (ids.includes(cid)) {
        challenge.completed = true;
        mergeChallengeHistory(challenge, true, historyDate);
      }
      challenge.currentStreak = 0;
      challenge.maxStreak = 0;
      continue;
    }
    const done = ids.includes(cid);
    if (done) {
      challenge.currentStreak = (challenge.currentStreak || 0) + 1;
      if (challenge.currentStreak > (challenge.maxStreak || 0)) {
        challenge.maxStreak = challenge.currentStreak;
      }
    } else {
      challenge.currentStreak = 0;
    }
    mergeChallengeHistory(challenge, done, historyDate);
  }
  writeGuest(req, res_of(req), guest);
  return guest.challenges;
}

// Toggle one personal challenge's check-in for a single day. Unlike
// applyStreakUpdate this never touches the other challenges and never rewrites
// a day outside the rolling week: the streak is recomputed from the dated
// history, which is the same rule the shared challenges follow.
function toggleChallengeOnDay(challenge, key, today) {
  if (challenge.oneTime) {
    challenge.completed = !challenge.completed;
    // A one-time task keeps at most the day it was completed. Reopening clears
    // it, so re-completing later cannot leave a stale past date behind.
    challenge.history = challenge.completed ? [today] : [];
    return { ok: true, checkedIn: Boolean(challenge.completed) };
  }

  const history = Array.from(challenge.history || []).filter(Boolean);
  const checkedIn = !history.includes(key);
  challenge.history = checkedIn
    ? Array.from(new Set([key, ...history]))
      .sort((a, b) => b.localeCompare(a))
      .slice(0, MAX_CHALLENGE_HISTORY)
    : history.filter((entry) => entry !== key);

  // A finished challenge can still be repaired inside the last week, and its
  // streak must be read at the end date rather than at today.
  const status = challengeStatus(today, challenge.startDate, challenge.endDate);
  const anchor = status === "ended" && challenge.endDate ? challenge.endDate : today;
  challenge.currentStreak = computeStreak(challenge.history, anchor);
  const best = bestRunFrom(challenge.history);
  challenge.maxStreak = best.best;
  return { ok: true, checkedIn };
}

async function toggleChallengeCheckin(req, id, { date } = {}) {
  const today = requestToday(req);
  const key = String(date || today);
  if (!isRealDay(key)) return { error: "invalid-date" };

  if (req.isAuthenticated && req.isAuthenticated()) {
    const challenge = req.user.challenges.id(id);
    if (!challenge) return { error: "not-found" };
    // A reading challenge can only be completed by reading. A checkbox would
    // let someone claim the streak without opening the Qur'an.
    if (challenge.kind === "quran") return { error: "read-required" };
    if (!challenge.oneTime) {
      const range = challengeWindow(today, challenge.startDate, challenge.endDate);
      if (key < range.start || key > range.end) return { error: "invalid-date" };
    }
    const result = toggleChallengeOnDay(challenge, key, today);
    await req.user.save();
    return {
      ...result,
      challenge: presentChallenge(challenge, today),
      challenges: presentChallenges(req.user.challenges, today)
    };
  }

  const guest = readGuest(req);
  const challenge = (guest.challenges || [])
    .find((entry) => String(entry._id) === String(id));
  if (!challenge) return { error: "not-found" };
  if (challenge.kind === "quran") return { error: "read-required" };
  if (!challenge.oneTime) {
    const range = challengeWindow(today, challenge.startDate, challenge.endDate);
    if (key < range.start || key > range.end) return { error: "invalid-date" };
  }
  const result = toggleChallengeOnDay(challenge, key, today);
  writeGuest(req, res_of(req), guest);
  return {
    ...result,
    challenge: presentChallenge(challenge, today),
    challenges: presentChallenges(guest.challenges, today)
  };
}

// --- Reading challenges -----------------------------------------------------
//
// A reading challenge is a personal challenge whose check-in is earned by
// actually opening verses. The reader posts one call per ayah; the server owns
// the day boundary, dedupes by "surah:ayah" and completes the day's check-in
// the moment the target is met. Doing it here (instead of trusting a client
// counter) keeps the streak consistent with the history the stats page reads.
async function recordChallengeAyah(req, id, { surahNo, ayahNo } = {}) {
  const s = Number(surahNo);
  const a = Number(ayahNo);
  if (!Number.isInteger(s) || s < 1 || s > 114) return { error: "invalid-surah" };
  if (!Number.isInteger(a) || a < 1 || a > MAX_AYAHS_PER_SURAH) return { error: "invalid-ayah" };

  const today = requestToday(req);
  const authenticated = Boolean(req.isAuthenticated && req.isAuthenticated());
  const guest = authenticated ? null : readGuest(req);
  const source = authenticated ? req.user.challenges : (guest.challenges || []);
  const challenge = authenticated
    ? source.id(id)
    : source.find((entry) => String(entry._id) === String(id));
  if (!challenge) return { error: "not-found" };
  if (challenge.kind !== "quran") return { error: "not-reading" };

  const status = challengeStatus(today, challenge.startDate, challenge.endDate);
  if (status !== "active") return { error: "not-active" };

  const target = clampDailyTarget(challenge.dailyTarget);
  if (!target) return { error: "invalid-target" };

  // A new day starts a new count. Yesterday's keys are only a progress bar, so
  // dropping them loses nothing that the history does not already record.
  const key = `${s}:${a}`;
  const existing = (challenge.progressDate === today ? Array.from(challenge.progressAyahs || []) : [])
    .filter(Boolean);
  const ayahs = existing.includes(key)
    ? existing
    : [...existing, key].slice(-MAX_DAILY_AYAHS);
  challenge.progressDate = today;
  challenge.progressAyahs = ayahs;

  // Re-reading a verse must not add a second unit, and the check-in is written
  // once per day even if the target is crossed on a later visit.
  const alreadyChecked = (challenge.history || []).includes(today);
  const reached = ayahs.length >= target;
  if (reached && !alreadyChecked) {
    mergeChallengeHistory(challenge, true, today);
    challenge.currentStreak = computeStreak(challenge.history, today);
    challenge.maxStreak = bestRunFrom(challenge.history).best;
  }

  if (authenticated) await req.user.save();
  else writeGuest(req, res_of(req), guest);

  return {
    challenge: presentChallenge(challenge, today),
    challenges: presentChallenges(source, today),
    todayAyahs: ayahs.length,
    checkedIn: reached,
    justCompleted: reached && !alreadyChecked
  };
}

// --- Charity ---------------------------------------------------------------
//
// A charity has a recurring target and a list of dated donations. The target
// is evaluated against the current window (day / week / month / year) so "£50 a
// month" means the current calendar month, while lifetime totals stay visible.
const CHARITY_PERIODS = ["daily", "weekly", "monthly", "yearly"];

const CHARITY_PERIOD_LABELS = {
  daily: "Today",
  weekly: "This week",
  monthly: "This month",
  yearly: "This year"
};

// Zakat is 2.5% of the wealth a person has held for a lunar year. The rate is
// fixed; what the calculator asks for is the wealth, not the rate.
const ZAKAT_RATE = 0.025;
const ZAKAT_RATE_PERCENT = 2.5;
const ZAKAT_MAX_LINES = 12;

// Two decimals is enough for money written in any currency, and rounding here
// keeps a saved target identical to the figure the person saw.
function roundMoney(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.round((number + Number.EPSILON) * 100) / 100;
}

// Charity ids reach the server as 24-character hex strings from the page.
// Checking first keeps a malformed id a plain "not found" instead of a cast
// error thrown from inside the document array.
function isCharityId(value) {
  return /^[a-f0-9]{24}$/i.test(String(value || ""));
}

// Boundaries are local dates, matching the ISO keys salah log and donations
// use. `midnight` forces start/end comparisons into separate day boundary
// rather than relying on the caller having passed a parseable date string.
function shiftDate(date, days) {
  const next = new Date(date.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

function periodBounds(period, referenceDate) {
  const date = referenceDate ? new Date(referenceDate) : new Date();
  const start = new Date(date.getTime());
  const end = new Date(date.getTime());

  if (period === "daily") {
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
  } else if (period === "weekly") {
    // ISO week: Monday is the first day. The +6 so a Sunday stays in the week
    // that ends on Sunday, which reads more familiarly than week-of-year.
    const weekday = (date.getDay() + 6) % 7;
    start.setDate(start.getDate() - weekday);
    start.setHours(0, 0, 0, 0);
    end.setDate(start.getDate() + 6);
    end.setHours(23, 59, 59, 999);
  } else if (period === "monthly") {
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    end.setMonth(start.getMonth() + 1, 0);
    end.setHours(23, 59, 59, 999);
  } else {
    // yearly
    start.setMonth(0, 1);
    start.setHours(0, 0, 0, 0);
    end.setMonth(11, 31);
    end.setHours(23, 59, 59, 999);
  }

  return { start, end, startKey: isoDateKey(start), endKey: isoDateKey(end) };
}

// How many windows of `period` are left in the year, counting the one today
// falls in. Splitting 300 in October gives 3 monthly windows, so 100 a month;
// on 31 December there is one window left and the whole remainder is due then.
function remainingPeriods(period, referenceDate) {
  const date = referenceDate ? new Date(referenceDate) : new Date();
  if (period === "yearly") return 1;
  if (period === "monthly") return Math.max(12 - date.getMonth(), 1);

  const today = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const yearEnd = new Date(date.getFullYear(), 11, 31);
  if (period === "weekly") {
    // Start of the current ISO week, matching periodBounds().
    const weekday = (date.getDay() + 6) % 7;
    const weekStart = new Date(today.getTime());
    weekStart.setDate(weekStart.getDate() - weekday);
    const days = Math.round((yearEnd - weekStart) / 86400000) + 1;
    return Math.max(Math.ceil(days / 7), 1);
  }
  // daily
  const days = Math.round((yearEnd - today) / 86400000) + 1;
  return Math.max(days, 1);
}

// Donations inside one period window. Used for the year's "already given"
// and for the window the split starts in; both must read the same list.
function zakatGivenInPeriod(raw, period, referenceDateKey) {
  const reference = referenceDateKey || isoDateKey(new Date());
  const bounds = periodBounds(period, `${reference}T12:00:00`);
  const given = roundMoney((Array.isArray(raw.donations) ? raw.donations : [])
    .filter((donation) => {
      const date = String(donation.date || "");
      return date >= bounds.startKey && date <= bounds.endKey;
    })
    .reduce((total, donation) => total + (Number(donation.amount) || 0), 0));
  return { given, startKey: bounds.startKey };
}

// Donations already given towards this year's Zakat. The yearly window is the
// same one periodBounds() uses for a yearly charity, so "already given" here
// means the same thing as "this year" on the card.
function zakatYearGiven(raw, referenceDateKey) {
  return zakatGivenInPeriod(raw, "yearly", referenceDateKey).given;
}

// The unpaid part of this year's Zakat, divided over the windows that remain.
// The server works this out again on every save, so the browser cannot choose
// a per-period figure that does not match the donations.
function zakatSplitPlan(raw, period, referenceDateKey) {
  const totalDue = roundMoney(raw && raw.zakat && raw.zakat.due);
  const alreadyGiven = zakatYearGiven(raw, referenceDateKey);
  const remaining = roundMoney(Math.max(totalDue - alreadyGiven, 0));
  const periodsLeft = remainingPeriods(
    period,
    referenceDateKey ? new Date(`${referenceDateKey}T12:00:00`) : new Date()
  );
  const perPeriod = remaining > 0 ? roundMoney(remaining / periodsLeft) : 0;
  // What was given in the window the plan starts in. It is already counted in
  // `alreadyGiven`, so the first window's progress starts from zero instead of
  // showing a target that is partly met by money the plan was built around.
  const start = zakatGivenInPeriod(raw, period, referenceDateKey);
  return {
    totalDue,
    alreadyGiven,
    remaining,
    periodsLeft,
    perPeriod,
    startPeriodStart: start.startKey,
    startPeriodGiven: start.given
  };
}

function presentCharity(charity, referenceDateKey) {
  const raw = charity && typeof charity.toObject === "function"
    ? charity.toObject()
    : { ...charity };
  const target = Number(raw.targetAmount) || 0;
  const donations = Array.isArray(raw.donations) ? raw.donations : [];
  const reference = referenceDateKey || isoDateKey(new Date());
  const bounds = periodBounds(raw.period || "monthly", `${reference}T12:00:00`);
  const storedZakat = raw.kind === "zakat" && raw.zakat ? raw.zakat : null;
  const storedSplit = storedZakat && storedZakat.split && storedZakat.split.period
    ? storedZakat.split
    : null;

  const windowDonated = roundMoney(donations
    .filter((donation) => {
      const date = String(donation.date || "");
      return date >= bounds.startKey && date <= bounds.endKey;
    })
    .reduce((total, donation) => total + (Number(donation.amount) || 0), 0));

  // The money a split was built around is already counted in the year's
  // "remaining". Inside the window the plan started in, it must not count
  // towards the new per-period target as well, or the card would say the
  // monthly goal is part-met while the year still shows the full remainder.
  const donated = storedSplit && storedSplit.startPeriodStart === bounds.startKey
    ? roundMoney(Math.max(windowDonated - (Number(storedSplit.startPeriodGiven) || 0), 0))
    : windowDonated;

  const lifetime = roundMoney(donations.reduce((total, donation) => total + (Number(donation.amount) || 0), 0));
  const remaining = Math.max(target - donated, 0);
  const percent = target > 0 ? Math.min((donated / target) * 100, 100) : 0;

  const presentLine = (line) => ({
    label: String((line && line.label) || ""),
    amount: Number(line && line.amount) || 0
  });
  const zakatGivenThisYear = storedZakat ? zakatYearGiven(raw, reference) : 0;
  const zakatRemaining = storedZakat
    ? roundMoney(Math.max((Number(storedZakat.due) || 0) - zakatGivenThisYear, 0))
    : 0;
  const zakat = storedZakat
    ? {
        assets: (Array.isArray(storedZakat.assets) ? storedZakat.assets : []).map(presentLine),
        liabilities: (Array.isArray(storedZakat.liabilities) ? storedZakat.liabilities : []).map(presentLine),
        nisab: Number(storedZakat.nisab) || 0,
        net: Number(storedZakat.net) || 0,
        due: Number(storedZakat.due) || 0,
        rate: Number(storedZakat.rate) || ZAKAT_RATE_PERCENT,
        calculatedAt: storedZakat.calculatedAt || null,
        // Live figures: donations made towards this year's Zakat, and what is
        // still unpaid. The split plan stores what it was when set.
        givenThisYear: zakatGivenThisYear,
        remaining: zakatRemaining,
        split: storedSplit
          ? {
              period: storedSplit.period,
              totalDue: Number(storedSplit.totalDue) || 0,
              alreadyGiven: Number(storedSplit.alreadyGiven) || 0,
              remaining: Number(storedSplit.remaining) || 0,
              periodsLeft: Number(storedSplit.periodsLeft) || 1,
              perPeriod: Number(storedSplit.perPeriod) || 0,
              startPeriodStart: storedSplit.startPeriodStart || null,
              startPeriodGiven: Number(storedSplit.startPeriodGiven) || 0,
              startedAt: storedSplit.startedAt || null,
              updatedAt: storedSplit.updatedAt || null
            }
          : null
      }
    : null;

  return {
    id: String(raw._id || ""),
    name: raw.name || "",
    // "zakat" tells the page to label the card and offer Recalculate instead
    // of the ordinary target editor.
    kind: raw.kind === "zakat" ? "zakat" : "target",
    zakat,
    period: raw.period || "monthly",
    periodLabel: CHARITY_PERIOD_LABELS[raw.period] || "",
    targetAmount: target,
    donations: donations.map((donation) => ({
      amount: Number(donation.amount) || 0,
      date: donation.date,
      note: donation.note || ""
    })),
    lifeTime: {
      given: lifetime,
      donations: donations.length
    },
    // Current window progress. `periodStart` / `periodEnd` are exposed so the
    // client can render an unambiguous "today / this week..." label.
    progress: {
      donated,
      remaining,
      percent,
      target,
      start: bounds.startKey,
      end: bounds.endKey,
      reference: CHARITY_PERIOD_LABELS[raw.period] || ""
    }
  };
}

async function listCharities(req, referenceDateKey) {
  if (!req.isAuthenticated || !req.isAuthenticated()) return [];
  // Newest first, like challenges and friends' challenges, so adding a target
  // puts it at the top instead of the bottom.
  return newestFirst(req.user.charities || [])
    .map((charity) => presentCharity(charity, referenceDateKey || requestToday(req)));
}

async function addCharity(req, { name, targetAmount, period }) {
  const cleanName = String(name || "").trim();
  const amount = Number(targetAmount);
  const cleanPeriod = String(period || "monthly").trim().toLowerCase();

  if (!cleanName || !Number.isFinite(amount) || amount <= 0
      || !CHARITY_PERIODS.includes(cleanPeriod)) {
    return null;
  }
  if (!req.isAuthenticated || !req.isAuthenticated()) return { loginRequired: true };

  const existing = (req.user.charities || []).find((charity) => charity.name.toLowerCase() === cleanName.toLowerCase());
  if (existing) return { duplicate: true };

  // A short list is deliberate: three targets cover the way people actually
  // give, and a longer list buries the one they are working on. The number is
  // an admin limit, so it can be changed without a deploy.
  const max = await limits.get("charitiesPerUser");
  if (max !== null && (req.user.charities || []).length >= max) {
    return { limitReached: true, max };
  }

  req.user.charities.unshift({
    name: cleanName,
    targetAmount: amount,
    period: cleanPeriod,
    donations: []
  });
  await req.user.save();
  const added = req.user.charities[0];
  return presentCharity(added, requestToday(req));
}

// Normalise the calculator's rows. Blank rows are the form's spare slots, so
// they are dropped; a label without an amount is worth nothing either.
function cleanZakatLines(input) {
  if (!Array.isArray(input)) return [];
  return input
    .slice(0, ZAKAT_MAX_LINES)
    .map((line) => ({
      label: String((line && line.label) || "").trim().slice(0, 60),
      amount: roundMoney(line && line.amount)
    }))
    .filter((line) => line.amount > 0);
}

// The whole calculation in one place, so the server never trusts a total sent
// by the browser. `belowNisab` is kept for the answer the page shows.
function computeZakat(input = {}) {
  const assets = cleanZakatLines(input.assets);
  const liabilities = cleanZakatLines(input.liabilities);
  const totalAssets = roundMoney(assets.reduce((sum, line) => sum + line.amount, 0));
  const totalLiabilities = roundMoney(liabilities.reduce((sum, line) => sum + line.amount, 0));
  const net = roundMoney(Math.max(totalAssets - totalLiabilities, 0));

  // A nisab of 0 means the person did not enter one. Zakat is then worked out
  // on the net wealth as entered, and the page says so.
  const rawNisab = Number(input.nisab);
  const nisab = Number.isFinite(rawNisab) && rawNisab > 0 ? roundMoney(rawNisab) : 0;
  const belowNisab = nisab > 0 && net < nisab;
  const due = net > 0 && !belowNisab ? roundMoney(net * ZAKAT_RATE) : 0;

  return {
    assets,
    liabilities,
    nisab,
    totalAssets,
    totalLiabilities,
    net,
    due,
    rate: ZAKAT_RATE_PERCENT,
    belowNisab
  };
}

// Add the calculator's result as the account's Zakat charity, or move the
// existing one to the new target. There is only ever one: recalculating after
// a purchase changes the target in place, so the donations recorded against
// it stay attached.
async function saveZakat(req, input = {}) {
  if (!req.isAuthenticated || !req.isAuthenticated()) return { loginRequired: true };

  const calculation = computeZakat(input);
  if (!calculation.assets.length) return { invalid: true };

  const existing = (req.user.charities || []).find((charity) => charity.kind === "zakat");
  if (!existing) {
    const max = await limits.get("charitiesPerUser");
    if (max !== null && (req.user.charities || []).length >= max) {
      return { limitReached: true, max };
    }
  }

  // Below the nisab no zakat is due. An existing target is left untouched
  // rather than wiped, because the person may still be giving towards it.
  if (calculation.due <= 0) {
    return { noZakat: true, belowNisab: calculation.belowNisab, net: calculation.net };
  }

  const created = !existing;
  // Remember a split before the calculation object replaces the stored one:
  // recalculating should keep giving on the same schedule.
  const existingSplitPeriod = !created && existing.zakat && existing.zakat.split
    ? existing.zakat.split.period
    : null;
  const existingSplitStartedAt = existingSplitPeriod && existing.zakat.split.startedAt
    ? existing.zakat.split.startedAt
    : null;

  if (created) {
    req.user.charities.unshift({
      name: "Zakat",
      kind: "zakat",
      targetAmount: calculation.due,
      period: "yearly",
      donations: []
    });
  }

  const record = created ? req.user.charities[0] : existing;
  record.targetAmount = calculation.due;
  record.zakat = {
    assets: calculation.assets,
    liabilities: calculation.liabilities,
    nisab: calculation.nisab,
    net: calculation.net,
    due: calculation.due,
    rate: calculation.rate,
    calculatedAt: new Date()
  };

  if (existingSplitPeriod) {
    const plan = zakatSplitPlan(record, existingSplitPeriod, requestToday(req));
    if (plan.remaining > 0) {
      record.period = existingSplitPeriod;
      record.targetAmount = plan.perPeriod;
      record.zakat.split = {
        ...plan,
        period: existingSplitPeriod,
        startedAt: existingSplitStartedAt || new Date(),
        updatedAt: new Date()
      };
    } else {
      // Fully given: keep a plain yearly target with no leftover plan.
      record.period = "yearly";
      record.targetAmount = calculation.due;
      record.zakat.split = undefined;
    }
  }

  await req.user.save();
  return { charity: presentCharity(record, requestToday(req)), created };
}

// Spread the unpaid part of this year's Zakat over the windows left in the
// year. `alreadyGiven` is taken from the donation list, never from the
// browser, and the target becomes the per-window figure (e.g. 300 left in
// October, monthly -> 100 a month). Choosing a period again re-plans with the
// donations made since, so the button can both set and change a split.
async function splitZakat(req, { period } = {}) {
  if (!req.isAuthenticated || !req.isAuthenticated()) return { loginRequired: true };

  const cleanPeriod = String(period || "").trim().toLowerCase();
  if (!CHARITY_PERIODS.includes(cleanPeriod)) return { invalid: true };

  const charity = (req.user.charities || []).find((item) => item.kind === "zakat");
  if (!charity) return { notFound: true };
  if (!charity.zakat || !(Number(charity.zakat.due) > 0)) return { noZakat: true };

  const plan = zakatSplitPlan(charity, cleanPeriod, requestToday(req));
  if (plan.remaining <= 0) return { fullyGiven: true, ...plan };

  const startedAt = charity.zakat.split && charity.zakat.split.startedAt
    ? charity.zakat.split.startedAt
    : new Date();

  charity.period = cleanPeriod;
  charity.targetAmount = plan.perPeriod;
  charity.zakat.split = {
    ...plan,
    period: cleanPeriod,
    startedAt,
    updatedAt: new Date()
  };
  await req.user.save();
  return { charity: presentCharity(charity, requestToday(req)) };
}

// Put the Zakat charity back to one yearly target for the whole amount. The
// donations stay where they are; only the plan is removed.
async function clearZakatSplit(req) {
  if (!req.isAuthenticated || !req.isAuthenticated()) return { loginRequired: true };

  const charity = (req.user.charities || []).find((item) => item.kind === "zakat");
  if (!charity) return { notFound: true };

  const due = roundMoney(charity.zakat && charity.zakat.due);
  charity.period = "yearly";
  if (due > 0) charity.targetAmount = due;
  charity.zakat.split = undefined;
  await req.user.save();
  return { charity: presentCharity(charity, requestToday(req)) };
}

// Only the editable fields can change; donation rows are never overwritten by
// a client-supplied `donations` array. That would let someone silently rewrite
// their giving history.
async function updateCharity(req, id, patch = {}) {
  if (!req.isAuthenticated || !req.isAuthenticated()) return null;
  const charity = req.user.charities.id(id);
  if (!charity) return null;

  if (patch.name !== undefined) {
    const cleanName = String(patch.name || "").trim();
    if (!cleanName) return { invalid: true };
    charity.name = cleanName;
  }
  if (patch.targetAmount !== undefined) {
    const amount = Number(patch.targetAmount);
    if (!Number.isFinite(amount) || amount <= 0) return { invalid: true };
    charity.targetAmount = amount;
  }
  if (patch.period !== undefined) {
    const cleanPeriod = String(patch.period || "").trim().toLowerCase();
    if (!CHARITY_PERIODS.includes(cleanPeriod)) return { invalid: true };
    charity.period = cleanPeriod;
  }

  await req.user.save();
  return presentCharity(charity, requestToday(req));
}

async function deleteCharity(req, id, { moveToId } = {}) {
  if (!req.isAuthenticated || !req.isAuthenticated()) return null;
  if (!isCharityId(id)) return { notFound: true };
  const charity = req.user.charities.id(id);
  if (!charity) return { notFound: true };

  // Deleting can keep the giving history: move every donation to another
  // target first, then remove only the target itself. Both changes are saved
  // together, so a failed delete never leaves the donations half-moved.
  let moved = 0;
  let toName = "";
  if (moveToId) {
    if (!isCharityId(moveToId)) return { invalidTarget: true };
    const target = req.user.charities.id(moveToId);
    if (!target || String(target._id) === String(charity._id)) return { invalidTarget: true };
    if (charity.donations.length) {
      const result = transferDonations(charity, target);
      moved = result.moved;
      toName = target.name || "";
    }
  }

  charity.deleteOne();
  await req.user.save();
  return { deleted: true, moved, toName };
}

// Copy every donation from one charity to another, keeping the notes, then
// clear the source. The merged list is sorted by date so the card's "recent
// donations" really are recent after an old history is moved in.
function transferDonations(from, to) {
  const donations = (from.donations || []).map((donation) => ({
    amount: Number(donation.amount) || 0,
    date: String(donation.date || ""),
    note: String(donation.note || "")
  }));
  const total = roundMoney(donations.reduce((sum, donation) => sum + donation.amount, 0));

  to.donations.push(...donations);
  to.donations.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  from.donations = [];

  return { moved: donations.length, total };
}

// "Move donations" on a charity that is staying. Only the donation rows move;
// both targets and their periods are untouched.
async function moveDonations(req, id, { toId } = {}) {
  if (!req.isAuthenticated || !req.isAuthenticated()) return null;
  if (!isCharityId(id)) return { notFound: true };

  const from = req.user.charities.id(id);
  if (!from) return { notFound: true };

  const targetId = String(toId || "").trim();
  if (!targetId) return { invalid: true };
  if (!isCharityId(targetId)) return { invalidTarget: true };

  const to = req.user.charities.id(targetId);
  if (!to) return { invalidTarget: true };
  if (String(to._id) === String(from._id)) return { sameCharity: true };
  if (!from.donations.length) return { noDonations: true };

  const result = transferDonations(from, to);
  await req.user.save();
  return { moved: result.moved, total: result.total, toName: to.name || "" };
}

// A donation is just a dated amount against the charity's target. Note is
// optional. The returned object re-presents the charity with the same progress
// pipeline, so no route has to recalculate percentages on its own.
async function addDonation(req, id, { amount, date, note } = {}) {
  if (!req.isAuthenticated || !req.isAuthenticated()) return null;

  const value = Number(amount);
  const isoDate = normaliseSalahDate(date);
  if (!Number.isFinite(value) || value <= 0 || !isoDate) return { invalid: true };

  const charity = req.user.charities.id(id);
  if (!charity) return { notFound: true };

  charity.donations.push({
    amount: value,
    date: isoDate,
    note: String(note || "").trim().slice(0, 180)
  });
  await req.user.save();
  return presentCharity(charity, isoDate);
}

// Edit a donation in place. The index is the position in the stored array,
// which is the order the client received it in; donations carry no ids of
// their own, so the position is the handle.
async function updateDonation(req, id, index, { amount, date, note } = {}) {
  if (!req.isAuthenticated || !req.isAuthenticated()) return null;
  const charity = req.user.charities.id(id);
  if (!charity) return { notFound: true };

  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= charity.donations.length) return { notFound: true };

  const value = Number(amount);
  const isoDate = normaliseSalahDate(date);
  if (!Number.isFinite(value) || value <= 0 || !isoDate) return { invalid: true };

  charity.donations[i].amount = value;
  charity.donations[i].date = isoDate;
  charity.donations[i].note = String(note || "").trim().slice(0, 180);
  await req.user.save();
  return presentCharity(charity, isoDate);
}

async function deleteDonation(req, id, index) {
  if (!req.isAuthenticated || !req.isAuthenticated()) return null;
  const charity = req.user.charities.id(id);
  if (!charity) return { notFound: true };

  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= charity.donations.length) return { notFound: true };

  charity.donations.splice(i, 1);
  await req.user.save();
  return presentCharity(charity, requestToday(req));
}

// --- Salah log --------------------------------------------------------------
//
// A day is one { date, values } row; the string itself is documented in
// api/services/salah.js. Dates are stored as ISO keys.
//
// Older logs used the long English label (Sunday, Oct 11, 2026) and one row
// per prayer. Those were rewritten once, by a migration; normaliseSalahDate
// still accepts the label on write, so a tab left open during the deploy does
// not lose a change it is in the middle of making.
const SALAH_DATE_OPTS = {
  weekday: "long", month: "short", day: "2-digit", year: "numeric",
};

function isoDateKey(date) {
  // Local calendar day, not UTC: toISOString() would roll back across the date
  // line. Callers pass the reader's day (req.today) where it matters.
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function longDateLabel(date) {
  return date.toLocaleDateString("en-US", SALAH_DATE_OPTS);
}

// Resolves the ?date= query (or today) into the ISO key the log stores and the
// label the page shows above it.
function resolveSalahDay(queryDate) {
  let date;
  if (queryDate && /^\d{4}-\d{2}-\d{2}$/.test(queryDate)) {
    date = new Date(`${queryDate}T12:00:00`);
    if (isNaN(date.getTime())) date = null;
  }
  const target = date || new Date();
  return {
    iso: isoDateKey(target),
    label: queryDate && !date ? null : longDateLabel(target),
    parsed: Boolean(date),
  };
}

// Normalises an incoming date to ISO. Rejects anything else rather than storing
// a third format, which is how the two got out of hand in the first place.
function normaliseSalahDate(input) {
  const raw = String(input || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  // Accept the legacy long form on write, so an old client keeps working.
  const parsed = new Date(raw);
  if (!isNaN(parsed.getTime())) return isoDateKey(parsed);
  return null;
}

// The salah preferences live on the same settings object as everything else,
// but they are edited through their own routes (below), not `/api/settings`:
// changing a prayer or a value also has to rewrite the stored days.
function salahSettings(req) {
  if (req.isAuthenticated && req.isAuthenticated()) {
    return req.user.settings || {};
  }
  return readGuest(req).settings || {};
}

// The custom prayers in the order the page lists them, which is the saved
// order, not the order they were added in. The page names a custom prayer by
// its position in this list when it renames or removes one, so the server
// must count the same way: counted by the order added, removing "Witr" after
// the two had been swapped removed "Tahajjud" and everything logged for it.
function shownCustomPrayers(settings) {
  return salah.prayerList(settings).filter((prayer) => !prayer.core).map((prayer) => prayer.name);
}

function salahLog(req) {
  if (req.isAuthenticated && req.isAuthenticated()) {
    return req.user.salahLog || [];
  }
  return readGuest(req).salahLog || [];
}

// After the prayer list or the value list changes, every stored day has to
// speak the new vocabulary. Both functions are safe on a log that is already
// in the new shape.
function rewritePrayerSlots(log, oldNames, newNames) {
  for (const row of log) {
    row.values = salah.remapPrayers(row.values, oldNames, newNames);
  }
}

function rewriteOptionSlots(log, from, to) {
  for (const row of log) {
    row.values = salah.replaceValue(row.values, from, to);
  }
}

// A day whose every prayer was cleared is dropped rather than kept as an empty
// row: it would otherwise count as an active day in the stats.
function dropEmptyDays(log) {
  return log.filter((row) => String(row.values || "").trim());
}

async function recordSalah(req, { date, name, value }) {
  const settings = salahSettings(req);
  const index = salah.prayerIndex(settings, name);
  if (index < 0) throw new salah.SalahInputError("unknown-prayer");
  if (!salah.optionFor(settings, value)) throw new salah.SalahInputError("unknown-value");
  const length = salah.prayerNames(settings).length;

  if (req.isAuthenticated && req.isAuthenticated()) {
    const log = req.user.salahLog || (req.user.salahLog = []);
    let row = salah.dayRow(log, date);
    if (!row) {
      // push() casts the literal; read the subdocument back, because writing
      // to the literal would not reach the stored row.
      log.push({ date, values: "" });
      row = log[log.length - 1];
    }
    const values = salah.parseValues(row.values, length);
    values[index] = value;
    row.values = salah.joinValues(values);
    await req.user.save();
    return req.user.salahLog;
  }

  const guest = readGuest(req);
  guest.salahLog = guest.salahLog || [];
  let row = salah.dayRow(guest.salahLog, date);
  if (!row) {
    row = { date, values: "" };
    guest.salahLog.push(row);
  }
  const values = salah.parseValues(row.values, length);
  values[index] = value;
  row.values = salah.joinValues(values);
  writeGuest(req, res_of(req), guest);
  return guest.salahLog;
}

// "Not logged" removes one prayer's status. When that leaves the day empty the
// whole row goes, so the day stops counting towards the history.
async function clearSalah(req, { date, name }) {
  const settings = salahSettings(req);
  const index = salah.prayerIndex(settings, name);
  if (index < 0) throw new salah.SalahInputError("unknown-prayer");
  const length = salah.prayerNames(settings).length;

  if (req.isAuthenticated && req.isAuthenticated()) {
    const log = req.user.salahLog || [];
    const row = salah.dayRow(log, date);
    if (row) {
      const values = salah.parseValues(row.values, length);
      values[index] = "";
      row.values = salah.joinValues(values);
    }
    req.user.salahLog = dropEmptyDays(log);
    await req.user.save();
    return req.user.salahLog;
  }

  const guest = readGuest(req);
  const log = guest.salahLog || [];
  const row = salah.dayRow(log, date);
  if (row) {
    const values = salah.parseValues(row.values, length);
    values[index] = "";
    row.values = salah.joinValues(values);
  }
  guest.salahLog = dropEmptyDays(log);
  writeGuest(req, res_of(req), guest);
  return guest.salahLog;
}

// Several days at once: the same value for the chosen prayers on every day
// from `from` to `to` (both included, at most SALAH_BULK_DAYS of them).
//
// With `fill`, only the prayers that have nothing logged are written, which
// is the ordinary use: catching up on days that were left empty, or marking
// the rest of a day. Without it, what was logged is replaced; and an empty
// value then clears the chosen prayers, which is the way back from a mistake.
//
// `closed` is the prayers whose time has not begun on `today`; they are left
// alone on that day and counted as skipped. The route works it out, so this
// function never has to ask for prayer times.
const SALAH_BULK_DAYS = 92;

function bulkDays(from, to) {
  const days = [];
  for (let day = from; day <= to && days.length <= SALAH_BULK_DAYS; day = shiftDay(day, 1)) days.push(day);
  return days;
}

async function recordSalahBulk(req, { from, to, names, value, fill, today, closed }) {
  const settings = salahSettings(req);
  const prayers = salah.prayerNames(settings);
  const indexes = [];
  for (const name of Array.isArray(names) ? names : []) {
    const index = salah.prayerIndex(settings, name);
    if (index < 0) throw new salah.SalahInputError("unknown-prayer");
    if (!indexes.includes(index)) indexes.push(index);
  }
  if (!indexes.length) throw new salah.SalahInputError("unknown-prayer");

  let text = "";
  if (String(value || "").trim()) {
    const option = salah.optionFor(settings, value);
    if (!option) throw new salah.SalahInputError("unknown-value");
    text = option.value;
  } else if (fill) {
    // Nothing to fill the empty ones with.
    throw new salah.SalahInputError("unknown-value");
  }

  const days = bulkDays(from, to);
  if (!days.length || days.length > SALAH_BULK_DAYS) throw new salah.SalahInputError("too-many-days");
  const shut = closed instanceof Set ? closed : new Set();

  const account = Boolean(req.isAuthenticated && req.isAuthenticated());
  const guest = account ? null : readGuest(req);
  const log = account
    ? (req.user.salahLog || (req.user.salahLog = []))
    : (guest.salahLog || (guest.salahLog = []));

  let changed = 0;
  let skipped = 0;
  for (const day of days) {
    let row = salah.dayRow(log, day);
    const values = salah.parseValues(row ? row.values : "", prayers.length);
    let touched = false;
    for (const index of indexes) {
      if (fill && values[index]) continue;
      if (day === today && shut.has(prayers[index].toLowerCase())) {
        skipped += 1;
        continue;
      }
      if (values[index] === text) continue;
      values[index] = text;
      touched = true;
      changed += 1;
    }
    if (!touched) continue;
    if (!row) {
      // push() casts the literal; read the subdocument back, because writing
      // to the literal would not reach the stored row.
      log.push({ date: day, values: "" });
      row = log[log.length - 1];
    }
    row.values = salah.joinValues(values);
  }

  if (changed) {
    if (account) {
      req.user.salahLog = dropEmptyDays(log);
      await req.user.save();
    } else {
      guest.salahLog = dropEmptyDays(log);
      writeGuest(req, res_of(req), guest);
    }
  }
  return { changed, skipped, days: days.length };
}

// ---- Salah customisation ----------------------------------------------------
//
// Account-only, like the log itself. Each helper takes one change, validates
// it against the live admin limits, rewrites the stored days if the change
// renames or removes something, and saves once.

function requireSalahAccount(req) {
  if (!(req.isAuthenticated && req.isAuthenticated())) {
    throw new salah.SalahInputError("account-required");
  }
  return req.user;
}

async function addSalahPrayer(req, name) {
  const user = requireSalahAccount(req);
  const settings = user.settings || (user.settings = {});
  const max = await limits.get("salahCustomPrayers");
  settings.salahPrayers = salah.normalisePrayers(
    [...salah.customPrayers(settings), name], max
  );
  // It joins at the end of the order the person has built so far, rather than
  // pushing the five fard prayers aside.
  settings.salahPrayerOrder = salah.orderedPrayerNames(settings);
  await user.save();
  return salah.customPrayers(settings);
}

// Renaming a custom prayer keeps its place in every day's string, so its logged
// statuses follow the new name without touching the log. The name itself is
// still checked against the same rules as a new one.
async function updateSalahPrayer(req, { index, name }) {
  const user = requireSalahAccount(req);
  const settings = user.settings || (user.settings = {});
  const current = shownCustomPrayers(settings);
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= current.length) {
    throw new salah.SalahInputError("not-found");
  }
  const max = await limits.get("salahCustomPrayers");
  const orderBefore = salah.orderedPrayerNames(settings);
  const previous = current[i];
  const next = current.map((prayer, position) => (position === i ? name : prayer));
  settings.salahPrayers = salah.normalisePrayers(next, max);
  const renamed = settings.salahPrayers[i];
  // The slot stays where it was, so no stored day is rewritten; only the saved
  // order has to learn the new name.
  settings.salahPrayerOrder = orderBefore.map((entry) => (
    entry === previous ? renamed : entry
  ));
  await user.save();
  return salah.customPrayers(settings);
}

// `index` is the row's position in the custom list, not in the full prayer
// list. The five fard prayers are never removable.
async function removeSalahPrayer(req, index) {
  const user = requireSalahAccount(req);
  const settings = user.settings || (user.settings = {});
  const current = shownCustomPrayers(settings);
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= current.length) {
    throw new salah.SalahInputError("not-found");
  }
  const oldNames = salah.prayerNames(settings);
  const removed = current[i];
  settings.salahPrayerOrder = oldNames.filter((entry) => entry !== removed);
  settings.salahPrayers = current.filter((_, position) => position !== i);
  const newNames = salah.prayerNames(settings);
  rewritePrayerSlots(user.salahLog || [], oldNames, newNames);
  user.salahLog = dropEmptyDays(user.salahLog || []);
  await user.save();
  return salah.customPrayers(settings);
}

// Moving a prayer changes the order of the slots, so every stored day is
// rewritten by name: each status travels with its own prayer. `order` must be
// the same list, rearranged - never longer or shorter.
async function reorderSalahPrayers(req, order) {
  const user = requireSalahAccount(req);
  const settings = user.settings || (user.settings = {});
  const current = salah.prayerNames(settings);
  const next = salah.normaliseOrder(order, current);
  if (next.some((name, position) => name !== current[position])) {
    rewritePrayerSlots(user.salahLog || [], current, next);
  }
  settings.salahPrayerOrder = next;
  // The custom prayers are kept in the same order, as the custom values are,
  // so the stored list and the list on the page never disagree.
  const core = new Set(salah.CORE_PRAYERS.map((name) => name.toLowerCase()));
  settings.salahPrayers = next.filter((name) => !core.has(name.toLowerCase()));
  await user.save();
  return salah.prayerNames(settings);
}

async function addSalahOption(req, { label, counts }) {
  const user = requireSalahAccount(req);
  const settings = user.settings || (user.settings = {});
  const max = await limits.get("salahCustomOptions");
  settings.salahOptions = salah.normaliseOptions(
    [...salah.customOptions(settings), { label, counts }], max
  );
  settings.salahValueOrder = salah.optionList(settings).map((option) => option.label);
  await user.save();
  return salah.customOptions(settings);
}

// Renaming a value rewrites it in every stored day, so old history keeps
// reading as the same status under its new name.
async function updateSalahOption(req, { index, label, counts }) {
  const user = requireSalahAccount(req);
  const settings = user.settings || (user.settings = {});
  const current = salah.customOptions(settings);
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= current.length) {
    throw new salah.SalahInputError("not-found");
  }
  const max = await limits.get("salahCustomOptions");
  const orderBefore = salah.optionList(settings).map((option) => option.label);
  const oldLabel = current[i].label;
  const next = current.map((option, position) => (
    position === i ? { label, counts } : option
  ));
  settings.salahOptions = salah.normaliseOptions(next, max);
  const newLabel = settings.salahOptions[i].label;
  settings.salahValueOrder = orderBefore.map((entry) => (
    entry === oldLabel ? newLabel : entry
  ));
  if (oldLabel !== newLabel) {
    rewriteOptionSlots(user.salahLog || [], oldLabel, newLabel);
  }
  await user.save();
  return salah.customOptions(settings);
}

// Deleting a value clears it from the days it was used on. The prayer stays
// logged only if it had another status, which it cannot have: one status per
// prayer. So those slots become "not logged" and an emptied day is dropped.
async function removeSalahOption(req, index) {
  const user = requireSalahAccount(req);
  const settings = user.settings || (user.settings = {});
  const current = salah.customOptions(settings);
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= current.length) {
    throw new salah.SalahInputError("not-found");
  }
  const orderBefore = salah.optionList(settings).map((option) => option.label);
  const removed = current[i].label;
  settings.salahOptions = current.filter((_, position) => position !== i);
  settings.salahValueOrder = orderBefore.filter((entry) => entry !== removed);
  rewriteOptionSlots(user.salahLog || [], removed, "");
  user.salahLog = dropEmptyDays(user.salahLog || []);
  await user.save();
  return salah.customOptions(settings);
}

// Values are stored by their text, so moving one never touches a logged day.
// The custom values are also re-stored in the new order, because the page uses
// a custom value's position in that list to edit or remove it.
async function reorderSalahOptions(req, order) {
  const user = requireSalahAccount(req);
  const settings = user.settings || (user.settings = {});
  const current = salah.optionList(settings).map((option) => option.label);
  // The page may not list every standard value ("Excused" is shown to the
  // sisters only): one it left out keeps its usual place.
  const next = salah.normaliseOrder(salah.withNewStandard(Array.isArray(order) ? order : []), current);
  const locked = new Set(salah.LOCKED_OPTIONS.map((option) => option.label.toLowerCase()));
  const byLabel = new Map(salah.customOptions(settings).map((option) => [option.label, option]));
  settings.salahValueOrder = next;
  settings.salahOptions = next
    .filter((label) => !locked.has(label.toLowerCase()))
    .map((label) => ({
      label,
      counts: byLabel.get(label).counts
    }));
  await user.save();
  return settings.salahValueOrder;
}

// --- Telegram ---------------------------------------------------------------

async function getTelegramChatId(req) {
  if (req.isAuthenticated && req.isAuthenticated()) {
    return req.user.telegramChatId || "";
  }
  return readGuest(req).telegramChatId || "";
}

async function setTelegramChatId(req, chatId) {
  if (req.isAuthenticated && req.isAuthenticated()) {
    req.user.telegramChatId = chatId;
    await req.user.save();
    return;
  }
  const guest = readGuest(req);
  guest.telegramChatId = chatId;
  writeGuest(req, res_of(req), guest);
}

function clearGuestCookie(req, res) {
  clearGuest(req, res);
}

// Favourite ayahs are account-only. Unlike challenges or last-read, there is no
// guest equivalent: an anonymous reader has no durable store big enough for
// coordinates plus text, and a guest who signs in would find their stars gone
// with nothing to merge. The UI therefore prompts for a sign-in rather than
// offering a favourite that silently disappears.
function listFavourites(req) {
    if (!req.isAuthenticated || !req.isAuthenticated()) return [];
    return Array.from(req.user.favoriteAyahs || [])
        .map((f) => ({ surahNo: Number(f.surahNo), ayahNo: Number(f.ayahNo) }))
        .filter((f) => Number.isInteger(f.surahNo) && Number.isInteger(f.ayahNo));
}

async function toggleFavourite(req, { surahNo, ayahNo }) {
    if (!req.isAuthenticated || !req.isAuthenticated()) {
        return { ok: false, reason: "login-required", favorited: false };
    }
    const nowFavorited = req.user.toggleFavoriteAyah(surahNo, ayahNo);
    await req.user.save();
    return { ok: true, favorited: nowFavorited };
}

// Hadith bookmarks: same contract as toggleFavourite.
async function toggleHadithBookmark(req, { collection, number }) {
    if (!req.isAuthenticated || !req.isAuthenticated()) {
        return { ok: false, reason: "login-required", bookmarked: false };
    }
    const nowBookmarked = req.user.toggleHadithBookmark(collection, number);
    await req.user.save();
    return { ok: true, bookmarked: nowBookmarked };
}

// Dua bookmarks: ids only, because the texts are generated per language in the
// browser. The order is newest first, like the other bookmark lists.
function listDuaBookmarks(req) {
    if (!req.isAuthenticated || !req.isAuthenticated()) return [];
    return Array.from(req.user.bookmarkDuas || [])
        .map((entry) => Number(entry.id))
        .filter((id) => Number.isInteger(id));
}

async function toggleDuaBookmark(req, { id }) {
    if (!req.isAuthenticated || !req.isAuthenticated()) {
        return { ok: false, reason: "login-required", bookmarked: false };
    }
    const nowBookmarked = req.user.toggleDuaBookmark(id);
    await req.user.save();
    return { ok: true, bookmarked: nowBookmarked };
}

module.exports = {
  attachResponse,
  getSettings,
  updateSettings,
  getLastReadSurahs,
  getLastReadHistory,
  recordSurahRead,
  getLastReadForSurah,
  recordAyahRead,
  recordAudioProgress,
  clearAudioProgress,
  listChallenges,
  addChallenge,
  updateChallenge,
  deleteChallenge,
  applyStreakUpdate,
  toggleChallengeCheckin,
  recordChallengeAyah,
  salahSettings,
  salahLog,
  recordSalah,
  recordSalahBulk,
  SALAH_BULK_DAYS,
  clearSalah,
  resolveSalahDay,
  normaliseSalahDate,
  addSalahPrayer,
  updateSalahPrayer,
  removeSalahPrayer,
  reorderSalahPrayers,
  addSalahOption,
  updateSalahOption,
  removeSalahOption,
  reorderSalahOptions,
  listCharities,
  addCharity,
  saveZakat,
  computeZakat,
  splitZakat,
  clearZakatSplit,
  updateCharity,
  deleteCharity,
  moveDonations,
  updateDonation,
  deleteDonation,
  addDonation,
  CHARITY_PERIODS,
  CHARITY_PERIOD_LABELS,
  getTelegramChatId,
  setTelegramChatId,
  listFavourites,
  toggleFavourite,
  toggleHadithBookmark,
  listDuaBookmarks,
  toggleDuaBookmark,
  clearGuestCookie,
  defaults
};
