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
//
// A copy can also be added to an account rather than put in its place
// (`merge`). That is how what a person kept on a device before signing in -
// the private modules work without an account, from a copy held on the device
// alone (frontend/src/services/device) - comes into the account they sign in
// to, without disturbing what the account already holds.

const salah = require("./salah.js");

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

// Whether an account holds any private data at all. The salah customisation
// alone does not count: a list of prayers with nothing logged is not a record
// anybody would miss.
function isEmpty(user) {
    const raw = user && typeof user.toObject === "function" ? user.toObject() : (user || {});
    return !["salahLog", "challenges", "charities", "bookmarkDuas"]
        .some((key) => Array.isArray(raw[key]) && raw[key].length > 0);
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const sameText = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

// Add a copy to the account. Nothing the account holds is changed or removed:
//
//   - Salah: day by day and prayer by prayer, by the prayer's name. Where the
//     account already has a status for a prayer, the account's stays; the
//     copy fills what the account left empty. Prayers and values of the
//     person's own that only the copy has are added after the account's, so
//     what was logged against them still reads.
//   - Challenges and charities: each one in the copy is added, unless the
//     account already holds it (the same id, which is what a second attempt
//     at the same merge looks like). An account has one Zakat; a second one
//     gives its donations to the first.
//   - Dua bookmarks: the ones the account lacks.
//
// Doing it twice changes nothing the second time. Returns what was added, so
// the page can say so.
function merge(user, data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new SnapshotError("bad-snapshot");

    const theirLog = list(data, "salahLog");
    const theirChallenges = list(data, "challenges");
    const theirCharities = list(data, "charities");
    const theirDuas = list(data, "bookmarkDuas");
    const theirSalah = data.salah === undefined || data.salah === null ? {} : data.salah;
    if (typeof theirSalah !== "object" || Array.isArray(theirSalah)) throw new SnapshotError("bad-salah");

    const added = { salah: 0, challenges: 0, charities: 0, donations: 0, duas: 0 };
    if (!user.settings) user.settings = {};
    const settingsNow = () => (user.settings && typeof user.settings.toObject === "function"
        ? user.settings.toObject()
        : { ...(user.settings || {}) });

    // ---- The prayers and values of the person's own ----
    // An account that never made any takes the copy's as they are. One that
    // has its own keeps them, and takes from the copy only what the copy's
    // log was written with: a prayer that has a status on some day, a value
    // that some prayer was logged as.
    const before = settingsNow();
    const namesBefore = salah.prayerNames(before);
    const myPrayers = salah.customPrayers(before);
    const theirNames = salah.prayerNames({
        salahPrayers: theirSalah.salahPrayers,
        salahPrayerOrder: theirSalah.salahPrayerOrder
    });
    const usedPrayers = new Set();
    const usedValues = new Set();
    for (const row of theirLog) {
        salah.parseValues(row.values, theirNames.length).forEach((value, index) => {
            if (!value) return;
            usedPrayers.add(theirNames[index].toLowerCase());
            usedValues.add(value.toLowerCase());
        });
    }
    const newPrayers = salah.customPrayers({ salahPrayers: theirSalah.salahPrayers })
        .filter((name) => !namesBefore.some((mine) => sameText(mine, name)))
        .filter((name) => !myPrayers.length || usedPrayers.has(name.toLowerCase()));
    let settingsChanged = false;
    if (newPrayers.length) {
        user.settings.salahPrayers = [...myPrayers, ...newPrayers];
        settingsChanged = true;
    }
    // `undefined` is "never touched", which shows "Others"; an empty list is
    // an account that removed every value of its own.
    const untouched = before.salahOptions === undefined || before.salahOptions === null;
    const myOptions = salah.customOptions(before);
    const locked = salah.LOCKED_OPTIONS.map((option) => option.label);
    const newOptions = (Array.isArray(theirSalah.salahOptions) ? salah.customOptions({ salahOptions: theirSalah.salahOptions }) : [])
        .filter((option) => !myOptions.some((mine) => sameText(mine.label, option.label))
            && !locked.some((label) => sameText(label, option.label)))
        .filter((option) => untouched || usedValues.has(option.label.toLowerCase()));
    if (newOptions.length) {
        user.settings.salahOptions = [...myOptions, ...newOptions];
        settingsChanged = true;
    }
    // The order things are shown in is the account's to keep. An account
    // that never arranged them takes the copy's arrangement with it.
    for (const key of ["salahPrayerOrder", "salahValueOrder"]) {
        const mine = before[key];
        if ((!Array.isArray(mine) || !mine.length) && Array.isArray(theirSalah[key]) && theirSalah[key].length) {
            user.settings[key] = theirSalah[key].map((name) => String(name || "").trim()).filter(Boolean).slice(0, 64);
            settingsChanged = true;
        }
    }
    if (settingsChanged && typeof user.markModified === "function") user.markModified("settings");

    // ---- The salah log ----
    const namesAfter = salah.prayerNames(settingsNow());
    const days = new Map();
    const order = [];
    for (const row of Array.from(user.salahLog || [])) {
        const date = row && String(row.date || "");
        if (!date) continue;
        // A day's statuses are in the order of the prayer list; with prayers
        // added they are placed again by name.
        const values = salah.parseValues(
            salah.remapPrayers(row.values, namesBefore, namesAfter), namesAfter.length);
        if (!days.has(date)) order.push(date);
        days.set(date, values);
    }
    const fresh = [];
    for (const row of theirLog) {
        const date = String(row.date || "").trim();
        if (!ISO_DAY.test(date)) continue;
        const incoming = salah.parseValues(
            salah.remapPrayers(row.values, theirNames, namesAfter), namesAfter.length);
        if (!incoming.some(Boolean)) continue;
        let values = days.get(date);
        if (!values) {
            values = namesAfter.map(() => "");
            days.set(date, values);
            fresh.push(date);
        }
        incoming.forEach((value, index) => {
            if (value && !values[index]) {
                values[index] = value;
                added.salah += 1;
            }
        });
    }
    if (added.salah || namesAfter.join(":") !== namesBefore.join(":")) {
        fresh.sort();
        const rows = [...order, ...fresh]
            .map((date) => ({ date, values: salah.joinValues(days.get(date)) }))
            .filter((row) => row.values);
        if (rows.length > MAX.salahLog) throw new SnapshotError("too-large");
        user.salahLog = rows;
    }

    // ---- Challenges ----
    const haveChallenge = new Set(Array.from(user.challenges || []).map((item) => String(item._id)));
    for (const challenge of theirChallenges) {
        if (challenge._id !== undefined && haveChallenge.has(String(challenge._id))) continue;
        if (user.challenges.length >= MAX.challenges) break;
        user.challenges.push(plain(challenge));
        if (challenge._id !== undefined) haveChallenge.add(String(challenge._id));
        added.challenges += 1;
    }

    // ---- Charities ----
    const haveCharity = new Set(Array.from(user.charities || []).map((item) => String(item._id)));
    for (const charity of theirCharities) {
        if (charity._id !== undefined && haveCharity.has(String(charity._id))) continue;
        const donations = Array.isArray(charity.donations) ? charity.donations : [];
        if (donations.length > MAX.donations) throw new SnapshotError("too-large");
        const zakat = charity.kind === "zakat"
            ? Array.from(user.charities || []).find((item) => item.kind === "zakat")
            : null;
        if (zakat) {
            // The account's own calculation stands; what was given against
            // the other one is not lost. Told apart by day, amount and note,
            // so a second attempt does not count a donation twice.
            const seen = new Set(Array.from(zakat.donations || [])
                .map((item) => [item.date, Number(item.amount), item.note || ""].join("|")));
            for (const donation of donations) {
                const key = [donation.date, Number(donation.amount), donation.note || ""].join("|");
                if (seen.has(key)) continue;
                seen.add(key);
                zakat.donations.push(plain(donation));
                added.donations += 1;
            }
            zakat.donations.sort((a, b) => String(a.date).localeCompare(String(b.date)));
            continue;
        }
        if (user.charities.length >= MAX.charities) break;
        user.charities.push(plain(charity));
        if (charity._id !== undefined) haveCharity.add(String(charity._id));
        added.charities += 1;
        added.donations += donations.length;
    }

    // ---- Dua bookmarks ----
    const haveDua = new Set(Array.from(user.bookmarkDuas || []).map((item) => Number(item.id)));
    for (const dua of theirDuas) {
        const id = Number(dua.id);
        if (!Number.isFinite(id) || haveDua.has(id)) continue;
        if (user.bookmarkDuas.length >= MAX.bookmarkDuas) break;
        user.bookmarkDuas.push(plain(dua));
        haveDua.add(id);
        added.duas += 1;
    }

    return added;
}

module.exports = { read, apply, merge, isEmpty, SnapshotError, SETTINGS_KEYS, MAX };
