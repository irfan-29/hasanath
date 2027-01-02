// Anonymous, cookie-backed storage.
//
// Logged-out visitors should be able to tick off a surah, track a salah or add
// a challenge without an account, and have that work carry over when they
// finally sign in. Cookies are signed and capped well under the 4KB browser
// limit; anything that would overflow is dropped oldest-first rather than
// silently failing to save.

const COOKIE_NAME = "salah_guest";
const MAX_COOKIE_BYTES = 3800;
const MAX_CHALLENGES = 25;
const MAX_SALAH_ENTRIES = 60;
const MAX_LAST_READ = 5;

const { METHOD_IDS } = require("../services/prayerTimes.js");
const salah = require("../services/salah.js");

function emptyGuest() {
  return {
    lastReadSurahs: [],
    challenges: [],
    salahLog: [],
    settings: {},
    telegramChatId: ""
  };
}

// Shape + bound everything on the way in, so a hand-crafted cookie can never
// smuggle odd types into Mongoose.
function sanitize(raw) {
  const out = emptyGuest();
  if (!raw || typeof raw !== "object") return out;

  // Cookies written before the history became one string per surah kept the
  // exact positions in `lastReadAyahs` / `lastReadAyah`. Fold them into the
  // "surah" / "surah:ayah" entries so old cookies migrate on their next write.
  const legacyPositions = new Map();
  if (Array.isArray(raw.lastReadAyahs)) {
    for (const entry of raw.lastReadAyahs) {
      if (!entry || typeof entry !== "object") continue;
      const surahNo = Number(entry.surahNo);
      const ayahNo = Number(entry.ayahNo);
      if (
        Number.isInteger(surahNo) && surahNo >= 1 && surahNo <= 114
        && Number.isInteger(ayahNo) && ayahNo >= 1 && ayahNo <= 286
      ) {
        legacyPositions.set(surahNo, ayahNo);
      }
    }
  }
  if (raw.lastReadAyah && typeof raw.lastReadAyah === "object" && !Array.isArray(raw.lastReadAyah)) {
    const surahNo = Number(raw.lastReadAyah.surahNo);
    const ayahNo = Number(raw.lastReadAyah.ayahNo);
    if (
      Number.isInteger(surahNo) && surahNo >= 1 && surahNo <= 114
      && Number.isInteger(ayahNo) && ayahNo >= 1 && ayahNo <= 286
      && !legacyPositions.has(surahNo)
    ) {
      legacyPositions.set(surahNo, ayahNo);
    }
  }

  if (Array.isArray(raw.lastReadSurahs)) {
    const seen = new Set();
    for (const entry of raw.lastReadSurahs) {
      const [surahPart, ayahPart] = String(entry).split(":");
      const surahNo = Number(String(surahPart).replace(/[^\d]/g, ""));
      if (!Number.isInteger(surahNo) || surahNo < 1 || surahNo > 114 || seen.has(surahNo)) continue;
      const candidate = ayahPart !== undefined ? Number(ayahPart) : legacyPositions.get(surahNo);
      const ayahNo = Number.isInteger(candidate) && candidate >= 1 && candidate <= 286 ? candidate : 1;
      seen.add(surahNo);
      out.lastReadSurahs.push(`${surahNo}:${ayahNo}`);
      if (out.lastReadSurahs.length >= MAX_LAST_READ) break;
    }
  }
  if (!out.lastReadSurahs.length) {
    // A cookie with only the old single position still gets one entry.
    for (const [surahNo, ayahNo] of legacyPositions) {
      out.lastReadSurahs.push(`${surahNo}:${ayahNo}`);
      break;
    }
  }

  if (Array.isArray(raw.challenges)) {
    out.challenges = raw.challenges
      .filter((c) => c && typeof c === "object" && typeof c.challenge === "string" && c.challenge.trim())
      .slice(0, MAX_CHALLENGES)
      .map((c) => ({
        _id: c._id ? String(c._id).slice(0, 40) : undefined,
        challenge: String(c.challenge).slice(0, 120),
        currentStreak: Number(c.currentStreak) || 0,
        maxStreak: Number(c.maxStreak) || 0,
        oneTime: Boolean(c.oneTime),
        completed: Boolean(c.completed),
        // ISO day keys. Bounded like the rest of the cookie so a hand-written
        // value cannot store an arbitrarily long string.
        startDate: c.startDate ? String(c.startDate).slice(0, 10) : undefined,
        endDate: c.endDate ? String(c.endDate).slice(0, 10) : undefined,
        history: Array.isArray(c.history) ? c.history.slice(0, 40).map((d) => String(d).slice(0, 40)) : undefined,
        // Reading challenges. The guest store never creates one (creating
        // needs an account) but a merged cookie can carry one, and the shape
        // must survive a read/write cycle or the progress bar resets to zero.
        kind: c.kind === "quran" ? "quran" : "manual",
        dailyTarget: Number.isFinite(Number(c.dailyTarget))
          ? Math.min(50, Math.max(1, Math.round(Number(c.dailyTarget))))
          : undefined,
        progressDate: c.progressDate ? String(c.progressDate).slice(0, 10) : undefined,
        progressAyahs: Array.isArray(c.progressAyahs)
          ? c.progressAyahs.slice(0, 50).map((key) => String(key).slice(0, 12))
          : undefined
      }));
  }

  if (Array.isArray(raw.salahLog)) {
    out.salahLog = raw.salahLog
      .filter((s) => s && typeof s === "object"
        && (typeof s.values === "string" || typeof s.name === "string"))
      .slice(0, MAX_SALAH_ENTRIES)
      .map((s) => {
        // New shape: one row per day. Old cookies carry one row per prayer;
        // they are kept as they are and lifted into a day when the guest logs
        // in, so nothing is lost for someone who visited before the change.
        if (typeof s.values === "string") {
          return {
            date: String(s.date || "").slice(0, 10),
            values: String(s.values).slice(0, 200)
          };
        }
        return {
          date: String(s.date || "").slice(0, 40),
          name: String(s.name).slice(0, 60),
          value: String(s.value || "").slice(0, 60)
        };
      });
  }

  if (raw.settings && typeof raw.settings === "object") {
    const s = raw.settings;
    out.settings = {
      defaultHome: s.defaultHome ? String(s.defaultHome).slice(0, 40) : undefined,
      location: s.location ? String(s.location).slice(0, 120) : undefined,
      // Prayer times are computed from these coordinates. Bounded and
      // normalised here for the same reason as everything else: the cookie is
      // attacker-writable, so nothing may be trusted verbatim.
      locationLat: s.locationLat === null || s.locationLat === undefined || s.locationLat === ""
        ? undefined
        : Number.isFinite(Number(s.locationLat))
          ? Math.min(90, Math.max(-90, Number(s.locationLat)))
          : undefined,
      locationLng: s.locationLng === null || s.locationLng === undefined || s.locationLng === ""
        ? undefined
        : Number.isFinite(Number(s.locationLng))
          ? Math.min(180, Math.max(-180, Number(s.locationLng)))
          : undefined,
      locationTimezone: s.locationTimezone ? String(s.locationTimezone).slice(0, 64) : undefined,
      calculationMethod: METHOD_IDS.includes(Number(s.calculationMethod))
        ? Number(s.calculationMethod)
        : undefined,
      asrSchool: Number(s.asrSchool) === 1 ? 1 : Number(s.asrSchool) === 0 ? 0 : undefined,
      timeFormat: s.timeFormat === "12h" || s.timeFormat === "24h" ? s.timeFormat : undefined,
      // Brother or sister, once the person has said: the Salah tracker offers
      // "Excused" to the sisters. Nothing else is kept.
      gender: s.gender === "male" || s.gender === "female" ? s.gender : undefined,
      // Whole days -2...+2. The cookie is attacker-writable, so the same range
      // the Settings page offers is enforced here too.
      hijriAdjustment: Number.isFinite(Number(s.hijriAdjustment)) && Math.abs(Number(s.hijriAdjustment)) <= 2
        ? Math.trunc(Number(s.hijriAdjustment))
        : undefined,
      favoriteReciter: Number.isFinite(Number(s.favoriteReciter)) ? Number(s.favoriteReciter) : undefined,
      favoriteFont: s.favoriteFont ? String(s.favoriteFont).slice(0, 40) : undefined,
      favoriteEdition: Array.isArray(s.favoriteEdition)
        ? s.favoriteEdition.slice(0, 12).map((e) => String(e).slice(0, 120))
        : undefined,
      primaryTranslation: s.primaryTranslation ? String(s.primaryTranslation).slice(0, 120) : undefined,
      // "system" follows the device. It was not in this list, so a guest who
      // chose it was quietly given the default instead: the save answered
      // "Settings updated" and the app stayed light on a phone set to dark.
      theme: ["light", "dark", "system"].includes(s.theme) ? s.theme : undefined,
      // Accent is one of the stylesheet's palette ids; anything else is
      // discarded so the cookie cannot point the app at a missing palette.
      accent: ["green", "blue", "violet", "gold", "rose", "ocean"].includes(s.accent)
        ? s.accent
        : undefined,
      // Interface typography, same whitelist treatment: the font id is length
      // bounded only (it is translated to a known stack on the client), while
      // the two text scales are clamped so a hand-edited cookie cannot shrink
      // or blow up the app's type.
      // The glass look. It is on unless switched off (see defaults() in
      // services/userData.js), so "off" is the choice that has to be kept;
      // "on" is kept too, for cookies written before it became the default.
      glass: s.glass === true ? true : s.glass === false ? false : undefined,
      appFont: s.appFont ? String(s.appFont).slice(0, 24) : undefined,
      appFontSize: Number.isFinite(Number(s.appFontSize))
        ? Math.min(150, Math.max(80, Math.round(Number(s.appFontSize))))
        : undefined,
      quranFontSize: Number.isFinite(Number(s.quranFontSize))
        ? Math.min(150, Math.max(80, Math.round(Number(s.quranFontSize))))
        : undefined,
      translationFontSize: Number.isFinite(Number(s.translationFontSize))
        ? Math.min(150, Math.max(80, Math.round(Number(s.translationFontSize))))
        : undefined,
      // Absent from this whitelist until now, which silently discarded the field
      // on every cookie write: writeGuest -> withinBudget -> sanitize rebuilds
      // settings key by key, so a key not named here is dropped no matter what
      // recordAudioProgress put in it. Guests could therefore never
      // resume a recitation, while signed-in users always could - and the
      // failure was invisible, because the write still returned { ok: true }.
      //
      // Validated rather than copied: the cookie is attacker-writable, so bounds
      // are enforced here the same way as everything else above. surahNo is
      // clamped to the 114 surahs rather than merely checked, so a stale or
      // hand-edited cookie cannot point the player at a surah that does not
      // exist.
      // Array excluded explicitly: typeof [] is "object", so without the isArray
      // check a cookie carrying audioProgress:[1,2,3] would sanitise to {} and
      // be accepted as a (degenerate) progress object. Harmless downstream -
      // {} has no surahNo, so the restore path bails - but correct to reject.
      audioProgress: s.audioProgress && typeof s.audioProgress === "object"
        && !Array.isArray(s.audioProgress) ? {
        surahNo: Number.isInteger(Number(s.audioProgress.surahNo))
          ? Math.min(114, Math.max(1, Number(s.audioProgress.surahNo)))
          : undefined,
        surahName: s.audioProgress.surahName ? String(s.audioProgress.surahName).slice(0, 60) : undefined,
        time: Number.isFinite(Number(s.audioProgress.time)) && Number(s.audioProgress.time) >= 0
          ? Number(s.audioProgress.time)
          : undefined
      } : undefined
    };

    // Drop keys that sanitised to nothing.
    //
    // JSON.stringify already omits undefined when the cookie is WRITTEN, so the
    // cookie itself never carries these keys. But sanitize also rebuilds the
    // object on every READ, and it re-adds each whitelisted key as `undefined`.
    // getSettings does `{ ...defaults(), ...guest.settings }`, so those explicit
    // undefineds overwrote the defaults rather than deferring to them: a guest
    // who changed nothing but the theme came back with no location, no reciter,
    // no font and no editions.
    //
    // It stayed hidden because /api/settings re-applies its own `|| default` to
    // every single field, which is precisely what a defaults-merge is for. The
    // first code to read a setting raw - the homePath lookup in /api/app/meta -
    // surfaced it immediately as "/" going to the wrong page.
    out.settings = Object.fromEntries(
      Object.entries(out.settings).filter(([, value]) => value !== undefined)
    );
  }

  if (raw.telegramChatId) out.telegramChatId = String(raw.telegramChatId).replace(/[^\d-]/g, "").slice(0, 24);

  return out;
}

function readGuest(req) {
  // Cache on the request. Several helpers can write within a single request
  // (e.g. recording a surah read then saving audio progress). Without this,
  // each write re-read the untouched cookie header and the second write would
  // clobber the first one's changes.
  if (req._salahGuestCache) return req._salahGuestCache;

  // cookie-parser MOVES signed cookies out of req.cookies into
  // req.signedCookies (see signedCookies() in cookie-parser/index.js), so a
  // signed cookie is only visible in the latter.
  const raw = (req.signedCookies && req.signedCookies[COOKIE_NAME])
    ?? (req.cookies ? req.cookies[COOKIE_NAME] : null);
  if (!raw || typeof raw !== "string") {
    req._salahGuestCache = emptyGuest();
    return req._salahGuestCache;
  }
  try {
    req._salahGuestCache = sanitize(JSON.parse(raw));
  } catch (err) {
    req._salahGuestCache = emptyGuest();
  }
  return req._salahGuestCache;
}

// Drop the oldest challenges/salah rows if the payload would exceed the cookie
// budget. A silently-dropped row beats a rejected Set-Cookie header, which would
// throw and 500 the user's save.
function withinBudget(guest) {
  let working = sanitize(guest);
  while (JSON.stringify(working).length > MAX_COOKIE_BYTES) {
    if (working.salahLog.length) working.salahLog.pop();
    else if (working.challenges.length) working.challenges.pop();
    else return { guest: working, dropped: true };
  }
  return { guest: working, dropped: false };
}

function writeGuest(req, res, guest) {
  if (res.headersSent) return;
  const { guest: trimmed } = withinBudget(guest);
  // Keep the per-request cache in step with what we just persisted.
  req._salahGuestCache = trimmed;
  try {
    res.cookie(COOKIE_NAME, JSON.stringify(trimmed), {
      httpOnly: true,
      sameSite: "lax",
      signed: true,
      maxAge: 30 * 24 * 60 * 60 * 1000 // 30 days
    });
  } catch (err) {
    // Cookie rejected (too large, or headers already flushed). Non-fatal.
    console.error("guest cookie: write failed -", err.message);
  }
}

function clearGuest(req, res) {
  req._salahGuestCache = null;
  if (!res.headersSent) res.clearCookie(COOKIE_NAME);
}

// Merge guest data into the freshly authenticated user.
//
// A new account (just signed up) has nothing of its own yet, so it takes
// everything the person chose while signed out. An existing account keeps
// what it already has: signing in on a browser where someone tried other
// settings must not overwrite the account's own. There the guest's choices
// only fill settings the account never set (say, a location), and the
// account wins wherever both have a value. Reading history, challenges and
// the salah log are still added to, with the account's entries winning on
// the same day, prayer or challenge.
async function mergeGuestIntoUser(req, user, { isNew = false } = {}) {
  const guest = readGuest(req);
  let changed = false;

  const own = user.settings && typeof user.settings.toObject === 'function'
    ? user.settings.toObject()
    : { ...(user.settings || {}) };
  const guestSettings = guest.settings || {};
  let mergedSettings;
  if (isNew) {
    mergedSettings = { ...own, ...guestSettings };
    // The glass look, on or off, chosen before signing up is the new
    // account's own choice (see getSettings in services/userData.js).
    if (guestSettings.glass !== undefined) mergedSettings.glassChosen = true;
    if (Object.keys(guestSettings).length) changed = true;
  } else {
    mergedSettings = { ...own };
    for (const [key, value] of Object.entries(guestSettings)) {
      const mine = own[key];
      const unset = mine === undefined || mine === null || mine === ''
        || (Array.isArray(mine) && mine.length === 0);
      if (unset && value !== undefined) {
        mergedSettings[key] = value;
        changed = true;
      }
    }
  }

  const lastRead = mergeLastRead(user.lastReadSurahs || [], guest.lastReadSurahs);
  if (JSON.stringify(lastRead) !== JSON.stringify(user.lastReadSurahs || [])) changed = true;

  const challenges = mergeChallenges(user.challenges || [], guest.challenges, { accountWins: !isNew });
  if (challenges.length !== (user.challenges || []).length) changed = true;

  const salahLog = mergeSalahLog(user.salahLog || [], guest.salahLog, user.settings || {}, { accountWins: !isNew });
  if (salahLog.length !== (user.salahLog || []).length) changed = true;

  const telegramChatId = isNew
    ? guest.telegramChatId || user.telegramChatId
    : user.telegramChatId || guest.telegramChatId;

  if (!changed) {
    if (guest.telegramChatId && guest.telegramChatId !== user.telegramChatId && (isNew || !user.telegramChatId)) {
      user.telegramChatId = guest.telegramChatId;
      await user.save();
    }
    return { merged: false };
  }

  user.settings = mergedSettings;
  user.lastReadSurahs = lastRead;
  user.challenges = challenges;
  user.salahLog = salahLog;
  user.telegramChatId = telegramChatId;
  await user.save();

  return { merged: true, counts: {
    challenges: challenges.length,
    salahLog: salahLog.length,
    lastReadSurahs: lastRead.length
  } };
}

// Guest entries win over the account's, then the merged history decides the
// order and which surahs survive. A newer "surah:ayah" keeps its verse; a bare
// surah number stays bare.
function mergeLastRead(account, guest) {
  const seen = new Set();
  const out = [];
  for (const entry of [...guest, ...account]) {
    const [surahPart, ayahPart] = String(entry).split(':');
    const surahNo = Number(surahPart);
    if (!Number.isInteger(surahNo) || surahNo < 1 || surahNo > 114 || seen.has(surahNo)) continue;
    const ayahNo = Number(ayahPart);
    const hasAyah = ayahPart !== undefined
      && Number.isInteger(ayahNo) && ayahNo >= 1 && ayahNo <= 286;
    seen.add(surahNo);
    out.push(`${surahNo}:${hasAyah ? ayahNo : 1}`);
    if (out.length >= MAX_LAST_READ) break;
  }
  return out;
}

// On a name collision a new account takes the guest's challenge and an
// existing one keeps its own; challenges only one side has are all kept.
function mergeChallenges(account, guest, { accountWins = false } = {}) {
  const byName = new Map();
  const key = (c) => String(c.challenge).trim().toLowerCase();
  const [first, second] = accountWins ? [guest, account] : [account, guest];
  for (const c of first) byName.set(key(c), c);
  for (const c of second) byName.set(key(c), c);
  return Array.from(byName.values()).slice(0, 100);
}

// Keyed by date so one day is one row. A guest cookie written before the log
// became one-row-per-day still carries { date, name, value }: those rows are
// lifted into their fard slot, and an account row already covering the same
// prayer keeps its place unless the guest changed it.
function mergeSalahLog(account, guest, settings, { accountWins = false } = {}) {
  const byDate = new Map();
  // The account's rows are in the account's own prayer order, which may have
  // been rearranged and may hold custom prayers. A guest cannot customise, so
  // a guest's rows are always the five fard prayers in their standard order.
  const names = salah.prayerNames(settings);

  // Cookies written by the original page carry the long label
  // ("Sunday, Oct 11, 2026"); the log stores the ISO key.
  const toIso = (raw) => {
    const value = String(raw || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const parsed = new Date(value);
    if (isNaN(parsed.getTime())) return "";
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, "0");
    const d = String(parsed.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  };

  const slotsOf = (entry) => {
    if (typeof entry.values === "string") {
      return String(entry.values).split(":").map((value) => String(value || "").trim());
    }
    const index = salah.CORE_PRAYERS.findIndex(
      (name) => name.toLowerCase() === String(entry.name || "").trim().toLowerCase()
    );
    const values = new Array(salah.CORE_PRAYERS.length).fill("");
    if (index >= 0) values[index] = String(entry.value || "").trim();
    return values;
  };

  const ingest = (entry, fromGuest) => {
    if (!entry || typeof entry !== "object") return;
    const date = toIso(entry.date);
    if (!date) return;
    // A guest's statuses are moved to the same prayers in the account's
    // order. Merged position by position, a guest's Fajr would land on
    // whichever prayer the account lists first.
    const incoming = fromGuest
      ? salah.parseValues(
          salah.remapPrayers(slotsOf(entry).join(":"), salah.CORE_PRAYERS, names),
          names.length
        )
      : slotsOf(entry);
    const merged = byDate.get(date) || [];
    const length = Math.max(merged.length, incoming.length);
    const values = Array.from({ length }, (_, index) => merged[index] || "");
    incoming.forEach((value, index) => { if (value) values[index] = value; });
    byDate.set(date, values);
  };

  // The later one wins a slot both filled: the guest's for a new account,
  // the account's own for an existing one.
  if (accountWins) {
    for (const entry of guest) ingest(entry, true);
    for (const entry of account) ingest(entry, false);
  } else {
    for (const entry of account) ingest(entry, false);
    for (const entry of guest) ingest(entry, true);
  }

  return Array.from(byDate.entries())
    .map(([date, values]) => ({ date, values: salah.joinValues(values) }))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 400);
}

module.exports = {
  COOKIE_NAME,
  readGuest,
  writeGuest,
  clearGuest,
  mergeGuestIntoUser,
  sanitize,
  MAX_LAST_READ
};
