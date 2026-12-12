// Rewrites the salah log from one row per prayer to one row per day.
//
//   npm run migrate:salah          # dry run - reports the plan only
//   npm run migrate:salah -- --apply
//
// Before this, a day was stored as several rows:
//
//   salahLog: [
//     { date: "2026-10-17", name: "Fajr",  value: "In Jamath" },
//     { date: "2026-10-17", name: "Zuhur", value: "On Time" },
//     ...
//   ]
//
// A day is now one row:
//
//   salahLog: [{ date: "2026-10-17", values: "In Jamath:On Time::Late:" }]
//
// `values` holds one status per prayer in the order Fajr, Zuhur, Asar, Magrib,
// Isha; a blank slot means that prayer was not logged. Custom prayers are
// appended after them, but none exist yet at migration time.
//
// The original EJS page wrote dates as long labels ("Sunday, Oct 11, 2026").
// Those are normalised to ISO here, so only one date format survives.
//
// The stored value "others" becomes "Others", the seeded custom value shown in
// Settings > Salah. Any other value is copied as it is; the stats treat an
// unknown value as logged but not counted.
//
// Idempotent: a day already in the new shape is skipped, so it is safe to run
// twice.
//
// A backup of every affected account's old log is written before anything is
// changed (unless --no-backup is passed), because Atlas's free tier does not
// back up by itself.

require("dotenv").config();

const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

const APPLY = process.argv.includes("--apply");
const NO_BACKUP = process.argv.includes("--no-backup");
const CORE_PRAYERS = ["Fajr", "Zuhur", "Asar", "Magrib", "Isha"];
const MAX_DAYS = 400;

// ISO keys are already the target. Anything else is a date the old page wrote.
function toIsoDay(value) {
    const raw = String(value || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    const parsed = new Date(raw);
    if (isNaN(parsed.getTime())) return null;
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, "0");
    const d = String(parsed.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

function coreIndex(name) {
    return CORE_PRAYERS.findIndex(
        (prayer) => prayer.toLowerCase() === String(name || "").trim().toLowerCase()
    );
}

function isLegacy(entry) {
    return Boolean(entry) && typeof entry === "object" && typeof entry.name === "string";
}

// Old row -> { date: { index: value } }. Later rows for the same day and prayer
// win, which matches how the old write path updated in place.
function groupLegacy(log) {
    const days = new Map();
    const unknownNames = new Map();
    const unknownValues = new Map();

    for (const entry of log) {
        if (!isLegacy(entry)) continue;
        const date = toIsoDay(entry.date);
        if (!date) {
            unknownValues.set("date:" + String(entry.date), (unknownValues.get("date:" + String(entry.date)) || 0) + 1);
            continue;
        }
        const index = coreIndex(entry.name);
        if (index < 0) {
            unknownNames.set(String(entry.name), (unknownNames.get(String(entry.name)) || 0) + 1);
            continue;
        }
        const value = String(entry.value || "").trim();
        if (!value) continue;
        const slots = days.get(date) || {};
        // The one rename that is part of this change.
        slots[index] = value.toLowerCase() === "others" ? "Others" : value;
        days.set(date, slots);
    }

    return { days, unknownNames, unknownValues };
}

function buildNewLog(days) {
    const out = [];
    for (const [date, slots] of days) {
        const values = CORE_PRAYERS.map((_, index) => slots[index] || "");
        while (values.length && !values[values.length - 1]) values.pop();
        out.push({ date, values: values.join(":") });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date)).slice(-MAX_DAYS);
}

function legacyCount(log) {
    return (log || []).filter(isLegacy).length;
}

(async () => {
    if (!process.env.MONGO_URI) {
        console.error("MONGO_URI is not set.");
        process.exit(1);
    }

    await mongoose.connect(process.env.MONGO_URI);
    const users = mongoose.connection.collection("users");

    const all = await users.find({ "salahLog.0": { $exists: true } }).sort({ _id: 1 }).toArray();
    console.log(`accounts with a salah log: ${all.length}  mode: ${APPLY ? "APPLY" : "DRY RUN"}\n`);

    const plans = [];
    let totalOldRows = 0;
    let totalNewDays = 0;

    for (const doc of all) {
        const log = Array.isArray(doc.salahLog) ? doc.salahLog : [];
        if (!legacyCount(log)) continue;

        const { days, unknownNames, unknownValues } = groupLegacy(log);
        if (!days.size) continue;

        const before = legacyCount(log);
        const after = buildNewLog(days);
        totalOldRows += before;
        totalNewDays += after.length;

        const who = doc.email || doc.username || String(doc._id);
        console.log(`${who}: ${before} row(s) -> ${after.length} day(s)`);
        for (const [name, count] of unknownNames) {
            console.log(`  ! prayer "${name}" has no slot (${count} row(s) skipped)`);
        }
        for (const [value, count] of unknownValues) {
            console.log(`  ! ${value.slice(0, 40)} (${count} row(s) skipped)`);
        }
        plans.push({ doc, before, after });
    }

    console.log(`\n${plans.length} account(s) ${APPLY ? "to update" : "would be updated"}; ` +
        `${totalOldRows} old row(s) -> ${totalNewDays} day row(s).`);

    if (!plans.length) {
        await mongoose.disconnect();
        return;
    }

    if (APPLY) {
        if (!NO_BACKUP) {
            const dir = path.join(__dirname, "..", "backups");
            fs.mkdirSync(dir, { recursive: true });
            const stamp = new Date().toISOString().replace(/[:.]/g, "-");
            const file = path.join(dir, `salah-log-${stamp}.json`);
            const payload = plans.map(({ doc }) => ({
                id: String(doc._id),
                email: doc.email || "",
                username: doc.username || "",
                salahLog: doc.salahLog || []
            }));
            fs.writeFileSync(file, JSON.stringify(payload, null, 2));
            console.log(`backup written: ${file}`);
        }

        for (const { doc, after } of plans) {
            await users.updateOne(
                { _id: doc._id },
                { $set: { salahLog: after } }
            );
        }
        console.log(`${plans.length} account(s) updated.`);
    }

    await mongoose.disconnect();
})().catch(async (err) => {
    console.error(err.message);
    try { await mongoose.disconnect(); } catch (e) { /* already closed */ }
    process.exit(1);
});
