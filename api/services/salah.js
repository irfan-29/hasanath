// The salah log's shape and vocabulary, in one place.
//
// A day used to be up to five rows on the user document - one
// { date, name, value } per prayer - so the same day was written several times
// and every reader had to regroup the rows. It is now one row per day:
//
//   { date: "2026-12-12", values: "In Jamath::On Time:" }
//
// `values` holds one status per prayer in the account's prayer list, joined by
// ":"; an empty slot means that prayer was not logged. The list is the five
// fard prayers first, then any custom ones the account added (Tahajjud, Witr),
// in the order they were added - unless the account saved an order of its own
// (`salahPrayerOrder`), which decides the slots instead. Because the string is
// positional, moving a prayer rewrites every stored day, exactly as adding or
// removing one does. Storing the status text rather than a number keeps a day
// readable and survives changes to the option list.
//
// The standard statuses are fixed: in jamath, on time, late, qaza, not prayed
// and excused. An account may add its own values (up to an admin limit); each
// one carries a single choice, whether it counts as on time, which is what the
// stats use. Values are stored by their text, so their order is purely
// presentation: `salahValueOrder` only changes what the page and the picker
// show first.

const { shiftDay } = require("../utils/challengeDays.js");

const CORE_PRAYERS = ["Fajr", "Zuhur", "Asar", "Magrib", "Isha"];

// The prayer-times service names the same five prayers Fajr, Dhuhr, Asr,
// Maghrib, Isha, in lower case. The tracker stores its own spellings, so this
// is the one place the two vocabularies meet.
const FARD_KEYS = {
    Fajr: "fajr",
    Zuhur: "dhuhr",
    Asar: "asr",
    Magrib: "maghrib",
    Isha: "isha"
};

// The prayer-times id for a stored fard name, or null for a custom salah. Used
// to look up when the prayer begins; a custom salah has no timetable.
function fardKey(name) {
    const wanted = String(name || "").trim().toLowerCase();
    const match = CORE_PRAYERS.find((prayer) => prayer.toLowerCase() === wanted);
    return match ? FARD_KEYS[match] : null;
}

// value and label are the same on purpose: the log stores exactly what the
// page shows, so a day logged years ago reads the same as one logged today.
//
// Each has a bucket, which is what it means everywhere else:
//
//   good     prayed in its time (in jamath, or on time)
//   late     prayed in its time, but late in it
//   qaza     prayed after its time had gone: made up. It is prayed, and it is
//            not on time.
//   missed   not prayed, and still owed
//   excused  not owed: the days a woman does not pray. It is neither prayed
//            nor missed; a streak passes over it, and no rate counts it.
//
// "Excused" is offered to the sisters only (the page decides, from what the
// person said in the setup); it is always understood when it is read.
const EXCUSED = "Excused";
const QAZA = "Qaza";
const LOCKED_OPTIONS = [
    { value: "In Jamath", label: "In Jamath", bucket: "good", locked: true },
    { value: "On Time", label: "On Time", bucket: "good", locked: true },
    { value: "Late", label: "Late", bucket: "late", locked: true },
    { value: QAZA, label: QAZA, bucket: "qaza", locked: true },
    { value: "Not Prayed", label: "Not Prayed", bucket: "missed", locked: true },
    { value: EXCUSED, label: EXCUSED, bucket: "excused", locked: true }
];
const LOCKED_KEYS = LOCKED_OPTIONS.map((option) => option.label.toLowerCase());

// A custom value is either counted ("good") or merely recorded ("other").
// "Others" is the starting custom value; a person who deletes it keeps the
// empty list, so the seed only applies while the setting has never been set.
const DEFAULT_CUSTOM_OPTIONS = [{ label: "Others", counts: true }];

const MAX_NAME_LENGTH = 24;

class SalahInputError extends Error {
    constructor(code) {
        super(code);
        this.code = code;
    }
}

// The names after the five fard ones. Cleaned rather than trusted: a cookie or
// a hand-built request could carry duplicates or a name that collides with a
// fard prayer, and either would break the day string.
function customPrayers(settings) {
    const stored = settings && Array.isArray(settings.salahPrayers) ? settings.salahPrayers : [];
    const seen = new Set(CORE_PRAYERS.map((name) => name.toLowerCase()));
    const out = [];
    for (const raw of stored) {
        const name = String(raw || "").trim();
        const key = name.toLowerCase();
        if (!name || seen.has(key)) continue;
        seen.add(key);
        out.push(name);
    }
    return out;
}

// Applies a saved order to a list of names. Anything the saved order does not
// mention is appended in its canonical place, so an order written before a
// prayer was added still yields a complete list instead of losing it.
function applyOrder(saved, canonical) {
    const known = new Map(canonical.map((name) => [name.toLowerCase(), name]));
    const seen = new Set();
    const out = [];
    for (const raw of Array.isArray(saved) ? saved : []) {
        const key = String(raw || "").trim().toLowerCase();
        if (!known.has(key) || seen.has(key)) continue;
        seen.add(key);
        out.push(known.get(key));
    }
    for (const name of canonical) {
        if (seen.has(name.toLowerCase())) continue;
        out.push(name);
    }
    return out;
}

// The five fard names and the account's own, in the order actually used.
function orderedPrayerNames(settings) {
    return applyOrder(
        settings && settings.salahPrayerOrder,
        [...CORE_PRAYERS, ...customPrayers(settings)]
    );
}

// [{ name, core }] in the order the day string stores them.
function prayerList(settings) {
    const core = new Set(CORE_PRAYERS.map((name) => name.toLowerCase()));
    return orderedPrayerNames(settings).map((name) => ({
        name,
        core: core.has(name.toLowerCase())
    }));
}

function prayerNames(settings) {
    return prayerList(settings).map((prayer) => prayer.name);
}

function prayerIndex(settings, name) {
    const wanted = String(name || "").trim().toLowerCase();
    return prayerNames(settings).findIndex((entry) => entry.toLowerCase() === wanted);
}

// The stored custom values. `undefined` means "never touched", which is when
// "Others" is seeded; `[]` means the person removed every custom value.
function customOptions(settings) {
    const stored = settings ? settings.salahOptions : undefined;
    const list = stored === undefined || stored === null ? DEFAULT_CUSTOM_OPTIONS : stored;
    if (!Array.isArray(list)) return [...DEFAULT_CUSTOM_OPTIONS];
    return list
        .filter((option) => option && typeof option === "object")
        .map((option) => ({
            label: String(option.label || "").trim(),
            counts: option.counts !== false
        }))
        // A value an account added under a name that has since become a
        // standard one ("Qaza") is the standard one from then on.
        .filter((option) => option.label && !LOCKED_KEYS.includes(option.label.toLowerCase()));
}

// An order saved before a standard value existed does not mention it. It goes
// where it belongs, straight after the standard value that comes before it,
// instead of after everything the account added itself.
function withNewStandard(saved) {
    if (!Array.isArray(saved) || !saved.length) return saved;
    const out = saved.map((entry) => String(entry || "").trim());
    const has = (key) => out.some((entry) => entry.toLowerCase() === key);
    LOCKED_KEYS.forEach((key, index) => {
        if (has(key)) return;
        let at = -1;
        for (let before = index - 1; before >= 0 && at < 0; before -= 1) {
            at = out.findIndex((entry) => entry.toLowerCase() === LOCKED_KEYS[before]);
        }
        out.splice(at + 1, 0, LOCKED_OPTIONS[index].label);
    });
    return out;
}

// Everything the select offers, in the account's order. The four standard
// values can be moved too; that only changes where they appear, never their
// meaning.
function optionList(settings) {
    const locked = new Map(LOCKED_OPTIONS.map((option) => [option.label.toLowerCase(), option]));
    const custom = new Map(customOptions(settings).map((option) => [option.label.toLowerCase(), option]));
    const canonical = [...locked.keys(), ...custom.keys()];
    return applyOrder(withNewStandard(settings && settings.salahValueOrder), canonical).map((key) => {
        const fixed = locked.get(key);
        if (fixed) return { ...fixed };
        const option = custom.get(key);
        return {
            value: option.label,
            label: option.label,
            // A custom value that is not counted still shows as logged; it
            // simply stays out of the on-time rate, the same place an unknown
            // legacy value has always fallen.
            bucket: option.counts ? "good" : "other",
            locked: false,
            counts: option.counts
        };
    });
}

function optionFor(settings, value) {
    const wanted = String(value || "").trim();
    if (!wanted) return null;
    const list = optionList(settings);
    // A standard value is itself however it was typed: a day logged as "qaza"
    // under a value of the account's own is read as Qaza.
    return list.find((option) => option.value === wanted)
        || list.find((option) => option.locked && option.value.toLowerCase() === wanted.toLowerCase())
        || null;
}

// good / late / qaza / missed / excused / other. Unknown values (a status that
// was removed, or a hand-edited row) fall to "other" rather than disappearing
// from the log.
function bucketFor(settings, value) {
    const option = optionFor(settings, value);
    return option ? option.bucket : "other";
}

// How the stats read one logged value: which segment of the graph it belongs
// to, and whether it counts as on time.
//
// The standard values keep their own segments. Every value an account
// added itself is drawn in one segment, "other", whatever it is called, so the
// graph stays four colours however many values exist. Whether it counts as on
// time is the account's own choice for that value (Settings > Salah), and that
// choice alone decides its part in the on-time rate. A value that is no longer
// in the list (removed since it was logged) is "other" and not on time.
function scoreFor(settings, value) {
    const option = optionFor(settings, value);
    if (!option) return { segment: "other", onTime: false };
    if (option.locked) return { segment: option.bucket, onTime: option.bucket === "good" };
    return { segment: "other", onTime: option.counts !== false };
}

// One status per prayer, padded to the current list. A short string is a day
// logged before a custom prayer was added, which is read as "not logged".
function parseValues(values, length) {
    const parts = String(values || "").split(":");
    return Array.from({ length }, (_, index) => String(parts[index] || "").trim());
}

// Drops trailing empty slots: the string only grows when a prayer is logged.
function joinValues(values) {
    const out = (values || []).map((value) => String(value || "").trim());
    while (out.length && !out[out.length - 1]) out.pop();
    return out.join(":");
}

function dayRow(log, iso) {
    return (log || []).find((entry) => entry && entry.date === iso) || null;
}

function valuesForDay(log, iso, length) {
    const row = dayRow(log, iso);
    return parseValues(row ? row.values : "", length);
}

// What a logged value comes to, for a streak and for the stats: the bucket of
// a standard value (good, late, qaza, missed, excused); "good" for a value of
// the account's own that counts as on time and "other" for one that does not,
// or for a value that is no longer in the list; "none" for nothing logged.
function kindFor(settings, value) {
    if (!String(value || "").trim()) return "none";
    const { segment, onTime } = scoreFor(settings, value);
    if (onTime) return "good";
    return segment === "good" ? "other" : segment;
}

// How a day stands for a streak, from the kinds of its five fard prayers.
// `counts` says which kinds keep the run going: only "good" for the on-time
// streak; anything prayed for the all-five-prayed one.
//
//   "full"   every prayer that was owed counts, and at least one was owed
//   "skip"   nothing was owed: all five excused. The run passes over the day,
//            which neither adds to it nor ends it.
//   "open"   nothing on the day ends the run, but a prayer is not logged yet.
//            Today that is a day still going; on a day gone by it ends the run.
//   "break"  a prayer that does not count: late or made up, for the on-time
//            streak; not prayed, for either
function standing(kinds, counts) {
    let kept = 0;
    let open = 0;
    for (const kind of kinds) {
        if (kind === "excused") continue;
        if (kind === "none") open += 1;
        else if (counts(kind)) kept += 1;
        else return "break";
    }
    if (open) return "open";
    return kept ? "full" : "skip";
}

const ON_TIME = (kind) => kind === "good";
const PRAYED = (kind) => kind !== "missed";

// The streak a day belongs to: how many days in a row, this one among them,
// have all five fard prayers logged on time (in jamath, on time, or a value of
// the account's own that counts as on time). 0 when the day itself is not such
// a day. A late, made-up or missed prayer ends a run, and so does a day with
// one not logged; prayers the account added itself are not looked at.
//
// An excused prayer is not owed: a day with some excused and the rest on time
// is such a day, and a day with all five excused is passed over, neither
// counted nor the end of the run.
//
// The run is followed both ways from the day, so filling in a day that was
// left out joins the days on either side of it.
function onTimeStreak(settings, log, iso) {
    const prayers = prayerList(settings);
    const days = new Map();
    for (const row of log || []) {
        // The first row of a day is the one every other reader uses (dayRow).
        if (row && row.date && !days.has(row.date)) days.set(row.date, row.values);
    }
    const stands = (day) => {
        if (!days.has(day)) return "break";
        const values = parseValues(days.get(day), prayers.length);
        const kinds = [];
        for (let index = 0; index < prayers.length; index += 1) {
            if (prayers[index].core) kinds.push(kindFor(settings, values[index]));
        }
        return kinds.length === CORE_PRAYERS.length ? standing(kinds, ON_TIME) : "break";
    };

    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || "")) || stands(iso) !== "full") return 0;
    let count = 1;
    for (const step of [-1, 1]) {
        for (let day = shiftDay(iso, step); ; day = shiftDay(day, step)) {
            const how = stands(day);
            if (how === "full") count += 1;
            else if (how !== "skip") break;
        }
    }
    return count;
}

// Rebuilds a day string after the prayer list changed. Matches by name, so
// reordering, adding or removing keeps each prayer's own status with it.
function remapPrayers(values, oldNames, newNames) {
    const parts = String(values || "").split(":");
    const byName = new Map();
    oldNames.forEach((name, index) => {
        byName.set(String(name).toLowerCase(), String(parts[index] || "").trim());
    });
    return joinValues(newNames.map((name) => byName.get(String(name).toLowerCase()) || ""));
}

// Replaces one status across a whole day string. Used when a custom value is
// renamed (old text -> new) or deleted (old text -> blank).
function replaceValue(values, from, to) {
    const source = String(from || "").trim();
    if (!source) return String(values || "");
    return joinValues(
        String(values || "")
            .split(":")
            .map((slot) => (String(slot || "").trim() === source ? String(to || "").trim() : String(slot || "").trim()))
    );
}

// ---- Writing from the settings page ---------------------------------------

function cleanName(raw) {
    return String(raw || "").trim().replace(/\s+/g, " ");
}

// Validates a whole custom-prayer list. Errors carry a short code the route
// turns into a message, so the page can say what is wrong without guessing.
function normalisePrayers(input, limit) {
    if (!Array.isArray(input)) throw new SalahInputError("bad-prayers");
    const seen = new Set(CORE_PRAYERS.map((name) => name.toLowerCase()));
    const out = [];
    for (const raw of input) {
        const name = cleanName(raw);
        if (!name || name.length > MAX_NAME_LENGTH || name.includes(":")) {
            throw new SalahInputError("bad-prayer");
        }
        const key = name.toLowerCase();
        if (seen.has(key)) throw new SalahInputError("duplicate-prayer");
        seen.add(key);
        out.push(name);
    }
    if (limit !== null && limit !== undefined && out.length > limit) {
        throw new SalahInputError("too-many-prayers");
    }
    return out;
}

function normaliseOptions(input, limit) {
    if (!Array.isArray(input)) throw new SalahInputError("bad-options");
    const locked = new Set(LOCKED_OPTIONS.map((option) => option.label.toLowerCase()));
    const seen = new Set();
    const out = [];
    for (const raw of input) {
        const label = cleanName(raw && raw.label);
        if (!label || label.length > MAX_NAME_LENGTH || label.includes(":")) {
            throw new SalahInputError("bad-option");
        }
        const key = label.toLowerCase();
        if (locked.has(key)) throw new SalahInputError("reserved-option");
        if (seen.has(key)) throw new SalahInputError("duplicate-option");
        seen.add(key);
        out.push({ label, counts: raw.counts !== false });
    }
    if (limit !== null && limit !== undefined && out.length > limit) {
        throw new SalahInputError("too-many-options");
    }
    return out;
}

// A reorder may only rearrange what is already there: the same names, once
// each, the same count. Adding and removing have their own actions and their
// own limits, so a reorder can never slip past them.
function normaliseOrder(input, current) {
    if (!Array.isArray(input) || input.length !== current.length) {
        throw new SalahInputError("bad-order");
    }
    const known = new Map(current.map((name) => [String(name).toLowerCase(), String(name)]));
    const seen = new Set();
    const out = [];
    for (const raw of input) {
        const key = String(raw == null ? "" : raw).trim().toLowerCase();
        if (!known.has(key) || seen.has(key)) throw new SalahInputError("bad-order");
        seen.add(key);
        out.push(known.get(key));
    }
    return out;
}

module.exports = {
    CORE_PRAYERS,
    FARD_KEYS,
    LOCKED_OPTIONS,
    DEFAULT_CUSTOM_OPTIONS,
    MAX_NAME_LENGTH,
    SalahInputError,
    fardKey,
    orderedPrayerNames,
    prayerList,
    prayerNames,
    prayerIndex,
    customPrayers,
    customOptions,
    optionList,
    optionFor,
    bucketFor,
    scoreFor,
    kindFor,
    withNewStandard,
    standing,
    ON_TIME,
    PRAYED,
    QAZA,
    EXCUSED,
    parseValues,
    joinValues,
    dayRow,
    valuesForDay,
    onTimeStreak,
    remapPrayers,
    replaceValue,
    normalisePrayers,
    normaliseOptions,
    normaliseOrder
};
