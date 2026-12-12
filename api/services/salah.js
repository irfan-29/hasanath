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
// in the order they were added. Storing the status text rather than a number
// keeps a day readable and survives changes to the option list.
//
// The four standard statuses are fixed. An account may add its own values (up
// to an admin limit); each one carries a single choice, whether it counts as
// on time, which is what the stats use.

const CORE_PRAYERS = ["Fajr", "Zuhur", "Asar", "Magrib", "Isha"];

// value and label are the same on purpose: the log stores exactly what the
// page shows, so a day logged years ago reads the same as one logged today.
const LOCKED_OPTIONS = [
    { value: "In Jamath", label: "In Jamath", bucket: "good", locked: true },
    { value: "On Time", label: "On Time", bucket: "good", locked: true },
    { value: "Late", label: "Late", bucket: "late", locked: true },
    { value: "Not Prayed", label: "Not Prayed", bucket: "missed", locked: true }
];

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

// [{ name, core }] in the order the day string stores them.
function prayerList(settings) {
    return [
        ...CORE_PRAYERS.map((name) => ({ name, core: true })),
        ...customPrayers(settings).map((name) => ({ name, core: false }))
    ];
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
        .filter((option) => option.label);
}

// Everything the select offers, locked ones first.
function optionList(settings) {
    return [
        ...LOCKED_OPTIONS.map((option) => ({ ...option })),
        ...customOptions(settings).map((option) => ({
            value: option.label,
            label: option.label,
            // A custom value that is not counted still shows as logged; it
            // simply stays out of the on-time rate, the same place an unknown
            // legacy value has always fallen.
            bucket: option.counts ? "good" : "other",
            locked: false,
            counts: option.counts
        }))
    ];
}

function optionFor(settings, value) {
    const wanted = String(value || "").trim();
    return optionList(settings).find((option) => option.value === wanted) || null;
}

// good / late / missed / other. Unknown values (a status that was removed, or
// a hand-edited row) fall to "other" rather than disappearing from the log.
function bucketFor(settings, value) {
    const option = optionFor(settings, value);
    return option ? option.bucket : "other";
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

module.exports = {
    CORE_PRAYERS,
    LOCKED_OPTIONS,
    DEFAULT_CUSTOM_OPTIONS,
    MAX_NAME_LENGTH,
    SalahInputError,
    prayerList,
    prayerNames,
    prayerIndex,
    customPrayers,
    customOptions,
    optionList,
    optionFor,
    bucketFor,
    parseValues,
    joinValues,
    dayRow,
    valuesForDay,
    remapPrayers,
    replaceValue,
    normalisePrayers,
    normaliseOptions
};
