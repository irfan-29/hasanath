// The Android app's signing key, watched.
//
// Android opens hasanath.app links in the app only when the site lists the
// key the app is signed with: ANDROID_APP_LINKS in api/app.js and the same
// list in public/.well-known/assetlinks.json. Google Play holds that key and
// can come to sign with a new one. When it does, links open in the browser,
// "Supported web addresses" is left switched off on every phone, and nothing
// says why.
//
// So every copy of the app, from 1.2.3, says which key it carries
// (SigningKeys.java, frontend/src/services/signingKey.js). A key the site
// lists is only counted. A key it does not list is shown at the top of
// Admin > Overview and emailed to the admins, once.
//
// A report comes from a phone nobody has to be signed in on, so it is a hint
// and not proof. Anyone can post a made-up key, and a changed copy of the app
// reports its maker's key. For that reason:
//   - Nothing here adds a key to the list. An admin compares the key with the
//     one Play Console shows, and only then is it added by hand.
//   - What is kept is small: the route is rate limited
//     (middleware/rateLimits.js), only so many keys are stored, and only so
//     many emails go out in a day.
//   - Nothing about the phone or the person is kept with a key: only the
//     key, the app's version, a count and a few dates. (The rate limit counts
//     by network address for an hour, as every limit in this app does.)

const AppSigningKey = require("../models/AppSigningKey.js");
const User = require("../models/User.js");
const postModeration = require("./postModeration.js");
const emailService = require("./email.js");
const { compose, siteUrl, escapeHtml } = require("./emailTemplate.js");

// A certificate's SHA-256 as Play Console writes it: 32 pairs, "87:2A:6E:...".
const FINGERPRINT = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/;
// An app is signed with one key. Android allows several; almost nobody uses that.
const MAX_KEYS_PER_REPORT = 4;
// Keys that can be waiting for an admin at once. The real ones are a handful;
// past this, new unlisted keys are dropped until some are ignored.
const MAX_OPEN_KEYS = 40;
// Emails about unlisted keys in any 24 hours, however many keys are reported.
const MAX_WARNINGS_PER_DAY = 3;
// An email that reached nobody is tried again on a later report of the same
// key, this long after the last try at the earliest.
const WARN_RETRY_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// The keys the site lists, from the statements served at
// /.well-known/assetlinks.json.
function listedKeys(appLinks) {
    const out = new Set();
    for (const statement of Array.isArray(appLinks) ? appLinks : []) {
        const prints = statement && statement.target && statement.target.sha256_cert_fingerprints;
        for (const print of Array.isArray(prints) ? prints : []) out.add(String(print).trim().toUpperCase());
    }
    return out;
}

function cleanKey(value) {
    const key = typeof value === "string" ? value.trim().toUpperCase() : "";
    return FINGERPRINT.test(key) ? key : "";
}

// What the app sent, checked: { keys, versionCode, versionName }, or null when
// it is not a report. Anything odd refuses the whole report rather than being
// tidied up: a real copy of the app never sends anything odd.
function parseReport(body) {
    const raw = body && Array.isArray(body.keys) ? body.keys : null;
    if (!raw || raw.length === 0 || raw.length > MAX_KEYS_PER_REPORT) return null;
    const keys = [];
    for (const value of raw) {
        const key = cleanKey(value);
        if (!key) return null;
        if (!keys.includes(key)) keys.push(key);
    }
    const code = Number(body.versionCode);
    const name = typeof body.versionName === "string" ? body.versionName.trim() : "";
    return {
        keys,
        versionCode: Number.isInteger(code) && code > 0 && code < 1000000 ? code : 0,
        versionName: /^[0-9][0-9A-Za-z.-]{0,19}$/.test(name) ? name : ""
    };
}

// Count one report of one key, creating its row the first time.
async function count(key, report, now) {
    const update = {
        $setOnInsert: { firstSeenAt: now },
        $set: { lastSeenAt: now, versionName: report.versionName, versionCode: report.versionCode },
        $inc: { reports: 1 }
    };
    try {
        return await AppSigningKey.findOneAndUpdate({ _id: key }, update, { upsert: true, new: true }).lean();
    } catch (err) {
        // Two phones reporting a key for the first time in the same moment
        // both try to create its row. One wins; the other counts against it.
        if (!err || err.code !== 11000) throw err;
        delete update.$setOnInsert;
        return AppSigningKey.findOneAndUpdate({ _id: key }, update, { new: true }).lean();
    }
}

// Take one report. `listed` is the set from listedKeys().
async function record(report, listed, now = new Date()) {
    const results = [];
    for (const key of report.keys) {
        const isListed = listed.has(key);
        if (!isListed && !(await AppSigningKey.exists({ _id: key }))) {
            const open = await AppSigningKey.countDocuments({ ignoredAt: null });
            if (open >= MAX_OPEN_KEYS) {
                results.push({ key, kept: false, listed: false, warned: false });
                continue;
            }
        }
        const doc = await count(key, report, now);
        let warned = false;
        if (doc && !isListed && !doc.ignoredAt && !doc.warnedAt) warned = await warnAdmins(doc, now);
        results.push({ key, kept: Boolean(doc), listed: isListed, warned });
    }
    return results;
}

// Everyone who administers the app: the addresses in ADMIN_EMAILS and the
// accounts given the role on Admin > Users.
async function adminAddresses() {
    const granted = await User.find({ isAdmin: true }).select("email").lean();
    const all = postModeration.adminEmails()
        .concat(granted.map((user) => String(user.email || "").trim().toLowerCase()));
    return [...new Set(all.filter(Boolean))];
}

function warningEmail(doc) {
    const key = String(doc._id);
    const version = doc.versionName ? " (version " + doc.versionName + ")" : "";
    return compose({
        subject: "The Android app reports a signing key the site does not list",
        lines: [
            "A copy of the Hasanath Android app" + version + " has reported a signing key that is not on the site's list.",
            "If Google Play has started to sign the app with this key, Hasanath links open in the browser instead of the app until the key is added to the list.",
            {
                text: "The key: " + key,
                // A line may end after any colon, so a pair is never split
                // in two; a mail program that drops <wbr> breaks the key
                // wherever it must instead of running off the screen.
                html: "The key:<br><span style=\"font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;word-wrap:break-word;overflow-wrap:anywhere\">"
                    + escapeHtml(key).replace(/:/g, ":<wbr>") + "</span>"
            },
            "Compare it with the key in Play Console, under Protected with Play > Play app signing. Add it to the list only if it is the same key. If it is a different one, a changed copy of the app reported it, and the admin page can ignore it."
        ],
        button: { label: "Open the admin page", url: siteUrl() + "/admin" },
        note: "You are receiving this because you are an administrator of Hasanath."
    });
}

// Email the admins about a key the site does not list. Once per key, and only
// so many keys a day. True when somebody was reached.
// `doc` is the key's row as it was just read.
async function warnAdmins(doc, now) {
    const retryBefore = new Date(now.getTime() - WARN_RETRY_MS);
    if (doc.warnTriedAt && doc.warnTriedAt > retryBefore) return false;

    const since = new Date(now.getTime() - DAY_MS);
    const recent = await AppSigningKey.countDocuments({ warnedAt: { $gte: since } });
    if (recent >= MAX_WARNINGS_PER_DAY) return false;

    // Claimed before anything is sent, so that two servers answering two
    // phones in the same moment send one email and not two.
    const claim = await AppSigningKey.updateOne(
        { _id: doc._id, warnedAt: null, $or: [{ warnTriedAt: null }, { warnTriedAt: { $lte: retryBefore } }] },
        { $set: { warnedAt: now, warnTriedAt: now } }
    );
    if (!claim.modifiedCount) return false;

    const addresses = await adminAddresses();
    const message = warningEmail(doc);
    const sent = await Promise.all(addresses.map((to) => emailService.sendEmail({ to, ...message })));
    if (sent.some((result) => result && result.ok)) return true;

    // Nobody was reached: no admin has an address, or the mail service is
    // down. A later report of this key tries again, an hour from now at the
    // earliest (warnTriedAt stays), so a mail service that is down is not
    // asked again by every phone that opens the app.
    await AppSigningKey.updateOne({ _id: doc._id, warnedAt: now }, { $set: { warnedAt: null } });
    return false;
}

// What Admin > Overview shows: every key reported, newest report first.
// `listed` is worked out now, not stored, so a key added to the site's list
// stops being a warning with the deploy that adds it.
async function describe(listed) {
    const docs = await AppSigningKey.find({}).sort({ lastSeenAt: -1 }).limit(200).lean();
    return {
        keys: docs.map((doc) => {
            const isListed = listed.has(doc._id);
            return {
                key: doc._id,
                listed: isListed,
                ignored: !isListed && Boolean(doc.ignoredAt),
                reports: doc.reports || 0,
                firstSeenAt: doc.firstSeenAt || null,
                lastSeenAt: doc.lastSeenAt || null,
                versionName: doc.versionName || ""
            };
        })
    };
}

// An admin says a reported key is not Hasanath's, or takes that back. False
// when no such key has been reported.
async function setIgnored(key, ignored, by) {
    const id = cleanKey(key);
    if (!id) return false;
    const set = ignored
        ? { ignoredAt: new Date(), ignoredBy: String(by || "") }
        : { ignoredAt: null, ignoredBy: "" };
    const result = await AppSigningKey.updateOne({ _id: id }, { $set: set });
    return result.matchedCount > 0;
}

module.exports = {
    MAX_KEYS_PER_REPORT,
    MAX_OPEN_KEYS,
    MAX_WARNINGS_PER_DAY,
    listedKeys,
    parseReport,
    record,
    describe,
    setIgnored,
    // Exposed for tests.
    _warningEmail: warningEmail
};
