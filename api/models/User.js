const mongoose = require("mongoose");
// v9 ships as a transpiled ES module, so the plugin function lives on the
// default export rather than the module object.
const passportLocalMongoose = require("passport-local-mongoose").default;

// Per-user copies of the data that used to live in global collections.
// Embedded subdocuments keep a user's whole record in one document, matching
// the approach used in the class-irfan project.
// One day of the salah tracker. `values` holds one status per prayer, joined
// by ":" (see api/services/salah.js). Keeping a day in one row means a day is
// never half-written, and no reader has to regroup five rows to draw it.
const salahDaySchema = new mongoose.Schema({
    date: { type: String, required: true },
    values: { type: String, default: "" }
}, { _id: false });

// A custom logging value, e.g. "Others". `counts` decides whether it feeds the
// on-time rate; it is the one choice the settings page asks for.
const salahOptionSchema = new mongoose.Schema({
    label: { type: String, required: true, trim: true, maxlength: 24 },
    counts: { type: Boolean, default: true }
}, { _id: false });

const donationSchema = new mongoose.Schema({
    amount: { type: Number, required: true, min: [0.01, "Donations must be greater than zero"] },
    // ISO YYYY-MM-DD. A donation is attached to a calendar day because charity
    // targets recur: daily / weekly / monthly / yearly totals are built by
    // filtering on this key.
    date: { type: String, required: true },
    note: { type: String, default: "", trim: true }
}, { _id: false });

// One line in the Zakat calculator: "Gold", 120000. The label is free text
// and only there to help the person remember what they counted; the amount is
// what the calculation uses.
const zakatLineSchema = new mongoose.Schema({
    label: { type: String, default: "", trim: true, maxlength: 60 },
    amount: { type: Number, default: 0, min: 0 }
}, { _id: false });

// How the person chose to give the rest of their Zakat this year: the same
// total, but the unpaid part divided over the windows (days, weeks, months)
// that are left in the year. The stored figures are the plan as it was set;
// the live "already given" and "left" are always worked out from donations.
const zakatSplitSchema = new mongoose.Schema({
    period: {
        type: String,
        enum: ["daily", "weekly", "monthly", "yearly"],
        required: true
    },
    totalDue: { type: Number, default: 0, min: 0 },
    alreadyGiven: { type: Number, default: 0, min: 0 },
    remaining: { type: Number, default: 0, min: 0 },
    periodsLeft: { type: Number, default: 1, min: 1 },
    perPeriod: { type: Number, default: 0, min: 0 },
    // The window the plan started in and what had already been given inside
    // it. Those donations are part of the year's total but came before the
    // plan, so the card does not count them twice against the first target.
    startPeriodStart: String,
    startPeriodGiven: { type: Number, default: 0, min: 0 },
    startedAt: Date,
    updatedAt: Date
}, { _id: false });

// What the Zakat calculator worked out, kept with the charity it created so
// the same entries can be opened, changed after a new purchase and saved
// again. Nothing here is calculated on read: the stored net and due are the
// figures the person saw when they saved.
const zakatSchema = new mongoose.Schema({
    assets: [zakatLineSchema],
    liabilities: [zakatLineSchema],
    // The threshold the person entered (the value of 85 g of gold or 595 g of
    // silver at their local price). 0 means they chose not to use one.
    nisab: { type: Number, default: 0, min: 0 },
    net: { type: Number, default: 0, min: 0 },
    due: { type: Number, default: 0, min: 0 },
    rate: { type: Number, default: 2.5 },
    calculatedAt: Date,
    split: zakatSplitSchema
}, { _id: false });

const charitySchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true },
    // A recurring target. The matching donations are summed only inside the
    // day / week / month / year a charity is viewed in, so progress resets the
    // way the user chose while lifetime totals remain on the donations.
    targetAmount: { type: Number, required: true, min: 0 },
    period: {
        type: String,
        enum: ["daily", "weekly", "monthly", "yearly"],
        default: "monthly"
    },
    // "zakat" is created by the calculator. There is at most one per account,
    // and its target is the amount the calculator worked out. Everything else
    // is a normal target. Missing on accounts created before this field, so it
    // must default and keep behaving as "target".
    kind: { type: String, enum: ["target", "zakat"], default: "target" },
    zakat: zakatSchema,
    donations: [donationSchema],
    createdAt: { type: Date, default: Date.now }
}, { _id: true });

const challengeSchema = new mongoose.Schema({
    challenge: String,
    currentStreak: Number,
    maxStreak: Number,
    // The window the challenge is meant to be checked in. ISO YYYY-MM-DD so
    // they compare directly with `history`. Challenges created before dates
    // existed have neither field and keep the old rolling-week behaviour.
    startDate: String,
    endDate: String,
    // ISO dates the challenge was checked in on. Streak counts are enough for
    // the tracker list, but the stats report needs actual days to plot, so
    // every future check-in records its date here.
    history: [String],
    // A one-time task is a single checkbox, not a streak. When completed it
    // leaves the active list and sits under Completed on the challenges page.
    oneTime: { type: Boolean, default: false },
    completed: { type: Boolean, default: false },
    // How the challenge is checked in. "manual" is the checkbox every row used
    // before this field existed, so a missing value must keep behaving that
    // way. "quran" is counted from the reader: each ayah opened in the
    // single-ayah view is one unit of progress towards `dailyTarget`.
    kind: { type: String, enum: ["manual", "quran"], default: "manual" },
    // Ayahs per day for a reading challenge (1-50). Ignored by manual rows.
    dailyTarget: Number,
    // The day the running progress belongs to, plus the exact ayahs read on it
    // ("2:255"). The list is dropped lazily when the day changes; it exists so
    // re-reading the same verse cannot inflate the count, and so a check-in can
    // be attributed to actual verses instead of a bare number.
    progressDate: String,
    progressAyahs: [String]
}, { _id: true });

const settingsSchema = new mongoose.Schema({
    defaultHome: { type: String, default: "quran" },
    // The displayed place name. Prayer times are computed from the coordinates
    // below, so this is a label, not a lookup key. No default: a new account
    // has not chosen a place yet, and the timings page asks for one.
    location: String,
    // Deliberately no defaults: a schema default here would hydrate Coimbatore's
    // coordinates onto a record whose saved city is "Salem", and the coordinate
    // branch in prayerTimes.resolveLocation would then win over the legacy name
    // map. Absent means "resolve the label", which is what old accounts need.
    locationLat: Number,
    locationLng: Number,
    // IANA zone of the chosen place; keeps "today" correct for readers far from
    // the server's clock.
    locationTimezone: String,
    // The phone footer's order: module ids, the first four in the footer and
    // the rest under More. Empty means the app's own order.
    footerOrder: [String],
    // Aladhan calculation method id (see api/services/prayerTimes.js) and Asr
    // shadow school: 0 standard, 1 Hanafi.
    calculationMethod: { type: Number, default: 3 },
    asrSchool: { type: Number, default: 0 },
    // "12h" or "24h"; changes presentation only, never the stored times.
    timeFormat: { type: String, default: "12h" },
    // "male" or "female", if the person said so in the setup; empty when they
    // did not. The Salah tracker offers "Excused" to the sisters.
    gender: { type: String, default: "" },
    // How far the Hijri date is moved (-2...+2 days) to agree with the
    // reader's local sighting. Prayer times themselves never move.
    hijriAdjustment: { type: Number, default: 0 },
    favoriteReciter: { type: Number, default: 1 },
    favoriteFont: String,
    favoriteEdition: [String],
    primaryTranslation: String,
    // light, dark or system (follow the device). A new account starts on
    // system; accounts made before that keep the "light" they were given.
    theme: { type: String, default: "system" },
    // Accent palette id (green/blue/violet/gold/rose/ocean). Stored as an id,
    // never as a colour, so the palette lives in the stylesheet and a future
    // tweak reaches every account that picked it.
    accent: { type: String, default: "green" },
    // The frosted "glass" look for cards and bars (Settings > Appearance).
    // On unless its owner switches it off; it can be slower on older phones,
    // which is what the switch is for.
    glass: { type: Boolean, default: true },
    // True once the account's owner has used the glass switch. Until then
    // the look is on, whatever was saved when the account was made (see
    // getSettings in services/userData.js).
    glassChosen: { type: Boolean, default: false },
    // Interface typography (App Font / App Text Size / Quran Text Size).
    // Explicit so Mongoose strict mode does not silently discard the fields
    // on user.settings writes the way it does unknown keys.
    appFont: { type: String, default: "default" },
    appFontSize: { type: Number, default: 100 },
    quranFontSize: { type: Number, default: 100 },
    // Percent scale for translated ayah and hadith text, separate from the
    // Arabic mushaf size so the two can be read comfortably side by side.
    translationFontSize: { type: Number, default: 100 },
    // Salah tracker customisation (Settings > Salah). The five fard prayers
    // are fixed, so only the custom additions (Tahajjud, Witr) are stored.
    // The four standard logging values are fixed in api/services/salah.js, so
    // only the account's own values live here.
    //
    // default: undefined is deliberate. An absent list seeds "Others", while
    // an empty list means the person removed every custom value; a schema
    // default of [] would make the two indistinguishable.
    salahPrayers: { type: [String], default: undefined },
    salahOptions: { type: [salahOptionSchema], default: undefined },
    // The order the person dragged things into. Both are optional: without
    // them the list is the five fard prayers then the custom ones, and the
    // four standard values then the custom ones. The prayer order decides the
    // slots in every stored day, so changing it rewrites the log; the value
    // order is presentation only.
    salahPrayerOrder: { type: [String], default: undefined },
    salahValueOrder: { type: [String], default: undefined },
    audioProgress: {
        surahNo: Number,
        surahName: String,
        time: Number
    }
}, { _id: false });

const userSchema = new mongoose.Schema({
    // Friendly display name, chosen on the Account page. Optional: reads fall
    // back to `username` through api/utils/displayName.js. This is presentation
    // only - the public handle and the login email are separate fields.
    name: { type: String, trim: true, maxlength: 50 },
    // When the account was created. Legacy accounts have no value here; the
    // admin report falls back to the ObjectId timestamp rather than backfilling.
    createdAt: { type: Date, default: Date.now },
    // Last time the shell booted for this account. Written at most once every
    // few minutes by /api/app/meta, which is what the admin "active users"
    // figures are based on.
    lastSeenAt: { type: Date, default: null, index: true },
    // When the account was last opened in the Android app, and in a browser.
    // Either can be absent: never used that way, or not since this was added.
    // Told by the app itself in a request header, for the admin's users list.
    lastSeenAndroidAt: { type: Date },
    lastSeenWebAt: { type: Date },
    // When the account finished (or skipped) the first-time welcome: name,
    // language, place, then a short tour. Absent until then, which is what
    // makes the app offer it, once per account whichever device it is on.
    welcomedAt: { type: Date },
    // Public handle, derived from the email local-part at signup and used in
    // /u/<username>. Unique because two people may share a local-part across
    // different providers (irfan@gmail.com vs irfan@yahoo.com) - the collision
    // is resolved with a numeric suffix by api/utils/username.js.
    // sparse so an account that predates this field does not collide with
    // every other account at the single null value.
    username: { type: String, unique: true, sparse: true },
    // Google's stable account id ("sub") for people who use Sign in with
    // Google. Sparse because most accounts are created with an email code.
    // Set once, and only after Google has confirmed the address, so an account
    // can be reached by Google even if the address on the account changes.
    googleId: { type: String, unique: true, sparse: true },
    // True for an account made with "Continue with Google" until its owner
    // chooses a password. Such an account does have a password record (a random
    // value nobody is told, see accountForGoogle), so this is what tells the
    // account page to say "Set a password" and to confirm changes with an
    // emailed code instead of asking for a password that was never known.
    // Absent on every other account, and on Google accounts made before it.
    passwordless: { type: Boolean },
    // Portal administrator. ADMIN_EMAILS addresses are always admins; this
    // column is how an existing admin hands the same access to another account
    // without a redeploy. Revoking it takes effect on the target's next request
    // because deserializeUser reloads the document from Mongo every time.
    isAdmin: { type: Boolean, default: false, index: true },
    // Profile photo. avatarUrl is what every view renders; avatarPath is the
    // blob pathname in Vercel Blob, kept only so the file can be deleted when
    // it is replaced or the account goes away. Both are absent on an account
    // that never uploaded one, which is what the letter fallback keys off.
    avatarUrl: String,
    avatarPath: String,
    // Set once the emailed OTP is confirmed. Signup does not create a User at
    // all until then, so this is a backstop rather than the primary gate.
    emailVerifiedAt: Date,
    // When this person agreed to the Terms of Use and the Privacy Policy on
    // the sign-up form. Accounts created before the form asked have no value.
    termsAcceptedAt: Date,
    phone: String,
    // The five most recent surahs, newest first. Each entry is one string:
    // "2:255" when the reader left an exact verse, or "2" when they only
    // opened the surah in the list view. One array is enough for both the
    // history order and each surah's position, so no parallel position list
    // or global "last ayah" field is stored.
    lastReadSurahs: [String],
    // Ayahs the user has starred. Stored as { surahNo, ayahNo } rather than the
    // text itself: the text is served from the same cached upstream the reader
    // uses, so copying it would freeze one translation per favourite and make
    // changing edition pointless.
    favoriteAyahs: [{
        surahNo: { type: Number, required: true },
        ayahNo: { type: Number, required: true },
        addedAt: { type: Date, default: Date.now }
    }],
    bookmarkHadiths: [{
        collection: { type: String, required: true },
        number: { type: Number, required: true },
        addedAt: { type: Date, default: Date.now }
    }],
    // Dua bookmarks store only the collection's stable id. The texts live in
    // per-language modules the frontend loads, so storing them would duplicate
    // the same dua once per translation.
    bookmarkDuas: [{
        id: { type: Number, required: true },
        addedAt: { type: Date, default: Date.now }
    }],
    challenges: [challengeSchema],
    charities: [charitySchema],
    salahLog: [salahDaySchema],
    settings: { type: settingsSchema, default: () => ({}) },
    // Accounts this person has blocked. Blocking is one-directional and local:
    // it hides their posts from this viewer's feed and profile, and prevents
    // liking those posts. The other account is untouched and is not told.
    blockedUsers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    // Whose new posts this account is told about in its notifications:
    // everyone (the default), only its friends, or nobody
    // (services/postNotifications.js).
    postNotifications: { type: String, enum: ["everyone", "friends", "off"], default: "everyone" },
    // Notifications about this person's own posts and tags: likes on their
    // posts, comments on them, and being tagged (services/postActivity.js).
    // Each on unless switched off in Settings > Notifications.
    postActivity: {
        likes: { type: Boolean, default: true },
        comments: { type: Boolean, default: true },
        mentions: { type: Boolean, default: true }
    },
    // The evening reminder to check in today's challenges
    // (services/challengeReminder.js): the time ("20:00", "21:00", "22:00")
    // or "off", the timezone the browser gave when it was chosen, and the
    // day it was last sent, so it goes out at most once a day.
    challengeReminder: {
        time: { type: String, enum: ["20:00", "21:00", "22:00", "off"], default: "21:00" },
        timezone: { type: String, default: "" },
        lastSent: { type: String, default: "" }
    },
    // Set by an admin (Admin > Users). A suspended account cannot sign in, is
    // signed out everywhere, and its posts are hidden until it is restored.
    // Nothing is deleted, so a suspension can be undone.
    suspended: { type: Boolean, default: false },
    suspendedAt: { type: Date, default: null },
    suspendedReason: { type: String, default: "", trim: true, maxlength: 300 },
    // Counts changes to the private modules (salah log and customisation,
    // challenges, charity, dua bookmarks). The Android app can keep those on
    // the phone and sync them; this is how it knows whether the cloud copy has
    // changed since it last looked. Raised in the save hook below.
    privateRev: { type: Number, default: 0 },
    // Chat the app-level Hasanath bot should notify. Never a bot token:
    // one shared bot, many subscribers.
    telegramChatId: String,
    // Notification preferences. Time-based ones are evaluated in the user's own
    // timezone because Vercel cron is always UTC.
    telegram: {
        enabled: { type: Boolean, default: false },
        timezone: { type: String, default: "UTC" },
        events: {
            challenges: { type: Boolean, default: true },
            salahTracker: { type: Boolean, default: false },
            newPost: { type: Boolean, default: false },
            salahTimings: { type: Boolean, default: false },
            ayahOfTheDay: { type: Boolean, default: true }
        },
        times: {
            // HH:MM in the user's timezone. Only the two daily, time-based
            // modules take a time; challenges / salah log / new post are
            // event-driven and fire the moment the action happens.
            ayahOfTheDay: { type: String, default: "05:30" },
            salahTimings: { type: String, default: "05:00" }
        },
        // Date keys ("YYYY-MM-DD") of the last time each scheduled event fired,
        // so a due-check never sends the same day's message twice.
        lastSent: {
            ayahOfTheDay: String,
            salahTimings: String
        }
    },
    claimsMigratedAt: Date
});

// Field names are configured on the PLUGIN, not on createStrategy() - in v9
// createStrategy() takes no arguments and reads these closure options. The
// plugin adds `email` (unique), `hash` and `salt`; hash/salt are select:false.
userSchema.plugin(passportLocalMongoose, {
    usernameField: "email",
    passwordField: "password",
    usernameLowerCase: true
});

// What the Android app may keep on the phone; see api/services/privateSnapshot.js.
const PRIVATE_PATHS = [
    "salahLog", "challenges", "charities", "bookmarkDuas",
    "settings.salahPrayers", "settings.salahPrayerOrder",
    "settings.salahOptions", "settings.salahValueOrder"
];

userSchema.pre("save", function (next) {
    if (this.isModified("email") && this.email) this.email = this.email.trim().toLowerCase();
    // Usernames are compared case-insensitively everywhere, so normalise on the
    // way in rather than relying on every reader to remember to lower-case.
    if (this.isModified("username") && this.username) {
        this.username = this.username.trim().toLowerCase();
    }
    if (!this.settings) this.settings = {};
    // Any route that changes the private data ends in save(), so this one
    // place sees them all. A new account starts at 0.
    if (!this.isNew && PRIVATE_PATHS.some((path) => this.isModified(path))) {
        this.privateRev = (Number(this.privateRev) || 0) + 1;
    }
    next();
});

// Favourites are capped for the same reason as last-read: unbounded growth on a
// single user document eventually hits the 16MB document limit.
const MAX_FAVORITE_AYAHS = 300;

// Star or unstar an ayah. Returns true when it ended up favourited, so the
// caller can answer the click without re-reading the array.
userSchema.methods.toggleFavoriteAyah = function (surahNo, ayahNo) {
    const s = Number(surahNo);
    const a = Number(ayahNo);
    const list = Array.from(this.favoriteAyahs || []);
    const index = list.findIndex((f) => Number(f.surahNo) === s && Number(f.ayahNo) === a);

    if (index !== -1) {
        list.splice(index, 1);
        this.favoriteAyahs = list;
        return false;
    }

    // Newest first, so the favourites list reads in the order things were added.
    this.favoriteAyahs = [{ surahNo: s, ayahNo: a, addedAt: new Date() }, ...list].slice(0, MAX_FAVORITE_AYAHS);
    return true;
};

userSchema.methods.isFavoriteAyah = function (surahNo, ayahNo) {
    const s = Number(surahNo);
    const a = Number(ayahNo);
    return Array.from(this.favoriteAyahs || []).some((f) => Number(f.surahNo) === s && Number(f.ayahNo) === a);
};

// Hadith bookmarks follow the same pattern: coordinates only ({ collection,
// number }), capped, newest first.
const MAX_BOOKMARK_HADITHS = 300;

userSchema.methods.toggleHadithBookmark = function (collection, number) {
    const c = String(collection);
    const n = Number(number);
    const list = Array.from(this.bookmarkHadiths || []);
    const index = list.findIndex((f) => f.collection === c && Number(f.number) === n);

    if (index !== -1) {
        list.splice(index, 1);
        this.bookmarkHadiths = list;
        return false;
    }

    this.bookmarkHadiths = [{ collection: c, number: n, addedAt: new Date() }, ...list].slice(0, MAX_BOOKMARK_HADITHS);
    return true;
};

userSchema.methods.isHadithBookmarked = function (collection, number) {
    const c = String(collection);
    const n = Number(number);
    return Array.from(this.bookmarkHadiths || []).some((f) => f.collection === c && Number(f.number) === n);
};

// Dua bookmarks: the same contract, keyed by the generated collection's id.
const MAX_BOOKMARK_DUAS = 300;

userSchema.methods.toggleDuaBookmark = function (id) {
    const value = Number(id);
    const list = Array.from(this.bookmarkDuas || []);
    const index = list.findIndex((f) => Number(f.id) === value);

    if (index !== -1) {
        list.splice(index, 1);
        this.bookmarkDuas = list;
        return false;
    }

    this.bookmarkDuas = [{ id: value, addedAt: new Date() }, ...list].slice(0, MAX_BOOKMARK_DUAS);
    return true;
};

userSchema.methods.isDuaBookmarked = function (id) {
    const value = Number(id);
    return Array.from(this.bookmarkDuas || []).some((f) => Number(f.id) === value);
};

module.exports = mongoose.model("User", userSchema);
module.exports.MAX_FAVORITE_AYAHS = MAX_FAVORITE_AYAHS;
module.exports.challengeSchema = challengeSchema;
module.exports.charitySchema = charitySchema;
module.exports.donationSchema = donationSchema;
module.exports.salahDaySchema = salahDaySchema;
module.exports.salahOptionSchema = salahOptionSchema;
module.exports.settingsSchema = settingsSchema;
