// One person's private data, as a single plain object.
//
// The Android app can keep the private modules (salah log and its
// customisation, personal challenges, charity, dua bookmarks) on the phone
// instead of here. This is the shape that travels between the two: the phone
// takes a copy when the reader turns that on, and sends a copy back when they
// turn on Cloud sync or go back to keeping their data here.
//
// It runs on both sides, so it must stay free of the database and of anything
// else only the server has. It reads and writes the account it is given.

// The salah customisation lives among the settings; the rest of the settings
// (theme, location, reminders) are not private data and never travel this way.
const SETTINGS_KEYS = ["salahPrayers", "salahPrayerOrder", "salahOptions", "salahValueOrder"];

// Guards against a damaged or hostile upload, not everyday limits: the page
// already keeps each list far below these.
const MAX = {
    salahLog: 6000,
    challenges: 400,
    charities: 80,
    donations: 6000,
    bookmarkDuas: 3000
};

class SnapshotError extends Error {
    constructor(code) {
        super(code);
        this.name = "SnapshotError";
        this.code = code;
    }
}

function plain(value) {
    return JSON.parse(JSON.stringify(value === undefined ? null : value));
}

function read(user) {
    const raw = user && typeof user.toObject === "function" ? user.toObject() : (user || {});
    const settings = raw.settings || {};
    const salah = {};
    for (const key of SETTINGS_KEYS) {
        if (settings[key] !== undefined && settings[key] !== null) salah[key] = settings[key];
    }
    return plain({
        salahLog: raw.salahLog || [],
        challenges: raw.challenges || [],
        charities: raw.charities || [],
        bookmarkDuas: raw.bookmarkDuas || [],
        salah
    });
}

function list(data, key) {
    const value = data[key];
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw new SnapshotError("bad-" + key);
    if (value.length > MAX[key]) throw new SnapshotError("too-large");
    for (const item of value) {
        if (!item || typeof item !== "object" || Array.isArray(item)) throw new SnapshotError("bad-" + key);
    }
    return value;
}

// Replace the account's private data with the copy given. The schema does the
// fine-grained checking when the account is saved; this only refuses a copy
// that is not the right shape at all, so a bad upload cannot empty an account.
function apply(user, data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new SnapshotError("bad-snapshot");

    const salahLog = list(data, "salahLog");
    const challenges = list(data, "challenges");
    const charities = list(data, "charities");
    const bookmarkDuas = list(data, "bookmarkDuas");
    for (const charity of charities) {
        if (Array.isArray(charity.donations) && charity.donations.length > MAX.donations) {
            throw new SnapshotError("too-large");
        }
    }
    const salah = data.salah === undefined || data.salah === null ? {} : data.salah;
    if (typeof salah !== "object" || Array.isArray(salah)) throw new SnapshotError("bad-salah");

    user.salahLog = salahLog;
    user.challenges = challenges;
    user.charities = charities;
    user.bookmarkDuas = bookmarkDuas;

    if (!user.settings) user.settings = {};
    for (const key of SETTINGS_KEYS) {
        // Absent means "never customised": the defaults apply, as they do for
        // an account that has not touched Settings > Salah.
        user.settings[key] = Array.isArray(salah[key]) ? salah[key] : undefined;
    }
    if (typeof user.markModified === "function") user.markModified("settings");
    return user;
}

module.exports = { read, apply, SnapshotError, SETTINGS_KEYS, MAX };
