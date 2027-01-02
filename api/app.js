require("dotenv").config();
const express = require("express");
const bodyParser = require("body-parser");
const serverless = require("serverless-http");
const path = require("path");
const crypto = require("crypto");
const mongoose = require("mongoose");
const fetch = require("node-fetch");
const cheerio = require("cheerio");
const session = require('express-session');
const cookieParser = require("cookie-parser");
const { MongoStore } = require("connect-mongo");

// internal
const { islamicFinderFetch } = require("../api/utils/islamic-finder.js");
const { sendTelegramMessage, claimChatByCode, makeVerifyCode, buildStreakSummary, normalizeChatId, normalizeToken, extractToken, isValidToken, botIsConfigured, ERROR_MESSAGES } = require("../api/utils/telegram.js");
const { passport, requireLogin, resolveLoginIdentifier } = require("./middleware/auth.js");
const { loginIpLimiter, loginAccountLimiter, otpIpLimiter, otpEmailLimiter, postAccountLimiter, contactAccountLimiter, masjidsLimiter, signingKeyLimiter, apiLimiter, writeLimiter, resolveOtpTarget } = require("./middleware/rateLimits.js");
// Named `userData` rather than `data`: several routes bind a local `data` to a
// fetched surah/prayer payload, which would shadow the service module.
const userData = require("./services/userData.js");
const { mergeGuestIntoUser } = require("./utils/guestStore.js");
const { cachedJson, cachedJsonOrNull } = require("./utils/quranCache.js");
const notify = require("./services/notifications.js");
const scheduler = require("./services/notifyScheduler.js");
const qstash = require("./utils/qstash.js");
const usernameUtil = require("./utils/username.js");
const displayName = require("./utils/displayName.js");
const avatarStore = require("./utils/avatarStore.js");
const avatarUpload = require("./utils/avatarUpload.js");
const videoLinks = require("./utils/videoLinks.js");
const postActivity = require("./services/postActivity.js");
const PostComment = require("./models/PostComment.js");
const emailService = require("./services/email.js");
const googleAuth = require("./services/googleAuth.js");
const ownerProof = require("./services/ownerProof.js");
const languageEditions = require("./services/languageEditions.js");
const passwordUtil = require("./utils/password.js");
const favourites = require("./services/favourites.js");
const statsService = require("./services/stats.js");
const User = require("./models/User.js");
const AppSignInCode = require("./models/AppSignInCode.js");
const friendsService = require("./services/friends.js");
const contactMessagesService = require("./services/contactMessages.js");
const friendChallengesService = require("./services/friendChallenges.js");
const prayerTimes = require("./services/prayerTimes.js");
const challengeDays = require("./utils/challengeDays.js");
const appNotifications = require("./services/appNotifications.js");
const postNotifications = require("./services/postNotifications.js");
const challengeReminder = require("./services/challengeReminder.js");
const bannersService = require("./services/banners.js");
const broadcastsService = require("./services/broadcasts.js");
const adminStatsService = require("./services/adminStats.js");
const adminUsersService = require("./services/adminUsers.js");
const Friendship = require("./models/Friendship.js");
const FriendChallenge = require("./models/FriendChallenge.js");
const Banner = require("./models/Banner.js");
const BannerView = require("./models/BannerView.js");
const Broadcast = require("./models/Broadcast.js");

const app=express();

// Express 4 does not forward a rejected promise from an async handler to the
// error middleware. A throw inside one of them therefore never becomes a
// response: the request just hangs until the serverless function times out and
// the browser gets a bare 500 with no JSON body - the "Request failed (500)"
// screen with nothing to explain it. Wrapping every handler once, here, turns
// those failures into the normal 500 handled at the bottom of this file.
function wrapAsyncHandler(fn) {
    // Arity 4 is an error middleware; it must keep its signature.
    if (typeof fn !== "function" || fn.length === 4) return fn;
    return function wrappedHandler(req, res, next) {
        try {
            const result = fn(req, res, next);
            if (result && typeof result.then === "function") result.catch(next);
            return result;
        } catch (err) {
            return next(err);
        }
    };
}
for (const method of ["get", "post", "put", "patch", "delete", "all"]) {
    const original = app[method].bind(app);
    app[method] = function (routePath, ...handlers) {
        return original(routePath, ...handlers.map(wrapAsyncHandler));
    };
}

// QStash signs the raw request body, so keep an untouched copy. Without this the
// signature cannot be verified: re-serialising the parsed JSON does not reproduce
// the exact bytes that were signed.
// The Android app's copy of a person's private data is one request, and a few
// years of it is larger than the default body limit. Parsed here, the general
// parser below leaves it alone.
app.use("/api/device/snapshot", express.json({ limit: "3mb" }));
// What a guest kept on a device, sent once when they sign in: the same kind
// of copy, so the same room.
app.use("/api/device/guest", express.json({ limit: "3mb" }));
app.use(express.json({
    verify(req, res, buf) {
        req.rawBody = buf && buf.length ? buf.toString("utf8") : "";
    }
}));
app.use(bodyParser.urlencoded({extended: true}));
// public/ is NOT served here. Vite is configured with publicDir: '../public',
// so the frontend's own deployment already ships css/, fonts/ and images/, and
// every font url in the stylesheet is root-absolute. Serving them from the API
// as well meant two hosts answering for the same assets.

mongoose.set({strictQuery: true});

// No hard-coded fallback. This line used to carry a real Atlas credential,
// which put a live username/password into a public repository from the first
// commit onward. Connection strings belong in the environment, so an unset
// MONGO_URI now stops the boot with a clear message instead of quietly
// connecting - or, worse, shipping somebody else's database in a fork.
const MONGO_URI = process.env.MONGO_URI;
if (!MONGO_URI) {
    console.error(
        "MONGO_URI is not set.\n" +
        "  local:  add it to .env (see .env.example)\n" +
        "  deploy: set it in the Vercel project's environment variables"
    );
    process.exit(1);
}
// One connection attempt per instance, shared by every request. Fire-and-forget
// `mongoose.connect` looked harmless, but on a cold start the first request
// arrives while the handshake is still running: every query then buffers for
// mongoose's 10s timeout and the function is killed before it can answer. The
// middleware below awaits this promise once, so a slow database produces a
// clear 503 instead of a hung request.
let dbReady = null;
function ensureDb() {
    if (mongoose.connection.readyState === 1) return Promise.resolve();
    if (!dbReady) {
        dbReady = mongoose.connect(MONGO_URI).catch((err) => {
            console.error("MongoDB connection failed -", err.message);
            // Allow the next request to try again rather than caching the
            // failure for the life of the instance.
            dbReady = null;
            throw err;
        });
        // A rejection is delivered to whichever request is waiting; without this
        // handler Node also reports it as unhandled.
        dbReady.catch(() => {});
    }
    return dbReady;
}
ensureDb();

// Cookie + session secrets. These are REQUIRED in production: without them the
// session falls back to a shared dev secret, which means every deployment
// shares one key and anyone can forge a login cookie.
const COOKIE_SECRET = process.env.COOKIE_SECRET;
const SESSION_SECRET = process.env.SESSION_SECRET;
const IS_PRODUCTION = process.env.NODE_ENV === "production";

if ((!COOKIE_SECRET || !SESSION_SECRET) && IS_PRODUCTION) {
    console.error("FATAL: COOKIE_SECRET and SESSION_SECRET must be set in production.");
    process.exit(1);
}
if (!COOKIE_SECRET || !SESSION_SECRET) {
    console.warn("WARNING: COOKIE_SECRET / SESSION_SECRET unset - using a development fallback. Sessions will not survive a restart.");
}

app.use(cookieParser(COOKIE_SECRET));

// REQUIRED behind Vercel/nginx. Without it `req.secure` is false even though the
// request arrived over HTTPS, and express-session then silently refuses to emit
// a `secure` cookie - so every login appears to succeed and then bounces the
// user straight back to a signed-out page.
app.set("trust proxy", 1);

// Protective headers on every API answer. (The website's own pages get the
// same ones from frontend/vercel.json.)
//   nosniff          a browser must not guess a file's type and run it
//   frame options    the API can never be shown inside another site's frame
//   referrer         other sites learn only our address, never the full link
//   permissions      the features an answer from here may switch on: none
//   HSTS             browsers use HTTPS for this address for the next two years
app.disable("x-powered-by");
app.use(function securityHeaders(req, res, next) {
    res.set("X-Content-Type-Options", "nosniff");
    res.set("X-Frame-Options", "DENY");
    res.set("Referrer-Policy", "strict-origin-when-cross-origin");
    res.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.set("Cross-Origin-Resource-Policy", "same-site");
    if (IS_PRODUCTION) res.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
    next();
});

// Gate every request behind the initial connection. Running before the session
// middleware matters: the session store reads from Mongo on every request, so
// without this a cold start spends its budget on a buffered session lookup.
app.use(async function(req, res, next) {
    if (mongoose.connection.readyState === 1) return next();
    try {
        await Promise.race([
            ensureDb(),
            new Promise((_, reject) => setTimeout(() => reject(new Error("db-timeout")), 8000))
        ]);
        next();
    } catch (err) {
        res.status(503).json({
            error: "database-unavailable",
            message: "The service is warming up. Please try again in a moment."
        });
    }
});

app.use(session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    // Vercel runs each invocation in a fresh container, so the default
    // in-memory store silently drops logins between requests.
    store: MongoStore.create({
        // Share mongoose's pool instead of opening a second TLS connection on
        // every cold start - the session store and the models then answer from
        // one warm connection.
        client: mongoose.connection.getClient(),
        collectionName: "sessions",
        ttl: 30 * 24 * 60 * 60, // 30 days
        autoRemove: "native"
    }),
    cookie: {
        maxAge: 30 * 24 * 60 * 60 * 1000,
        httpOnly: true,
        sameSite: "lax",
        // Only mark Secure when actually served over HTTPS. Behind a proxy this
        // relies on `app.set("trust proxy", 1)` above to read X-Forwarded-Proto.
        secure: IS_PRODUCTION ? "auto" : false
    }
}));

app.use(passport.initialize());
app.use(passport.session());

// A suspended account is signed out on its very next request, wherever it is
// signed in. deserializeUser reloads the account each time, so this takes
// effect the moment an admin presses Suspend.
app.use(function refuseSuspended(req, res, next) {
    if (!req.user || !req.user.suspended) return next();
    req.logout(function() {
        if (req.path === "/api/session") return next();      // answers as a signed-out visitor
        res.status(401).json({ error: "account-suspended" });
    });
});

// A ceiling on the API as a whole, then a tighter one on anything that changes
// data. After the session is read, so signed-in people are counted per account.
app.use("/api", apiLimiter, writeLimiter);

// Nothing under /api is public. Every answer carries the signed-in account's
// settings, favourites or history, or is computed for one visitor's location.
// A browser or proxy that stores one answer can serve it to the next person,
// and a signed-out copy served after sign-in looks exactly like settings that
// were reset. /api/app/meta already sent this for the boot payload; the other
// routes did not, so the platform's default "public" header applied.
app.use("/api", function(req, res, next) {
    res.set("Cache-Control", "no-store");
    // The day every "today" decision below uses. The browser sends its local
    // YYYY-MM-DD because the server's clock can be on the other side of the
    // date line; resolveToday() clamps it to within a day of the server's own.
    // A request without the header (an older client, a direct call) keeps the
    // server's day, exactly as before.
    req.today = challengeDays.resolveToday(req.get("x-local-day"));
    next();
});

// The guest store needs `res` to set its cookie; expose it on `req` once.
app.use(userData.attachResponse);
// attachUser is gone: it only set res.locals.currentUser for the EJS templates.
// The JSON routes read req.user directly, which passport populates.

// Schemas

const AyahOfTheDay = require("./models/AyahOfTheDay.js");
// The daily ayah's text resolution lives in a service because the Telegram
// scheduler needs it too. It used to live here and read the same shared cached
// field the page read, so both showed whichever translation resolved first that
// day - usually the English default, because a guest usually arrives first.
const { resolveAyahText, DEFAULT_TRANSLATION, parseEdition, displayAuthor } = require("./services/ayahOfDay.js");

// Duplicate form fields (same name twice) arrive as an array. Coerce them to a
// single sane value so a duplicate can never build a broken path like
// "/settings,/settings" or a token of "abc,def".
function pickField(value) {
  if (Array.isArray(value)) {
    const filled = value.filter((v) => v !== undefined && v !== null && String(v).trim() !== "");
    return filled.length ? filled[filled.length - 1] : "";
  }
  return value === undefined || value === null ? "" : value;
}

function todayDateKey() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}


function getFavoriteEditions(settings) {
    const raw = settings?.favoriteEdition;
    const editions = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const filled = editions.filter((v) => v && String(v).trim() !== '');
    // Fall back to the default rather than rendering an untranslated page.
    return filled.length ? filled : [DEFAULT_TRANSLATION];
}

function getPrimaryEdition(settings) {
    const editions = getFavoriteEditions(settings);
    if (!editions.length) return null;
    const primary = settings?.primaryTranslation;
    if (primary && editions.includes(primary)) return primary;
    if (primary) {
        const primaryId = parseEdition(primary).id;
        const match = editions.find((e) => parseEdition(e).id === primaryId);
        if (match) return match;
    }
    return editions[0];
}

// Fetch the ayah's text once and cache it on the document. Callers that only
// need the reference skip this via `includeText: false`.
async function getOrCreateAyahOfTheDay(surahs) {
    const date = todayDateKey();
    let entry = await AyahOfTheDay.findOne({ date });
    if (!entry) {
        const surahNo = Math.floor(Math.random() * 114) + 1;
        const totalAyah = Number(surahs[surahNo - 1]?.totalAyah) || 1;
        const ayahNo = Math.floor(Math.random() * totalAyah) + 1;

        try {
            entry = await AyahOfTheDay.create({ date, surahNo, ayahNo });
        } catch (err) {
            // Lost a race with a concurrent request; the unique date index means
            // exactly one document exists per day.
            entry = await AyahOfTheDay.findOne({ date });
        }
    }
    return entry;
}

// The feed model moved to api/models/Post.js when moderation state was added;
// keeping it inline made the moderation service unable to reach it.
const Posts = require("./models/Post.js");
const PostReport = require("./models/PostReport.js");
const postModeration = require("./services/postModeration.js");
const limits = require("./services/limits.js");
const salahModel = require("./services/salah.js");
const earlyAccess = require("./services/earlyAccess.js");
const masjids = require("./services/masjids.js");

// Keep like data useful without publishing the list of user ids. Every route
// that returns a post goes through this, otherwise one endpoint would leak
// `likedBy` while another returned `likeCount`.
function presentPost(post, req) {
    const raw = post && typeof post.toObject === "function" ? post.toObject() : { ...post };
    const likedBy = Array.isArray(raw.likedBy) ? raw.likedBy : [];
    const isLoggedIn = typeof req.isAuthenticated === "function" && req.isAuthenticated();
    const userId = isLoggedIn && req.user ? String(req.user._id) : null;
    raw.likeCount = likedBy.length;
    raw.likedByMe = Boolean(userId && likedBy.some((id) => {
        const value = id && id._id ? id._id : id;
        return String(value) === userId;
    }));
    delete raw.likedBy;
    // A video from before links were checked: a YouTube id plays as before;
    // anything else (an Instagram link saved as if it were YouTube) is marked
    // so the page says it cannot be played instead of showing an empty frame.
    if (raw.isVideo && !(raw.video && raw.video.provider)) {
        const parsed = videoLinks.parseVideoLink(raw.content);
        if (parsed) {
            raw.video = parsed;
            raw.content = "";
        } else {
            raw.videoBroken = true;
            raw.video = { url: raw.content };
            raw.content = "";
        }
    }
    if (Array.isArray(raw.images)) raw.images = raw.images.map(({ url, width, height }) => ({ url, width, height }));
    raw.commentCount = raw.commentCount || 0;
    raw.mentionNames = raw.mentionNames || [];
    delete raw.mentions;
    return raw;
}

// ---- What a post may hold ---------------------------------------------------

const POST_MAX_IMAGES = 4;

// The photos sent with a post: only pictures this author uploaded (their own
// folder on the store), at most four. Anything else is dropped.
function postImagesFrom(body, userId) {
    const list = Array.isArray(body.images) ? body.images : [];
    const folder = `posts/${String(userId)}/`;
    const size = (value) => Math.min(Math.max(Math.round(Number(value) || 0), 0), 10000);
    const out = [];
    for (const item of list) {
        if (!item || typeof item.url !== "string") continue;
        let url;
        try { url = new URL(item.url); } catch (err) { continue; }
        const path = decodeURIComponent(url.pathname.replace(/^\//, ""));
        if (url.protocol !== "https:" || !/\.public\.blob\.vercel-storage\.com$/.test(url.hostname) || !path.startsWith(folder)) continue;
        out.push({ url: url.toString(), path, width: size(item.width), height: size(item.height) });
        if (out.length >= POST_MAX_IMAGES) break;
    }
    return out;
}

// The parts of a post from a create or edit request, or { error }.
function postPartsFrom(body, userId, { isVideo }) {
    const content = String(body.content || "").trim();
    const reference = String(body.reference || "").trim();
    if (isVideo) {
        const video = videoLinks.parseVideoLink(body.link || "");
        if (!video) return { error: "bad-video-link" };
        return { content, reference, video, images: [] };
    }
    const images = postImagesFrom(body, userId);
    if (!content && !images.length) return { error: "empty-post" };
    return { content, reference, images };
}

// global constants

// Global methods

// app.use((req, res, next) => {

//     // Ensure session is initialized
//     req.session.canShowAudio = req.session.canShowAudio ?? false;

//     // Default: hide audio player unless session says it's active
//     res.locals.hideAudioPlayer = !req.session.canShowAudio;
  
//     res.locals.globalFavoriteReciter = req.session.favoriteReciterName || "1";
//     res.locals.globalAudioUrl = req.session.favoriteReciterUrl || null;
  
//     next();
// });

// app.use(async (req, res, next) => {
//     if (SKIP_MIDDLEWARE_URLS.includes(req.path)) {
//         return next();
//       }
//     // if (req.session.userId) {
//       const settings = await Settings.findOne({}).lean();
//       console.log(req.path);
//       console.log(settings);
//       if (settings && settings.audioProgress!=null) {
//         // console.log(settings.audioProgress);
//         const response = await fetch(`https://quranapi.pages.dev/api/${settings.lastRead}.json`);
//         const surah = await response.json();
//         res.locals.globalAudioUrl = surah.audio[settings.favoriteReciter].originalUrl; // implement this
//         res.locals.globalAudioTime = settings.audioProgress.time;
//         res.locals.globalSurahNo = settings.audioProgress.surahNo;
//         res.locals.globalSurahName = settings.audioProgress.surahName;
//         res.locals.globalFavoriteReciter = surah.audio[settings.favoriteReciter].reciter;
//         res.locals.canShowAudio = true;
//       }else{
//         res.locals.canShowAudio = false;
//       }
//     // }
//     next();
//   });

    // The middleware that used to sit here ran on EVERY request and only ever
    // wrote to res.locals - footerAudio, audioShell, theme. Nothing read any of
    // them. res.locals existed to feed the EJS templates; with those deleted it
    // has no consumer anywhere in the codebase (every res.locals.X written in
    // this file has zero reads).
    //
    // It was not free. It called getSettings() on every request, and whenever a
    // playback position was saved it fetched a surah document from
    // quranapi.pages.dev to build a footerAudio object no route ever returned.
    // The comment left in the middle of it had already noted the identical
    // problem for the daily ayah and removed that; this was the same bug one
    // block down, left behind.
    //
    // The React client restores the player from GET /api/quran/progress, which
    // resolves the surah and reciter itself. See Player.jsx.

  
  
    app.get("/api/surah-audio/:surahNo", async (req, res) => {
      const surahNo = parseInt(req.params.surahNo, 10);
      if (isNaN(surahNo) || surahNo < 1 || surahNo > 114) {
        return res.status(400).json({ error: "Invalid surah number" });
      }

      try {
        const settings = await userData.getSettings(req);
        const reciter = settings.favoriteReciter ? String(settings.favoriteReciter) : "1";
        const surah = await cachedJsonOrNull(`https://quranapi.pages.dev/api/${surahNo}.json`);

        if (!surah || !surah.audio || !surah.audio[reciter]) {
          return res.status(404).json({ error: "Audio not found for reciter" });
        }

        res.json({
          surahNo,
          surahName: surah.surahName,
          url: surah.audio[reciter].originalUrl,
          reciterName: surah.audio[reciter].reciter,
        });
      } catch (err) {
        console.error(err);
        res.status(500).json({ error: "Failed to fetch surah audio" });
      }
    });
  

  // POST /play-surah was removed. It wrote session.favoriteReciterName /
  // .favoriteReciterUrl / .canShowAudio, and every line that read them was
  // commented out - it had been dead for some time. The Audio tab now calls
  // window.quranAudio.play() directly against the footer player instead.

//   app.post('/update-audio-time', async (req, res) => {
//     // if(!req.locals.canShowAudio)
//     // {
//     //     res.sendStatus(200);
//     // }
//     // console.log(req);
//     const { surahNo, surahName, time } = req.body;
//     // if (req.session.userId) {
//       await Settings.findOneAndUpdate(
//         // { userId: req.session.userId },
//         {},
//         { 
//             $set: { 
//               audioProgress: { surahNo, surahName, time } 
//             } 
//         },
//         { upsert: true }
//       );
//     // }
//     res.sendStatus(200);
//   });

  

  // Public profile: /u/<username>. Posts stay public (the feed already is), so
// this is intentionally NOT behind requireLogin - it is the thing a user shares
// a link to. Lookup is case-insensitive to match how usernames are stored.
// Absolute origin for share links. `trust proxy` is configured, so req.protocol
// and the host header reflect the public URL rather than an internal hop.
// Base for share links (/post/:id, /u/:username).
//
// Requests arrive here through the frontend's /api rewrite, so the Host header
// is this API's own domain (hasanath-api.vercel.app). Building links from it
// handed people URLs on the API host, which only reach the app through a
// redirect and which the Android app cannot claim cleanly. Share the
// frontend's address instead; FRONTEND_URL is defined with the catch-all
// redirect at the bottom of this file and is read here at request time.
function originOf(req) {
    if (process.env.FRONTEND_URL || process.env.NODE_ENV === "production") {
        return FRONTEND_URL;
    }
    const host = req.get("host");
    return host ? `${req.protocol || "https"}://${host}` : "";
}

  // Fan a new post out to subscribers. Bounded so a large subscriber list cannot
  // blow the invocation timeout; the rest catch up on their next visit.
  async function broadcastNewPost(post) {
    if (!botIsConfigured()) return;
    const subs = await User.find({
      "telegram.enabled": true,
      "telegram.events.newPost": true,
      telegramChatId: { $exists: true, $ne: "" },
    }).limit(100);

    const text = notify.buildNewPostMessage(post);
    for (const sub of subs) {
      await notify.safeDeliver(sub, text);
    }
  }

// GET methods

// --- Quran module ---------------------------------------------------------
// Three sub-modules sharing one page: Read, Audio and Favourites. They switch
// client-side so the audio element in the footer is never destroyed - a page
// load would stop playback mid-ayah, which is the bug the Audio module exists
// to fix.

// Resolves one surah's audio URL for the Audio tab. Fetched on demand rather
// than up front: the surah index carries no audio, so building a full 114-surah
// player would mean 114 upstream reads on first load.
const handleQuranAudio = async(req, res) => {
    const surahNo = parseInt(req.query.surahNo, 10);
    if (!Number.isInteger(surahNo) || surahNo < 1 || surahNo > 114) {
        return res.status(400).json({ error: "invalid-surah" });
    }

    const settings = await userData.getSettings(req);
    const requested = String(req.query.reciter || settings.favoriteReciter || "1");

    try {
        const surah = await cachedJsonOrNull(`https://quranapi.pages.dev/api/${surahNo}.json`);
        if (!surah || !surah.audio) return res.status(404).json({ error: "no-audio" });

        const track = surah.audio[requested] || surah.audio[1];
        if (!track) return res.status(404).json({ error: "no-audio" });

        res.json({
            url: track.originalUrl,
            reciter: track.reciter,
            reciterId: surah.audio[requested] ? requested : "1",
            surahNo,
            surahName: surah.surahName,
            totalAyah: surah.totalAyah
        });
    } catch (err) {
        console.error("quran/audio:", err.message);
        res.status(500).json({ error: "failed" });
    }
};

// Helper function to get current Hijri date
async function getCurrentHijriDate() {
    const data = await cachedJson('https://api.aladhan.com/v1/gToH');
    return {
      hijriMonth: parseInt(data.data.hijri.month.number),
      hijriYear: parseInt(data.data.hijri.year),
    };
  }

// Group the editions catalogue by language for the Settings picker. Shared by
// the EJS page and the JSON API - keeping it as a helper rather than inlining it
// twice is what stops the two settings UIs disagreeing about what is offered.
function groupEditionsByLanguage(editionsJson) {
    const grouped = {};
    for (const key in (editionsJson || {})) {
        const edition = editionsJson[key];
        const lang = edition.language || "Unknown";
        if (!grouped[lang]) grouped[lang] = [];
        grouped[lang].push({
            name: edition.name,
            author: edition.author,
            // Upstream tells us the script direction per edition; the picker
            // needs it to render Urdu/Arabic/Hebrew previews the right way.
            direction: edition.direction === "rtl" ? "rtl" : "ltr"
        });
    }
    return grouped;
}

// Preview line for one translation edition: the first ayah of Al-Fatihah, so a
// reader can tell 492 similarly named editions apart before adding one.
//
// Never fetched in one blocking pass - the picker asks for the rows it is about
// to draw, in chunks. Successful reads are memoised for the life of the isolate
// because the upstream file is immutable; a miss is retried after a while so a
// single network blip does not hide a preview for the whole session.
const EDITION_PREVIEW_CHARS = 160;
const EDITION_PREVIEW_MISS_TTL = 10 * 60 * 1000;
const editionPreviews = new Map();

function cachedEditionPreview(name) {
    const entry = editionPreviews.get(name);
    if (!entry) return null;
    if (entry.text) return entry.text;
    return Date.now() - entry.at < EDITION_PREVIEW_MISS_TTL ? "" : null;
}

async function loadEditionPreview(name) {
    const cached = cachedEditionPreview(name);
    if (cached !== null) return cached;

    let text = "";
    try {
        const response = await fetch(
            `https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/editions/${encodeURIComponent(name)}/1.json`
        );
        if (response.ok) {
            const data = await response.json();
            const verse = data && Array.isArray(data.chapter) ? data.chapter[0] : null;
            if (verse && verse.text) {
                text = String(verse.text).replace(/\s+/g, " ").trim().slice(0, EDITION_PREVIEW_CHARS);
            }
        }
    } catch (err) {
        // A missing preview must never break the picker - the row just keeps
        // its author name alone.
    }
    editionPreviews.set(name, { text, at: Date.now() });
    return text;
}

// Fills the memo in the background so the *second* visit to the picker is
// instant. One pass per isolate: the whole catalogue is ~492 small immutable
// files, so this is a one-off, not a loop.
let previewWarmup = null;
function warmEditionPreviews(names) {
    if (previewWarmup) return previewWarmup;
    const missing = names.filter((name) => cachedEditionPreview(name) === null);
    if (!missing.length) return Promise.resolve();
    previewWarmup = mapWithConcurrency(missing, 6, loadEditionPreview)
        .catch(() => {})
        .finally(() => { previewWarmup = null; });
    return previewWarmup;
}

// Small worker pool: the picker can ask for 40 editions at once and jsdelivr
// happily serves that, but not 400 of them in parallel from one isolate.
async function mapWithConcurrency(items, limit, worker) {
    const results = new Array(items.length);
    let next = 0;
    const runners = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
        while (next < items.length) {
            const index = next++;
            results[index] = await worker(items[index], index);
        }
    });
    await Promise.all(runners);
    return results;
}

// Option catalogues for the settings page. Hoisted out of the route so the EJS
// page and the JSON API cannot drift - the first React version hardcoded these
// in the client, which is how the two would have disagreed about which fonts
// exist.
const TARTEEL_FONTS = {
    'QPC-Hafs': { label: 'QPC Hafs (Standard)', tag: 'HAFS' },
    'QPC-Nastaleeq': { label: 'QPC Hafs Nastaleeq', tag: 'HAFS' },
    'Indopak-Nastaleeq': { label: 'Indopak Nastaleeq', tag: 'INDOPAK' }
};

const HOME_OPTIONS = {
    quran: 'Quran',
    hadith: 'Hadith',
    dhikr: 'Dhikr & Dua',
    salah: 'Salah',
    'salah-timings': 'Salah Timings',
    qibla: 'Qibla',
    calendar: 'Islamic Calendar',
    masjids: 'Masjids',
    challenges: 'Challenges',
    charity: 'Charity',
    stats: 'Stats',
    posts: 'Posts',
    audio: 'Audio'
};

// defaultHome value -> the route that actually exists in the SPA.
//
// HOME_OPTIONS is the label list rendered in the settings dropdown, and several
// of its values predate the React migration and no longer have a page of their
// own: "audio" is now a tab inside /quran, "salah-tracker" is /salah (that is
// its nav label), and "analytics" never had a route at all. Redirecting to the
// raw value would land those on the 404 page, so map them explicitly.
// Anything unmapped falls back to /quran, which is where "/" went before this
// endpoint existed - so an unexpected stored value cannot make the app worse
// than it was.
const HOME_PATHS = {
    salah: "/salah",
    quran: "/quran",
    hadith: "/hadith",
    dhikr: "/dhikr",
    audio: "/quran",
    "salah-tracker": "/salah",
    "salah-timings": "/salah-timings",
    qibla: "/qibla",
    calendar: "/calendar",
    masjids: "/masjids",
    challenges: "/challenges",
    charity: "/charity",
    stats: "/stats",
    posts: "/posts",
    settings: "/settings"
};

// POST methods

async function notifyStreakUpdate(req, { formattedDate, completed, updatedChallenges }) {
    if (!botIsConfigured()) return;
    // Only the person who acted is notified, and only if they opted into this
    // module. Addressed by their own chat id - never broadcast.
    if (!req.isAuthenticated || !notify.wantsEvent(req.user, "challenges")) return;

    const text = notify.buildStreakSummary({
        date: formattedDate,
        completed,
        challenges: updatedChallenges,
    });

    await notify.safeDeliver(req.user, text);
}

// --- Auth ---

// Cooldown between resends, per session. It keeps the resend button from being
// a mail-bomb trigger in one tab, but it lives in the session and is therefore
// only a UX guard: the real cap is the server-side per-address and per-IP limit
// applied to every code-email route (api/middleware/rateLimits.js).
const OTP_RESEND_COOLDOWN_MS = 30 * 1000;
const OTP_MAX_ATTEMPTS = 5;

function pendingSignup(req) {
    const p = req.session.pendingSignup;
    if (!p) return { ok: false, reason: "no-pending" };
    if (Date.now() > p.expiresAt) {
        delete req.session.pendingSignup;
        return { ok: false, reason: "expired" };
    }
    return { ok: true, pending: p };
}

// A password reset in progress. Same shape as the signup window, but keyed to
// an existing account instead of a not-yet-created one, so it stores the user
// id rather than a candidate hash. It lives in the session for the same reason:
// the code proves the mailbox, and the session that asked is the one allowed to
// finish the job.
function pendingReset(req) {
    const p = req.session.pendingReset;
    if (!p) return { ok: false, reason: "no-pending" };
    if (Date.now() > p.expiresAt) {
        delete req.session.pendingReset;
        return { ok: false, reason: "expired" };
    }
    return { ok: true, pending: p };
}

// Resolve a free username for an email, querying the users collection directly
// because `taken` is called in a loop until it finds a gap.
async function allocateUsername(email, excludeUserId = null) {
    const name = await usernameUtil.allocate(usernameUtil.fromEmail(email), async (candidate) => {
        const filter = { username: candidate };
        if (excludeUserId) filter._id = { $ne: excludeUserId };
        return Boolean(await User.exists(filter));
    });
    if (!name) throw new Error("could not allocate a username");
    return name;
}

// Reads back the user's most recent message to the bot so they never have to
// hunt down their own chat id.
// Persist the notification preferences carried by a settings submit. Shared by
// /settings and by the setup-code / connect buttons, which post the same form
// via formaction - without this, following the setup steps discarded the toggle
// the user had just switched on, because those requests re-render the page.
async function saveTelegramPrefs(req, body) {
    if (!req.isAuthenticated()) return;

    const user = req.user;
    user.telegram = user.telegram || {};

    // Partial updates, not a whole-form overwrite.
    //
    // The EJS settings page was one <form>, so every submit carried every field
    // and an unconditional assignment was safe. The React page saves per section
    // instead: toggling a single event posts { events, times } with no
    // tgEnabled, and this function did `user.telegram.enabled = String(body
    // .tgEnabled || "") === "on"` - which reads a missing key as "off". Ticking
    // one checkbox therefore switched the entire module off behind the user's
    // back, and the response was still { ok: true }. Navigating away and back
    // then showed the switch disabled, which is exactly what was reported.
    //
    // A field that is absent from the body is left alone. That is what a PATCH
    // means, and it makes the three current call shapes (master toggle, event
    // tick, time change) all safe without the client having to resend state it
    // is not changing.
    if (body.tgEnabled !== undefined) {
        user.telegram.enabled = String(body.tgEnabled) === "on";
    }

    const tgTimezone = String(body.tgTimezone || "").trim();
    if (tgTimezone) user.telegram.timezone = tgTimezone;

    // Events may arrive in either of two shapes, and the mismatch between them
    // is the actual bug this panel had.
    //
    // The EJS settings page was one <form> posting flat fields named after the
    // inputs - tgEventChallenges, tgEventSalahTracker, tgAyahTime. The React
    // page posts a nested object instead: { events: {...}, times: {...} }.
    // saveTelegramPrefs read only the flat names, so every nested payload was
    // silently dropped on arrival and the function then rebuilt `events` from
    // five undefined keys, writing all-false over whatever the user had.
    //
    // So ticking an event did two wrong things at once: it switched the whole
    // module off (enabled read a missing tgEnabled as "off") and it never stored
    // the event that was ticked. Both responses were { ok: true }, which is why
    // it looked like a save that simply did not stick on reload.
    //
    // Flat is still accepted because /telegram/setup-code and /telegram/chat-id
    // send it that way. Absent everywhere means "leave unchanged" - see the note
    // on tgEnabled above.
    const nestedEvents = body.events && typeof body.events === "object" ? body.events : null;
    const hasEvents = nestedEvents !== null
        || EVENT_FIELD_MAP.some(([, field]) => body[field] !== undefined);
    if (hasEvents) {
        const next = { ...(user.telegram.events || {}) };
        for (const [key, field] of EVENT_FIELD_MAP) {
            const source = nestedEvents ? nestedEvents[key] : body[field];
            if (source !== undefined) next[key] = source === true || String(source) === "on";
        }
        user.telegram.events = next;
    }

    // Same two-shape handling for times, and the same absence rule. normaliseHhMm
    // falls back to its default, so a missing time would otherwise have silently
    // reset to 05:30/05:00 rather than being preserved. The client happens to
    // always send times today, so this one was latent - "currently" is not a
    // guarantee worth writing a bug into.
    const nestedTimes = body.times && typeof body.times === "object" ? body.times : null;
    const hasTimes = nestedTimes !== null
        || body.tgAyahTime !== undefined || body.tgSalahTime !== undefined;
    if (hasTimes) {
        const ayah = nestedTimes ? nestedTimes.ayahOfTheDay : body.tgAyahTime;
        const salah = nestedTimes ? nestedTimes.salahTimings : body.tgSalahTime;
        user.telegram.times = {
            ayahOfTheDay: notify.normaliseHhMm(pickField(ayah), "05:30"),
            salahTimings: notify.normaliseHhMm(pickField(salah), "05:00")
        };
    }

    // Only accept a chat id that actually looks like one.
    const cleanChat = normalizeChatId(pickField(body.telegramChatId));
    if (cleanChat) user.telegramChatId = cleanChat;

    await user.save();
}

// Key in user.telegram.events -> field name in the request body. Single source
// so the read shape, the write shape and this mapping cannot drift apart; the
// list was previously spelled out inline here and in telegramPrefs.
const EVENT_FIELD_MAP = [
    ["challenges", "tgEventChallenges"],
    ["salahTracker", "tgEventSalahTracker"],
    ["newPost", "tgEventNewPost"],
    ["salahTimings", "tgEventSalahTimings"],
    ["ayahOfTheDay", "tgEventAyah"]
];

// Called on app load to deliver anything a signed-in user is owed (ayah of the
// day, daily digest). This is what makes scheduled times work without a
// long-running worker.
app.get("/api/due-notifications", async function(req, res){
    if (!req.isAuthenticated()) return res.status(401).json({ error: "login-required" });
    try {
        const fired = await scheduler.runDueForCurrentUser(req);
        res.json({ ok: true, fired });
    } catch (err) {
        console.error("due-notifications:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// QStash schedule entry point. Replaces the old shared-secret sweep: the request
// is only accepted when its Upstash-Signature checks out against the raw body,
// so nobody can trigger sends for every subscriber.
//
// This does NOT re-publish itself. The next tick is a QStash schedule, which
// cannot fork into duplicate chains - see api/utils/qstash.js for why that
// matters to cost.
app.post("/api/qstash/sweep", async function(req, res){
    if (!qstash.isConfigured()) {
        // No QStash settings, so this can only be an unauthenticated caller.
        // Fail closed rather than running a sweep for anyone who finds the URL.
        // Name the missing variables: "QStash is broken" is much harder to
        // diagnose than the specific one, and a wrong QSTASH_URL looks exactly
        // like a bad token unless it is called out.
        const missing = qstash.missingConfig();
        console.error("qstash sweep: not configured; missing " + missing.join(", "));
        return res.status(503).json({ error: "qstash-not-configured", missing });
    }

    const valid = await qstash.verify({
        signature: req.get("upstash-signature"),
        body: req.rawBody
    });
    if (!valid) {
        return res.status(401).json({ error: "invalid-signature" });
    }

    try {
        const result = await scheduler.sweepAllUsers();
        res.json({ ok: true, ...result });
    } catch (err) {
        // 5xx so QStash makes its one bounded retry rather than dropping the
        // tick - a missed window means a missed reminder.
        console.error("qstash sweep:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// app.post("/settings", function(req, res){
//   const {defaultHome, reciter, edition, location, redirectTo} = req.body;

//   Settings.findOneAndUpdate({}, { defaultHome: defaultHome, favoriteReciter: reciter, favoriteEdition: edition, location: location }, { sort: { _id: -1 }, upsert: true })
//         .then(() => {
//             res.redirect(redirectTo);
//         })
//         .catch((err) => {
//             console.error(err);
//             res.status(500).send("Error updating settings.");
//     });

module.exports = app;
module.exports.handler = serverless(app);

app.listen(process.env.PORT || 3000, function(){
    console.log("Server is running on port 3000");

    // Startup summary for the email transport, because a missing App Password
    // otherwise surfaces only as a signup form that quietly refuses - and the
    // request log in the Vercel UI does not include function stdout, so the
    // operator needs this in the Function Logs tab.
    //
    // Reports the provider and whether it looks usable. Never prints the token,
    // the App Password or the SMTP user: these land in log aggregation.
    const emailWarning = emailService.warning();
    console.log(
        `email transport: provider=${emailService.resolvedProvider()}`
        + ` configured=${emailService.isConfigured()}`
        + (emailWarning ? ` PROBLEM=${emailWarning}` : "")
    );
});

// ============================================================================
// JSON API for the React frontend.
//
// Everything above renders HTML. These endpoints return JSON for the same data,
// so the SPA can render a page without a server round trip through EJS.
//
// They deliberately reuse the existing helpers (cachedJson, editions, the
// preferences service) rather than reimplementing them: two code paths for one
// feature is how the EJS and React versions drift apart.
// ============================================================================

// Everything the Quran module needs for first paint, in one request. Splitting
// this into four would mean four round trips before anything is visible.
// Two paths, one handler. Registering the handler twice rather than having two
// copies of it is what stopped the two from drifting.
//
// BOTH lines were removed by the EJS cleanup and the audio tab broke with it:
// the removal script brace-matched from app.get("/quran/audio", handleQuranAudio);
// - a line with no braces at all - and swallowed the following registration too.
// Only the unprefixed path was EJS-era; /api/quran/audio is what the React
// client calls.
app.get("/quran/audio", handleQuranAudio);
app.get("/api/quran/audio", handleQuranAudio);

// Favourites. Restored: the EJS cleanup deleted these handlers outright, not
// just their registrations.
//
// The removal script brace-matched from a braceless delegation line -
// `app.get("/quran/favourites", handleQuranFavourites);` - and consumed the
// lines after it, so the /api registrations went with them and the favourites
// tab had no endpoint to call. /api only now; the unprefixed paths were
// EJS-era.
const handleQuranFavourites = async(req, res) => {
    if (!req.isAuthenticated || !req.isAuthenticated()) {
        return res.status(401).json({ error: "login-required" });
    }
    try {
        const settings = await userData.getSettings(req);
        const editionId = getPrimaryEdition(settings);
        const parsed = editionId ? parseEdition(editionId) : null;

        const entries = await favourites.resolveFavourites(req, {
            loadSurah: (n) => cachedJsonOrNull(`https://quranapi.pages.dev/api/${n}.json`),
            loadEdition: (id, n) => cachedJson(`https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/editions/${id}/${n}.json`),
            editionId: parsed ? parsed.id : "",
            // `lan`, not `language`: parseEdition returns {id, lan, author}. The
            // pre-cleanup version read parsed.language, which is always
            // undefined, so the label fell back to "Translation" on every row.
            editionLabel: parsed ? `${parsed.lan || "Translation"} - ${parsed.author || parsed.id}` : ""
        });

        res.json({ ok: true, entries });
    } catch (err) {
        console.error("quran/favourites:", err.message);
        res.status(500).json({ error: "failed" });
    }
};

const handleToggleFavourite = async(req, res) => {
    const settings = await userData.getSettings(req);
    // The surah's real length is enforced when it is known, so an out-of-range
    // ayah is rejected rather than stored and left permanently unresolvable.
    const surahNo = parseInt(req.body.surahNo, 10);
    let totalAyah;
    if (Number.isInteger(surahNo) && surahNo >= 1 && surahNo <= 114) {
        const meta = await cachedJsonOrNull("https://quranapi.pages.dev/api/surah.json").catch(() => null);
        totalAyah = meta && meta[surahNo - 1] ? meta[surahNo - 1].totalAyah : undefined;
    }

    const pair = favourites.normalise(surahNo, req.body.ayahNo, totalAyah);
    if (!pair) return res.status(400).json({ error: "invalid-reference" });

    try {
        const result = await userData.toggleFavourite(req, pair);
        res.json({ ok: true, favorited: result.favorited, surahNo: pair.surahNo, ayahNo: pair.ayahNo });
    } catch (err) {
        console.error("quran/favourites/toggle:", err.message);
        res.status(500).json({ error: "failed" });
    }
};

app.get("/api/quran/favourites", requireLogin, handleQuranFavourites);
app.post("/api/quran/favourites/toggle", requireLogin, handleToggleFavourite);

app.get("/api/quran/index", async function(req, res){
    // The surah index and the reciter list are independent cache reads, and so
    // are the daily ayah and last-read lookups. Fetching them one after another
    // cost a full database round trip each; in parallel the page answers in one.
    const [surahs, reciterSource] = await Promise.all([
        cachedJsonOrNull(`https://quranapi.pages.dev/api/surah.json`),
        // Reciters are identical across surahs, so one surah's payload covers all.
        cachedJsonOrNull(`https://quranapi.pages.dev/api/1.json`)
    ]);
    if (!surahs) return res.status(503).json({ error: "surah-index-unavailable" });

    const settings = await userData.getSettings(req);
    const edition = getPrimaryEdition(settings);
    const parsed = edition ? parseEdition(edition) : null;

    let ayah = null;
    const [entry, lastReadSurahs, lastReadHistory] = await Promise.all([
        getOrCreateAyahOfTheDay(surahs).catch((err) => {
            // The daily ayah is a nicety; failing it must not fail the page.
            console.error("api/quran/index: ayah of the day -", err.message);
            return null;
        }),
        userData.getLastReadSurahs(req).catch((err) => {
            console.error("api/quran/index: last read -", err.message);
            return [];
        }),
        // The five-entry history with each surah's saved verse. A row without
        // one is a surah opened in the list view, so the client shows just the
        // name for it.
        userData.getLastReadHistory(req).catch((err) => {
            console.error("api/quran/index: last read history -", err.message);
            return [];
        })
    ]);

    if (entry) {
        try {
            // Unconditional. The guard this replaces checked the top-level
            // translationText, which is only the cached copy of whichever
            // edition some other visitor happened to resolve first - so it
            // passed for the wrong viewer and served them that translation.
            // resolveAyahText returns immediately when this edition is cached.
            await resolveAyahText(entry, edition);
            const meta = surahs[entry.surahNo - 1] || {};
            ayah = {
                surahNo: entry.surahNo,
                ayahNo: entry.ayahNo,
                surahName: entry.surahName || meta.surahName || '',
                surahNameArabic: entry.surahNameArabic || meta.surahNameArabic || '',
                arabicText: entry.arabicText || '',
                translationText: entry.translationText || '',
                translationLabel: entry.translationLabel || ''
            };
        } catch (err) {
            console.error("api/quran/index: ayah text -", err.message);
        }
    }

    res.json({
        surahs,
        ayahOfTheDay: ayah,
        lastReadSurahs,
        lastReadHistory,
        favoriteFont: settings.favoriteFont || 'QPC-Hafs',
        activeReciter: settings.favoriteReciter ? String(settings.favoriteReciter) : "1",
        reciters: reciterSource && reciterSource.audio
            ? Object.entries(reciterSource.audio).map(([id, a]) => ({ id: String(id), name: a.reciter }))
            : [],
        edition: parsed ? { id: parsed.id, label: `${parsed.language || 'Translation'} - ${parsed.author || parsed.id}` } : null,
        favouriteKeys: Array.from(favourites.keysFor(req)),
        isLoggedIn: Boolean(req.isAuthenticated && req.isAuthenticated())
    });
});

// A random ayah for the reader's "refresh" button on the Quran home.
// Deliberately not persisted: the daily ayah is the stored one, this is a
// transient look at another verse. Nothing here touches AyahOfTheDay, so
// leaving the page and coming back shows the stored ayah again.
app.get("/api/quran/random-ayah", async function(req, res){
    const surahs = await cachedJsonOrNull(`https://quranapi.pages.dev/api/surah.json`);
    if (!surahs) return res.status(503).json({ error: "surah-index-unavailable" });

    const surahNo = Math.floor(Math.random() * surahs.length) + 1;
    const totalAyah = Number(surahs[surahNo - 1]?.totalAyah) || 1;
    const ayahNo = Math.floor(Math.random() * totalAyah) + 1;

    const settings = await userData.getSettings(req);
    const { id, lan, author } = parseEdition(getPrimaryEdition(settings) || DEFAULT_TRANSLATION);

    const [surah, translationJson] = await Promise.all([
        cachedJsonOrNull(`https://quranapi.pages.dev/api/${surahNo}.json`),
        cachedJson(`https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/editions/${id}/${surahNo}.json`).catch(() => null)
    ]);
    if (!surah) return res.status(503).json({ error: "surah-unavailable" });

    const meta = surahs[surahNo - 1] || {};
    res.json({
        surahNo,
        ayahNo,
        surahName: surah.surahName || meta.surahName || "",
        surahNameArabic: surah.surahNameArabic || meta.surahNameArabic || "",
        arabicText: (surah.arabic1 && surah.arabic1[ayahNo - 1]) || "",
        translationText: (translationJson && translationJson.chapter && translationJson.chapter[ayahNo - 1]?.text) || "",
        translationLabel: translationJson ? `${lan} - ${author}` : ""
    });
});

// One ayah: its Arabic and the reader's primary translation, for the card a
// shared ayah link shows inside a post.
app.get("/api/quran/ayah/:surahNo/:ayahNo", async function(req, res){
    const surahNo = Number(req.params.surahNo);
    const ayahNo = Number(req.params.ayahNo);
    if (!Number.isInteger(surahNo) || surahNo < 1 || surahNo > 114 || !Number.isInteger(ayahNo) || ayahNo < 1) {
        return res.status(404).json({ error: "not-found" });
    }
    try {
        const settings = await userData.getSettings(req);
        const { id, lan, author } = parseEdition(getPrimaryEdition(settings) || DEFAULT_TRANSLATION);
        const [surah, translationJson] = await Promise.all([
            cachedJsonOrNull(`https://quranapi.pages.dev/api/${surahNo}.json`),
            cachedJson(`https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/editions/${id}/${surahNo}.json`).catch(() => null)
        ]);
        if (!surah) return res.status(503).json({ error: "surah-unavailable" });
        const arabic = (surah.arabic1 && surah.arabic1[ayahNo - 1]) || "";
        if (!arabic) return res.status(404).json({ error: "not-found" });
        res.set("Cache-Control", "private, max-age=3600");
        res.json({
            surahNo,
            ayahNo,
            surahName: surah.surahName || "",
            arabicText: arabic,
            translationText: (translationJson && translationJson.chapter && translationJson.chapter[ayahNo - 1]?.text) || "",
            translationLabel: translationJson ? `${lan} - ${author}` : "",
            // The reader's own Arabic font, as on the surah page.
            favoriteFont: settings.favoriteFont || "QPC-Hafs"
        });
    } catch (err) {
        console.error("api/quran/ayah:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// One surah: Arabic plus the reader's chosen translations. This is the payload
// the reader page renders from, so it carries no HTML.
// The reader's own part of a surah, for a surah whose text is already on the
// phone (Settings > Downloads). It records the visit and answers with what the
// phone cannot know - favourites, where the reader stopped, which
// translations they show - without fetching any text, so a downloaded surah
// costs the server one small read instead of several fetches.
app.get("/api/quran/surah/:surahNo/state", async function(req, res){
    const surahNo = parseInt(req.params.surahNo, 10);
    if (!Number.isInteger(surahNo) || surahNo < 1 || surahNo > 114) {
        return res.status(400).json({ error: "invalid-surah" });
    }
    try {
        const settings = await userData.getSettings(req);
        const ordered = [...new Set([getPrimaryEdition(settings), ...getFavoriteEditions(settings)].filter(Boolean))];
        await userData.recordSurahRead(req, surahNo).catch((err) => console.error("api/quran/surah/state: read -", err.message));
        const lastRead = await userData.getLastReadForSurah(req, surahNo).catch(() => null);
        const primary = getPrimaryEdition(settings);
        const parsed = primary ? parseEdition(primary) : null;
        res.json({
            editionIds: ordered.map((combined) => String(combined).split(":")[0]).filter(Boolean),
            primaryTranslationId: parsed ? parsed.id : null,
            favoriteFont: settings.favoriteFont || "QPC-Hafs",
            favouriteKeys: Array.from(favourites.keysFor(req)),
            isLoggedIn: Boolean(req.isAuthenticated && req.isAuthenticated()),
            lastRead
        });
    } catch (err) {
        console.error("api/quran/surah/state:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// ---- Downloads for offline reading: the fallback route ----
//
// The app downloads the Qur'an and translations straight from their
// publishers. These answer with the same files from the server's own copy,
// for a phone whose network cannot reach a publisher directly. They are
// immutable texts, so browsers and Vercel may keep them for a day.
const OFFLINE_CACHE = "public, max-age=86400, s-maxage=86400";

app.get("/api/offline/quran/index", async function(req, res){
    const index = await cachedJsonOrNull("https://quranapi.pages.dev/api/surah.json");
    if (!index) return res.status(503).json({ error: "unavailable" });
    res.set("Cache-Control", OFFLINE_CACHE).json(index);
});

app.get("/api/offline/quran/:surahNo", async function(req, res){
    const surahNo = parseInt(req.params.surahNo, 10);
    if (!Number.isInteger(surahNo) || surahNo < 1 || surahNo > 114) {
        return res.status(400).json({ error: "invalid-surah" });
    }
    const surah = await cachedJsonOrNull(`https://quranapi.pages.dev/api/${surahNo}.json`);
    if (!surah) return res.status(503).json({ error: "unavailable" });
    res.set("Cache-Control", OFFLINE_CACHE).json(surah);
});

app.get("/api/offline/edition/:editionId", async function(req, res){
    const id = String(req.params.editionId || "");
    if (!/^[a-z0-9-]{3,60}$/i.test(id)) return res.status(400).json({ error: "invalid-edition" });
    const edition = await cachedJsonOrNull(`https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/editions/${id}.min.json`);
    if (!edition || !Array.isArray(edition.quran)) return res.status(404).json({ error: "unknown-edition" });
    res.set("Cache-Control", OFFLINE_CACHE).json(edition);
});

// A surah's Arabic alone, for the page-by-page reader (/quran/page/:n), which
// lays several surahs' ayahs out as one mushaf page. Unlike the route below it
// reads no settings, loads no translations and does not count as opening the
// surah: turning a page must not move "last read".
app.get("/api/quran/arabic/:surahNo", async function(req, res){
    const surahNo = parseInt(req.params.surahNo, 10);
    if (!Number.isInteger(surahNo) || surahNo < 1 || surahNo > 114) {
        return res.status(400).json({ error: "invalid-surah" });
    }
    const surah = await cachedJsonOrNull(`https://quranapi.pages.dev/api/${surahNo}.json`);
    if (!surah || !Array.isArray(surah.arabic1)) return res.status(503).json({ error: "surah-unavailable" });
    res.json({
        surahNo,
        surahName: surah.surahName,
        surahNameArabic: surah.surahNameArabic || "",
        totalAyah: surah.totalAyah,
        arabic: surah.arabic1
    });
});

app.get("/api/quran/surah/:surahNo", async function(req, res){
    const surahNo = parseInt(req.params.surahNo, 10);
    if (!Number.isInteger(surahNo) || surahNo < 1 || surahNo > 114) {
        return res.status(400).json({ error: "invalid-surah" });
    }

    const settings = await userData.getSettings(req);
    const [surah, surahIndex] = await Promise.all([
        cachedJsonOrNull(`https://quranapi.pages.dev/api/${surahNo}.json`),
        // Neighbours carry names so the reader can offer a useful prev/next
        // instead of a bare number. The index is already cached for /quran.
        cachedJsonOrNull(`https://quranapi.pages.dev/api/surah.json`)
    ]);
    if (!surah) return res.status(503).json({ error: "surah-unavailable" });

    const neighbour = (n) => {
        const meta = Array.isArray(surahIndex) ? surahIndex[n - 1] : null;
        return {
            surahNo: n,
            surahName: (meta && meta.surahName) || `Surah ${n}`,
            surahNameArabic: (meta && meta.surahNameArabic) || ""
        };
    };

    const favoriteEdition = getFavoriteEditions(settings);
    // Translation order everywhere: the primary translation first, then the
    // reader's own added editions in the order they were added. The primary
    // usually already sits among the favourites, so dedupe instead of showing
    // the same edition twice.
    const orderedEditions = [
        ...new Set([getPrimaryEdition(settings), ...favoriteEdition].filter(Boolean))
    ];

    // Parallel, and each failure isolated: one missing edition should not blank
    // the whole reader. Slots are pre-sized and filled by index, because pushing
    // on promise resolution made the array order depend on which upstream
    // edition answered first - the reader could see translations shuffled for
    // the same settings.
    const slots = orderedEditions.map(() => null);
    await Promise.all(orderedEditions.map(async (combined, index) => {
        const parts = combined.split(':');
        const id = parts[0];
        const language = parts[1] || '';
        const author = parts[2] || id;
        try {
            const data = await cachedJson(`https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/editions/${id}/${surahNo}.json`);
            if (data && Array.isArray(data.chapter)) {
                slots[index] = { id, label: `${language} - ${displayAuthor(author)}`, texts: data.chapter.map((c) => c.text) };
            }
        } catch (err) {
            console.error(`api/quran/surah: edition ${id} -`, err.message);
        }
    }));
    const translations = slots.filter(Boolean);

    // Opening a surah is what "last read" means. This used to only happen when
    // the player saved progress, so reading on the page left the Quran home
    // stuck on an older surah. Failure here must not cost the reader the page.
    try {
        await userData.recordSurahRead(req, surahNo);
    } catch (err) {
        console.error("api/quran/surah: last read -", err.message);
    }

    // The verse this surah was left on, so the client can reopen the surah
    // there instead of at ayah 1. Null until they use the single-ayah view;
    // the surah itself is already recorded above either way.
    const lastRead = await userData.getLastReadForSurah(req, surahNo).catch((err) => {
        console.error("api/quran/surah: last read ayah -", err.message);
        return null;
    });

    res.json({
        surahNo,
        surahName: surah.surahName,
        surahNameArabic: surah.surahNameArabic || "",
        surahNameTranslation: surah.surahNameTranslation || "",
        revelationPlace: surah.revelationPlace || "",
        totalAyah: surah.totalAyah,
        arabic: surah.arabic1 || [],
        translations,
        primaryTranslationId: (() => {
            const primary = getPrimaryEdition(settings);
            const parsed = primary ? parseEdition(primary) : null;
            return parsed ? parsed.id : null;
        })(),
        favoriteFont: settings.favoriteFont || 'QPC-Hafs',
        favouriteKeys: Array.from(favourites.keysFor(req)),
        isLoggedIn: Boolean(req.isAuthenticated && req.isAuthenticated()),
        lastRead,
        previousSurah: surahNo > 1 ? neighbour(surahNo - 1) : null,
        nextSurah: surahNo < 114 ? neighbour(surahNo + 1) : null
    });
});

// The reader's exact position, written as the ayah changes in the single-ayah
// view. Guests are allowed on purpose: the signed cookie stores the same
// position, so a signed-out reader still resumes where they left off.
app.post("/api/quran/last-read", async function(req, res){
    try {
        const result = await userData.recordAyahRead(req, {
            surahNo: req.body.surahNo,
            ayahNo: req.body.ayahNo
        });
        if (result.error) return res.status(400).json({ error: result.error });
        res.json(result);
    } catch (err) {
        console.error("api/quran/last-read:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.get("/api/quran/reciters", async function(req, res){
    const surah = await cachedJsonOrNull(`https://quranapi.pages.dev/api/1.json`);
    if (!surah || !surah.audio) return res.status(503).json({ error: "reciters-unavailable" });
    res.json({
        reciters: Object.entries(surah.audio).map(([id, a]) => ({ id: String(id), name: a.reciter }))
    });
});

// The reader chose an app language: the main translation follows it (see
// services/languageEditions.js). Called from Settings > Language, where the
// language's edition is added and made primary and nothing else is touched,
// and from the first-time setup (`fresh`), where a reader who has never
// changed their editions ends up with just that one. Guests have settings
// too, so this is not limited to accounts.
app.post("/api/quran/translation-language", async function(req, res){
    try {
        const body = req.body || {};
        const settings = await userData.getSettings(req);
        const next = languageEditions.chosen({
            current: getFavoriteEditions(settings),
            language: String(body.language || ""),
            fresh: body.fresh === true,
            defaultEdition: DEFAULT_TRANSLATION
        });
        if (!next) return res.status(400).json({ error: "unknown-language" });

        await userData.updateSettings(req, next);
        res.json({ ok: true, ...next });
    } catch (err) {
        console.error("api/quran/translation-language:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/quran/reciter", async function(req, res){
    const reciter = String(req.body.reciter || "");
    // Rejected here rather than persisted: an unknown id would silently break
    // playback later, with the user having no way to tell why.
    const surah = await cachedJsonOrNull(`https://quranapi.pages.dev/api/1.json`).catch(() => null);
    if (!surah || !surah.audio || !surah.audio[reciter]) {
        return res.status(400).json({ error: "invalid-reciter" });
    }
    try {
        await userData.updateSettings(req, { favoriteReciter: reciter });
        res.json({ ok: true });
    } catch (err) {
        console.error("api/quran/reciter:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Where the SPA should send a signed-out visitor when they tap a heart.
app.get("/api/session", function(req, res){
    res.json({
        isLoggedIn: Boolean(req.isAuthenticated && req.isAuthenticated()),
        username: (req.isAuthenticated && req.isAuthenticated() && req.user.username) || null
    });
});

// Everything the shell needs to render correctly on the first frame.
//
// The EJS app resolved the theme server-side and inlined it into <head>, so a
// dark-mode reader got a dark page immediately. The SPA boot only asked for
// /api/session, and the theme was applied by SettingsPage - which meant a fresh
// tab painted light and stayed light until the reader opened Settings. The
// "Default Home Page" setting was in the same state: / was hard-wired to the
// Quran page, so choosing anything else in Settings changed nothing.
//
// Deliberately small: no upstream catalogues, no reciters, no editions. That is
// /api/settings. This has to stay cheap enough to block the first paint on, so
// it only reads settings that are already in memory (req.user for a signed-in
// visitor, the signed guest cookie otherwise).
//
// no-store on purpose: the payload carries the session identity. A cached copy
// would show one account's name and theme to the next person on a shared
// browser. The theme is cached separately in localStorage, for paint only.
app.get("/api/app/meta", async function(req, res){
    const isLoggedIn = Boolean(req.isAuthenticated && req.isAuthenticated());

    let settings = {};
    try {
        settings = await userData.getSettings(req);
    } catch (err) {
        // A boot endpoint must not take the shell down with it. Defaults are a
        // better outcome than an error page; Settings will show the real values
        // when it loads.
        console.error("api/app/meta:", err.message);
    }

    // Resolve once. Quran is the safe default now that Salah requires an
    // account: a guest who lands in the app should reach something they can
    // actually use. Signed-in users still get whatever they configured.
    const defaultHome = settings.defaultHome || "quran";

    // Activity tracking for the admin report. The condition keeps this off the
    // write path on every navigation: a boot within five minutes of the last
    // one is already represented in lastSeenAt. Fire-and-forget - a boot must
    // not fail or slow down because a statistics write did.
    //
    // Which of the two it was opened in, the Android app or a browser, is kept
    // beside it. The app says so itself (X-Hasanath-Client); a request without
    // the header is an older copy of the site, which could only be a browser.
    const userId = isLoggedIn && req.user ? req.user._id : null;
    if (userId) {
        const staleBefore = new Date(Date.now() - 5 * 60 * 1000);
        const seenIn = String(req.get("x-hasanath-client") || "").toLowerCase() === "android"
            ? "lastSeenAndroidAt"
            : "lastSeenWebAt";
        const now = new Date();
        User.updateOne(
            {
                _id: userId,
                $or: [
                    { [seenIn]: null },
                    { [seenIn]: { $lt: staleBefore } }
                ]
            },
            { $set: { lastSeenAt: now, [seenIn]: now } }
        ).catch((err) => console.error("api/app/meta lastSeen:", err.message));
    }

    // The sticky bar and the next unacknowledged one-time popup travel with the
    // boot payload so the shell can paint them without a second round trip.
    let banners = { sticky: [], otb: null };
    try {
        banners = await bannersService.deliverFor(isLoggedIn ? req.user : null);
    } catch (err) {
        console.error("api/app/meta banners:", err.message);
    }

    res.set("Cache-Control", "no-store");
    res.json({
        session: {
            isLoggedIn,
            // The account's id. The Android app files the data it keeps on the
            // phone under it, so two accounts on one phone never mix and a
            // changed username does not orphan anything.
            id: isLoggedIn && req.user ? String(req.user._id) : null,
            // True until the account has been through the first-time welcome
            // (components/Welcome.jsx). Never for a guest.
            welcome: Boolean(isLoggedIn && req.user && !req.user.welcomedAt),
            username: (isLoggedIn && req.user.username) || null,
            // The friendly name shown in the chrome and account menu. Resolved
            // server-side so a browser never has to choose between name,
            // username and email, and so admin ${user} previews match delivery.
            displayName: isLoggedIn ? displayName.displayNameFor(req.user) : null,
            // Carried on the boot payload so the navbar can paint the real
            // photo immediately, without waiting for the account page.
            avatarUrl: (isLoggedIn && req.user.avatarUrl) || null,
            // The portal is offered only to administrators: the addresses in
            // ADMIN_EMAILS plus accounts granted the flag from the Users tab.
            // The server checks every admin route again; this flag only decides
            // whether the link is worth rendering.
            isAdmin: isLoggedIn ? postModeration.isAdmin(req.user) : false
        },
        // "system" follows the device's own light or dark setting; the page
        // resolves it (frontend/src/services/theme.js).
        theme: ["dark", "system"].includes(settings.theme) ? settings.theme : "light",
        // Accent palette id. The shell writes it to <html data-accent>; an
        // unknown/absent value is the stylesheet's default teal.
        accent: settings.accent || "green",
        // The frosted glass look, on or off. The shell writes it to
        // <html data-glass>; absent or false is the app's usual solid look.
        glass: settings.glass === true,
        defaultHome,
        homePath: HOME_PATHS[defaultHome] || "/quran",
        // The phone footer's order; empty means the app's own.
        footerOrder: Array.isArray(settings.footerOrder) ? settings.footerOrder.map(String) : [],
        // "male" or "female" once the person has said; empty until then. The
        // Salah tracker offers "Excused" to the sisters.
        gender: ["male", "female"].includes(settings.gender) ? settings.gender : "",
        // Interface typography, mirrored into localStorage by the shell so the
        // next first paint replays it before the bundles arrive (same trick as
        // the theme above).
        appFont: settings.appFont || "default",
        appFontSize: Number.isFinite(Number(settings.appFontSize)) ? Number(settings.appFontSize) : 100,
        quranFontSize: Number.isFinite(Number(settings.quranFontSize)) ? Number(settings.quranFontSize) : 100,
        translationFontSize: Number.isFinite(Number(settings.translationFontSize)) ? Number(settings.translationFontSize) : 100,
        // The reader's translations ("id:language:author"), primary first; the
        // default one for a guest. The Android app keeps these on the phone
        // with the Arabic text, without being asked (services/offline/auto.js).
        quranEditions: [...new Set([getPrimaryEdition(settings), ...getFavoriteEditions(settings)].filter(Boolean))].slice(0, 6),
        banners
    });
});

// Position persistence for the React player. Separate from /update-audio-time
// because that one redirects (it is form-driven, from the EJS pages) while the
// SPA needs JSON.
app.post("/api/quran/progress", async function(req, res){
    const surahNo = parseInt(req.body.surahNo, 10);
    if (!Number.isInteger(surahNo) || surahNo < 1 || surahNo > 114) {
        return res.status(400).json({ error: "invalid-surah" });
    }
    const time = Number(req.body.time);
    if (!isFinite(time) || time < 0) return res.status(400).json({ error: "invalid-time" });

    try {
        await userData.recordAudioProgress(req, {
            surahNo,
            surahName: String(req.body.surahName || ""),
            time
        });
        res.json({ ok: true });
    } catch (err) {
        console.error("api/quran/progress:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Restore the saved position on first load, so a page refresh resumes the
// recitation rather than starting over.
// Closing the player must survive a page load. Without this the bar could only
// be dismissed for the current session: close() cleared React state, but the
// `pause()` it performs fired the handler that saves the position, so the track
// was written straight back and restored on the next visit.
//
// DELETE, because it removes a resource. An empty POST would have been easier
// to write and wrong: the endpoint it sits beside already uses POST to SAVE
// progress, so a POST with no body reads as a malformed save rather than a
// deliberate clear.
app.delete("/api/quran/progress", async function(req, res){
    try {
        await userData.clearAudioProgress(req);
        res.json({ ok: true });
    } catch (err) {
        console.error("api/quran/progress (clear):", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.get("/api/quran/progress", async function(req, res){
    const settings = await userData.getSettings(req);
    const progress = settings.audioProgress;
    if (!progress || !progress.surahNo) return res.json({ track: null });

    const surah = await cachedJsonOrNull(`https://quranapi.pages.dev/api/${progress.surahNo}.json`).catch(() => null);
    const reciterId = String(settings.favoriteReciter || "1");
    const track = surah && surah.audio ? (surah.audio[reciterId] || surah.audio[1]) : null;
    if (!track) return res.json({ track: null });

    res.json({
        track: {
            url: track.originalUrl,
            surahNo: Number(progress.surahNo),
            surahName: progress.surahName || surah.surahName,
            reciterName: track.reciter,
            // Carried for the same reason as /api/quran/audio's reciterId: the
            // player's skip buttons resolve the next surah through this id.
            // Without it a restored track skipped with reciter 1 (Mishary),
            // silently overriding the user's saved reciter after any reload.
            reciterId: surah.audio[reciterId] ? reciterId : "1",
            startAt: Number(progress.time) || 0
        }
    });
});

// ============================================================================
// JSON API for challenges, salah and posts - the React equivalents of the
// EJS routes above. Same services, same validation, different serialiser.
// ============================================================================

// ---- Challenges, charity, salah log, stats ----
//
// These routes are in api/routes/privateData.js, because the Android app runs
// the same functions on the phone. They are registered here, at the place they
// have always had among the routes.
const privateData = require("./routes/privateData.js");
const privateDataDeps = {
    requireLogin, userData, limits, salahModel, statsService, challengeDays,
    notifyStreakUpdate,
    // Whether one of today's fard prayers has begun at the saved place, for the
    // salah log. Answered from the same times /api/salah-timings shows, so the
    // tracker and the route cannot disagree about when a prayer opens.
    async salahStarted(req, date, name) {
        const key = salahModel.fardKey(name);
        // A custom salah (Tahajjud, Witr) has no timetable we can trust, and an
        // older day is a record rather than a clock.
        if (!key || date !== req.today) return null;
        const started = await prayerTimes.fardStartState(await userData.getSettings(req), date);
        return started && started[key] === false ? false : null;
    },
    // Event-driven: this request is the trigger, so no scheduler is
    // involved. Restored verbatim from the EJS /salah route - the API port
    // dropped it, so the Salah Tracker module was savable from the settings
    // panel, appeared enabled, and was never delivered by anything. Nothing
    // else in the codebase can fire it: it is not in SCHEDULED_KEYS (only
    // ayahOfTheDay and salahTimings run on a clock) and buildSalahLogMessage
    // was otherwise reachable solely from buildModulePreview, the manual
    // "Send now" preview.
    //
    // The ISO key, not a locale label: the log stores YYYY-MM-DD and
    // buildSalahLogMessage looks the day up by it, so the two must match.
    async afterSalahLogged(req, date) {
        if (botIsConfigured() && req.isAuthenticated && notify.wantsEvent(req.user, "salahTracker")) {
            await notify.safeDeliver(req.user, notify.buildSalahLogMessage(req.user, date));
        }
    }
};
const { salahCustomisation } = privateData.register(app, privateDataDeps);

// The cloud copy of that data, for a phone that keeps its own.
require("./routes/privateSync.js").register(app, { requireLogin, limits });

// ---- Posts ----

// ---- Post paging -----------------------------------------------------------
//
// Lists of posts are read a page at a time: the newest POSTS_PAGE_SIZE first,
// then "older than the last one shown". The cursor is the last post's _id
// rather than a page number, so a post published while someone is reading
// never pushes an already-seen post onto the next page.
const POSTS_PAGE_SIZE = 12;
const POSTS_PAGE_MAX = 30;

function postPageOf(req) {
    const asked = parseInt(req.query.limit, 10);
    const limit = Math.min(POSTS_PAGE_MAX, Math.max(1, Number.isFinite(asked) ? asked : POSTS_PAGE_SIZE));
    const before = String(req.query.before || "");
    return { limit, before: mongoose.Types.ObjectId.isValid(before) ? new mongoose.Types.ObjectId(before) : null };
}

// Reads one page for `filter` (newest first) and says whether more remain.
// One extra row is fetched to answer "is there more?" without a count query.
async function readPostPage(filter, page, populate) {
    const query = { ...filter };
    if (page.before) query._id = { $lt: page.before };
    // lean(): plain objects straight from the driver. presentPost only reads
    // fields, so building full Mongoose documents for every row is wasted work.
    const rows = await Posts.find(query)
        .sort({ _id: -1 })
        .limit(page.limit + 1)
        .populate("author", populate)
        .lean();
    const hasMore = rows.length > page.limit;
    const items = hasMore ? rows.slice(0, page.limit) : rows;
    return {
        items,
        hasMore,
        nextCursor: hasMore && items.length ? String(items[items.length - 1]._id) : null
    };
}

// GET /api/posts?limit=12&before=<post id>&liked=1
// `liked=1` narrows the feed to posts the signed-in viewer has liked, so the
// Liked filter pages on the server too instead of filtering one page of the feed.
app.get("/api/posts", async function(req, res){
    try {
        const viewer = req.isAuthenticated() ? req.user : null;
        const page = postPageOf(req);
        const visible = postModeration.visibleFilter(viewer);
        const likedOnly = Boolean(viewer && req.query.liked === "1");
        // Posts by the viewer's friends (and the viewer's own).
        const friendsOnly = Boolean(viewer && req.query.friends === "1");
        let filter = likedOnly ? { ...visible, likedBy: viewer._id } : visible;
        if (friendsOnly) {
            const ids = await friendsService.friendIds(viewer._id);
            filter = { $and: [visible, { author: { $in: [...ids, viewer._id] } }] };
        }

        // Everything this page needs is asked for at the same moment, so the
        // request waits for the slowest answer rather than the sum of them:
        // the page of posts, and (first page, signed-in only) the Liked count.
        const wantsLikedCount = Boolean(viewer && !page.before);
        const [result, likedCount] = await Promise.all([
            readPostPage(filter, page, "name username avatarUrl"),
            wantsLikedCount ? Posts.countDocuments({ ...visible, likedBy: viewer._id }) : null,
            postModeration.releaseLegacyHolds()
        ]);

        const payload = {
            posts: result.items.map((entry) => presentPost(entry, req)),
            permalinkBase: originOf(req),
            hasMore: result.hasMore,
            nextCursor: result.nextCursor
        };
        if (wantsLikedCount) payload.likedCount = likedCount;
        // Tells the page whether to offer "Add Post" yet: null when the viewer
        // may post now, otherwise the moment a new account's first day ends.
        if (viewer && !page.before) {
            const [waits, perHour, perDay] = await Promise.all([
                limits.postingWaits(), limits.get("postsPerUserPerHour"), limits.get("postsPerDayApp")
            ]);
            const allowedAt = postModeration.canPostAt(viewer, waits.newAccountMs);
            payload.canPostAt = allowedAt ? allowedAt.toISOString() : null;
            // Posting switched off on the Limits page (a cap of 0). Admins still post.
            payload.postingClosed = !postModeration.isAdmin(viewer) && (perHour === 0 || perDay === 0);
        }
        res.json(payload);
    } catch (err) {
        console.error("api/posts:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Whether this account may post right now, in the order that wastes least:
// admins are never limited; a new account waits out its first hours; then the
// checks from the Limits page (posting closed, the app-wide daily cap, the gap
// since this person's last post). Runs before the hourly rate limiter, so being
// told "not yet" does not also use up a posting allowance.
async function requireCanPost(req, res, next) {
    try {
        if (postModeration.isAdmin(req.user)) return next();

        const waits = await limits.postingWaits();
        const allowedAt = postModeration.canPostAt(req.user, waits.newAccountMs);
        if (allowedAt) {
            return res.status(403).json({ error: "account-too-new", allowedAt: allowedAt.toISOString() });
        }

        const refusal = await limits.checkPostAllowed(req.user._id);
        if (refusal) return res.status(refusal.status).json(refusal.body);
        next();
    } catch (err) {
        console.error("post limits:", err.message);
        res.status(500).json({ error: "failed" });
    }
}

app.post("/api/posts", requireLogin, requireCanPost, postAccountLimiter, async function(req, res){
    let date = new Date(req.body.date);
    if (isNaN(date.getTime())) date = new Date();
    const formattedDate = date.toLocaleDateString("en-US", {
        weekday: "long", month: "short", day: "2-digit", year: "numeric"
    });

    const isVideo = Boolean(req.body.isVideo);
    // A video needs a link the app can play (YouTube, Instagram, Facebook);
    // a post needs words or a photo.
    const parts = postPartsFrom(req.body, req.user._id, { isVideo });
    if (parts.error) return res.status(400).json({ error: parts.error });
    // Friends tagged with @username (only friends can be tagged).
    const tagged = await postActivity.mentionedFriends(req.user, parts.content).catch(() => []);

    try {
        const post = await Posts.create({
            postedDate: formattedDate,
            author: req.user._id,
            // Snapshot for the case where the account is later deleted. Live
            // posts render the populated author's current name instead.
            authorName: displayName.displayNameFor(req.user),
            content: parts.content,
            reference: parts.reference,
            isVideo,
            video: parts.video,
            images: parts.images,
            mentions: tagged.map((p) => p._id),
            mentionNames: tagged.map((p) => p.username),
            status: "published"
        });

        // Announce after the write resolves, and never let a broadcast failure
        // undo a post the user already successfully created. Only accounts old
        // enough (a week by default, set on the Limits page) reach every
        // subscriber; a younger account's post is in the feed but is not pushed
        // to people's phones.
        const waits = await limits.postingWaits();
        const established = postModeration.mayBroadcast(req.user, waits.broadcastMs);
        if (established) {
            broadcastNewPost(post).catch((err) => console.error("notify: new post -", err.message));
        }

        // The notifications inside the app (and so on people's phones): to
        // everyone who has not narrowed or turned them off, or, from a younger
        // account, to its friends only. Waited for, because the server may be
        // paused the moment the answer is sent; a failure costs the post
        // nothing.
        try {
            await postNotifications.announce(post, req.user, { toEveryone: established });
        } catch (err) {
            console.error("notify: new post rows -", err.message);
        }

        try {
            await postActivity.notifyMentions({ people: tagged, writer: req.user, post });
        } catch (err) {
            console.error("notify: post mentions -", err.message);
        }

        res.status(201).json({ post: presentPost(post, req) });
    } catch (err) {
        console.error("api/posts POST:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.get("/api/posts/:id", async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    try {
        const post = await Posts.findById(req.params.id).populate("author", "username name avatarUrl");
        const viewer = req.isAuthenticated() ? req.user : null;
        // A pending post is a 404 to everyone but its author (and admins), the
        // same answer as an id that does not exist. A blocked author's post is
        // hidden the same way.
        if (!post || !postModeration.canView(post, viewer)) {
            return res.status(404).json({ error: "not-found" });
        }
        res.json({ post: presentPost(post, req), permalinkBase: originOf(req) });
    } catch (err) {
        console.error("api/posts/:id:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Likes are account-only, matching the ayah favourites. The body carries no
// user id: it comes from the session, so one person cannot like as another.
app.post("/api/posts/:id/like", requireLogin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    try {
        const post = await Posts.findById(req.params.id);
        if (!post || !postModeration.canView(post, req.user)) {
            return res.status(404).json({ error: "not-found" });
        }

        post.likedBy = post.likedBy || [];
        const userId = String(req.user._id);
        const index = post.likedBy.findIndex((id) => String(id) === userId);
        const liked = index === -1;
        if (liked) post.likedBy.push(req.user._id);
        else post.likedBy.splice(index, 1);
        await post.save();
        if (liked) {
            try { await postActivity.notifyLike(post, req.user); } catch (err) { console.error("notify: like -", err.message); }
        }

        res.json({ ok: true, liked, likeCount: post.likedBy.length });
    } catch (err) {
        console.error("api/posts/:id/like:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Who liked a post, friends first, for signed-in readers who can see it.
app.get("/api/posts/:id/likes", requireLogin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    try {
        const post = await Posts.findById(req.params.id).select("likedBy status author authorSuspended").lean();
        if (!post || !postModeration.canView(post, req.user)) return res.status(404).json({ error: "not-found" });
        const ids = (post.likedBy || []).slice(-500);
        const [people, mine] = await Promise.all([
            User.find({ _id: { $in: ids }, suspended: { $ne: true } }).select("username name avatarUrl").lean(),
            friendsService.friendIds(req.user._id)
        ]);
        const friendSet = new Set(mine.map(String));
        // Newest like first within each group.
        const order = new Map(ids.map((id, index) => [String(id), index]));
        const list = people
            .map((user) => ({ ...friendsService.publicSummary(user), isFriend: friendSet.has(String(user._id)), isMe: String(user._id) === String(req.user._id) }))
            .sort((a, b) => (Number(b.isFriend) - Number(a.isFriend)) || (order.get(b.id) - order.get(a.id)));
        res.json({ likes: list, total: (post.likedBy || []).length });
    } catch (err) {
        console.error("api/posts/:id/likes:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// A photo for a post, uploaded before the post is sent. The browser has
// scaled it down (about 1600px); the 4 MB ceiling is Vercel's own.
app.post("/api/posts/images", requireLogin, requireCanPost, avatarUpload.singleAvatar, async function(req, res){
    if (!avatarStore.isConfigured()) return res.status(503).json({ error: "storage-not-configured" });
    if (!req.file) return res.status(400).json({ error: "no-file" });
    try {
        const uploaded = await avatarStore.uploadPostImage({ buffer: req.file.buffer, mimetype: req.file.mimetype, userId: req.user._id });
        if (uploaded.error) {
            const status = uploaded.error === "invalid-type" ? 400 : uploaded.error === "storage-not-configured" ? 503 : 502;
            return res.status(status).json({ error: uploaded.error });
        }
        const size = (value) => Math.min(Math.max(Math.round(Number(value) || 0), 0), 10000);
        res.status(201).json({ image: { url: uploaded.url, width: size(req.body.width), height: size(req.body.height) } });
    } catch (err) {
        console.error("api/posts/images:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// ---- Comments ---------------------------------------------------------------
//
// Any signed-in reader may comment on a post they can see. A comment can be
// deleted by whoever wrote it, by the post's author and by admins. Three
// distinct reports hide a comment until an admin looks at it (Admin >
// Moderation); its writer still sees it, marked as hidden.

const COMMENT_HIDE_AT = 3;
const COMMENT_PAGE = 200;

function presentComment(comment, viewer, post) {
    const author = comment.author && comment.author.username ? comment.author : null;
    const viewerId = viewer ? String(viewer._id) : "";
    const mine = Boolean(viewerId && author && String(author._id) === viewerId);
    return {
        id: String(comment._id),
        content: comment.content,
        mentionNames: comment.mentionNames || [],
        createdAt: comment.createdAt,
        author: author ? { id: String(author._id), username: author.username, name: author.name || "", avatarUrl: author.avatarUrl || "" } : null,
        hidden: comment.status === "hidden",
        mine,
        canDelete: Boolean(viewer && (mine || String(post.author) === viewerId || postModeration.isAdmin(viewer)))
    };
}

async function visiblePost(req, res) {
    if (!mongoose.isValidObjectId(req.params.id)) { res.status(404).json({ error: "not-found" }); return null; }
    const viewer = req.isAuthenticated() ? req.user : null;
    const post = await Posts.findById(req.params.id);
    if (!post || !postModeration.canView(post, viewer)) { res.status(404).json({ error: "not-found" }); return null; }
    return post;
}

app.get("/api/posts/:id/comments", async function(req, res){
    try {
        const post = await visiblePost(req, res);
        if (!post) return;
        const viewer = req.isAuthenticated() ? req.user : null;
        const shown = viewer
            ? { $or: [{ status: "published" }, { author: viewer._id }] }
            : { status: "published" };
        const rows = await PostComment.find({ post: post._id, ...shown })
            .sort({ createdAt: -1 })
            .limit(COMMENT_PAGE)
            .populate("author", "username name avatarUrl suspended")
            .lean();
        const comments = rows
            .filter((row) => row.author && !row.author.suspended)
            .reverse()
            .map((row) => presentComment(row, viewer, post));
        res.json({ comments, commentCount: post.commentCount || 0 });
    } catch (err) {
        console.error("api/posts/:id/comments:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/posts/:id/comments", requireLogin, async function(req, res){
    try {
        const post = await visiblePost(req, res);
        if (!post) return;
        if (post.status !== "published" && post.status) return res.status(403).json({ error: "forbidden" });
        const content = String(req.body.content || "").trim();
        if (!content) return res.status(400).json({ error: "empty-comment" });
        if (content.length > 1000) return res.status(400).json({ error: "too-long" });
        // A burst of comments from one account in a short time is refused.
        const recent = await PostComment.countDocuments({ author: req.user._id, createdAt: { $gt: new Date(Date.now() - 60 * 1000) } });
        if (recent >= 6 && !postModeration.isAdmin(req.user)) return res.status(429).json({ error: "rate-limited", retryAfter: 60 });

        const tagged = await postActivity.mentionedFriends(req.user, content).catch(() => []);
        const comment = await PostComment.create({
            post: post._id,
            author: req.user._id,
            content,
            mentions: tagged.map((p) => p._id),
            mentionNames: tagged.map((p) => p.username)
        });
        await Posts.updateOne({ _id: post._id }, { $inc: { commentCount: 1 } });
        try {
            await postActivity.notifyComment(post, comment, req.user);
            await postActivity.notifyMentions({ people: tagged, writer: req.user, post, comment });
        } catch (err) {
            console.error("notify: comment -", err.message);
        }
        const populated = await comment.populate("author", "username name avatarUrl");
        res.status(201).json({ comment: presentComment(populated, req.user, post), commentCount: (post.commentCount || 0) + 1 });
    } catch (err) {
        console.error("api/posts/:id/comments POST:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.delete("/api/comments/:id", requireLogin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    try {
        const comment = await PostComment.findById(req.params.id);
        if (!comment) return res.status(404).json({ error: "not-found" });
        const post = await Posts.findById(comment.post).select("author commentCount");
        const me = String(req.user._id);
        const allowed = String(comment.author) === me || (post && String(post.author) === me) || postModeration.isAdmin(req.user);
        if (!allowed) return res.status(403).json({ error: "forbidden" });
        await comment.deleteOne();
        if (post && comment.status === "published") await Posts.updateOne({ _id: post._id, commentCount: { $gt: 0 } }, { $inc: { commentCount: -1 } });
        await postActivity.retract({ commentId: comment._id });
        res.json({ ok: true });
    } catch (err) {
        console.error("api/comments/:id DELETE:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/comments/:id/report", requireLogin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    const reason = String(req.body.reason || "other");
    if (!["spam", "harassment", "misinformation", "other"].includes(reason)) return res.status(400).json({ error: "invalid-reason" });
    try {
        const comment = await PostComment.findById(req.params.id);
        if (!comment || comment.status !== "published") return res.status(404).json({ error: "not-found" });
        if (String(comment.author) === String(req.user._id)) return res.status(400).json({ error: "own-comment" });
        if (!(comment.reports || []).some((r) => String(r.reporter) === String(req.user._id))) {
            comment.reports.push({ reporter: req.user._id, reason });
        }
        let hidden = false;
        if (comment.reports.length >= COMMENT_HIDE_AT && !comment.reviewedAt) {
            comment.status = "hidden";
            hidden = true;
            await Posts.updateOne({ _id: comment.post, commentCount: { $gt: 0 } }, { $inc: { commentCount: -1 } });
        }
        await comment.save();
        res.json({ ok: true, hidden });
    } catch (err) {
        console.error("api/comments/:id/report:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Take yourself off a post you were tagged in.
app.delete("/api/posts/:id/mention", requireLogin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    try {
        const post = await Posts.findById(req.params.id).select("mentions mentionNames");
        if (!post) return res.status(404).json({ error: "not-found" });
        const me = String(req.user._id);
        const at = (post.mentions || []).findIndex((id) => String(id) === me);
        if (at >= 0) {
            post.mentions.splice(at, 1);
            post.mentionNames = (post.mentionNames || []).filter((name) => name !== req.user.username);
            await post.save();
        }
        res.json({ ok: true, mentionNames: post.mentionNames || [] });
    } catch (err) {
        console.error("api/posts/:id/mention:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Admin: reported comments, to restore (keep) or remove.
app.post("/api/admin/comments/:id/:action", requireLogin, requireAdmin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    const action = req.params.action;
    if (!["keep", "remove"].includes(action)) return res.status(404).json({ error: "not-found" });
    try {
        const comment = await PostComment.findById(req.params.id);
        if (!comment) return res.status(404).json({ error: "not-found" });
        if (action === "remove") {
            await comment.deleteOne();
            if (comment.status === "published") await Posts.updateOne({ _id: comment.post, commentCount: { $gt: 0 } }, { $inc: { commentCount: -1 } });
            await postActivity.retract({ commentId: comment._id });
        } else {
            if (comment.status === "hidden") await Posts.updateOne({ _id: comment.post }, { $inc: { commentCount: 1 } });
            comment.status = "published";
            comment.reports = [];
            comment.reviewedAt = new Date();
            await comment.save();
        }
        res.json({ ok: true });
    } catch (err) {
        console.error("api/admin/comments:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Edit a post. Ownership is decided from the stored author id, never from
// anything in the body: the feed and profiles are public, so a client can send
// any id it likes and the endpoint has to be the one that says no.
//
// The post type is fixed at creation. A video's `content` is a YouTube id and a
// text post's is its body, so allowing isVideo to flip here would let an edit
// quietly change which one the value means.
app.patch("/api/posts/:id", requireLogin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    try {
        const post = await Posts.findById(req.params.id);
        if (!post) return res.status(404).json({ error: "not-found" });
        if (!post.author || String(post.author) !== String(req.user._id)) {
            return res.status(403).json({ error: "forbidden" });
        }
        // Rejected content is gone from the author's view too; an edit must not
        // quietly bring it back.
        if (post.status === "rejected") return res.status(403).json({ error: "forbidden" });

        const parts = postPartsFrom(req.body, req.user._id, { isVideo: Boolean(post.isVideo) });
        if (parts.error) return res.status(400).json({ error: parts.error });

        const before = JSON.stringify([post.content, post.reference, post.video && post.video.url, (post.images || []).map((i) => i.url)]);
        const removed = (post.images || []).filter((old) => !parts.images.some((kept) => kept.url === old.url));
        post.content = parts.content;
        post.reference = parts.reference;
        if (post.isVideo) post.video = parts.video;
        else post.images = parts.images;
        const after = JSON.stringify([post.content, post.reference, post.video && post.video.url, (post.images || []).map((i) => i.url)]);
        if (before !== after) post.editedAt = new Date();
        const earlier = (post.mentions || []).map(String);
        const tagged = await postActivity.mentionedFriends(req.user, post.content).catch(() => []);
        post.mentions = tagged.map((p) => p._id);
        post.mentionNames = tagged.map((p) => p.username);
        await post.save();
        try {
            await postActivity.notifyMentions({ people: tagged, writer: req.user, post, before: earlier });
        } catch (err) {
            console.error("notify: post mentions -", err.message);
        }
        // Photos taken out of the post are taken off the store too.
        for (const image of removed) avatarStore.deleteAvatar(image.path);

        const populated = await post.populate("author", "username name avatarUrl");
        res.json({ post: presentPost(populated, req) });
    } catch (err) {
        console.error("api/posts/:id PATCH:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Delete a post. Same ownership rule as PATCH. The feed is public, so the
// permalink is too - being able to read one is not permission to remove it.
app.delete("/api/posts/:id", requireLogin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    try {
        const post = await Posts.findById(req.params.id);
        if (!post) return res.status(404).json({ error: "not-found" });
        if (!post.author || String(post.author) !== String(req.user._id)) {
            return res.status(403).json({ error: "forbidden" });
        }

        await post.deleteOne();
        for (const image of post.images || []) avatarStore.deleteAvatar(image.path);
        await PostComment.deleteMany({ post: post._id });
        await postActivity.retract({ postId: post._id });
        // The reports pointed at a post that no longer exists. Leaving them
        // would keep deleted content in the moderation queue.
        await PostReport.deleteMany({ post: post._id });
        // And nobody keeps a notification that opens a post that is gone.
        await postNotifications.retract(post._id);
        res.json({ ok: true });
    } catch (err) {
        console.error("api/posts/:id DELETE:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// ---- Reporting and blocking ------------------------------------------------

// Report a post. One account may report a post once (the model's unique index
// enforces it), and only distinct reporters move the counter. When enough
// people have flagged it the post is pulled from the feed immediately and waits
// for an admin; the author keeps seeing it with a pending badge.
app.post("/api/posts/:id/report", requireLogin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    try {
        const post = await Posts.findById(req.params.id);
        if (!post || !postModeration.canView(post, req.user)) {
            return res.status(404).json({ error: "not-found" });
        }
        if (post.author && String(post.author) === String(req.user._id)) {
            return res.status(400).json({ error: "own-post" });
        }

        const body = req.body || {};
        const reason = String(body.reason || "").trim().toLowerCase();
        if (!postModeration.REPORT_REASONS.includes(reason)) {
            return res.status(400).json({ error: "invalid-reason" });
        }

        let duplicate = false;
        try {
            await PostReport.create({
                post: post._id,
                postAuthor: post.author || null,
                reporter: req.user._id,
                reason,
                note: String(body.note || "").trim().slice(0, 500)
            });
        } catch (err) {
            if (err && err.code === 11000) duplicate = true;
            else throw err;
        }

        // A duplicate press changes nothing, including the count.
        const openReports = await PostReport.countDocuments({ post: post._id, status: "open" });

        let hidden = false;
        if (
            openReports >= postModeration.REPORT_HIDE_THRESHOLD &&
            post.status !== "rejected" &&
            !(post.status === "pending" && post.statusReason === "reported")
        ) {
            post.status = "pending";
            post.statusReason = "reported";
            // Reported posts do not auto-publish: a person has to look at them.
            await post.save();
            await postNotifications.retract(post._id);
            hidden = true;
        }

        res.json({ ok: true, already: duplicate, hidden });
    } catch (err) {
        console.error("api/posts/:id/report:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Blocking hides an author's posts from the blocker's feed, profile view and
// permalinks. It is one-directional and local: the other person is not told,
// their account is untouched, and a Telegram broadcast is unaffected.
// User-facing contact admin messages.
app.post("/api/contact-admin", requireLogin, contactAccountLimiter, async function(req, res){
    try {
        const result = await contactMessagesService.send(req.user, {
            subject: req.body && req.body.subject,
            message: req.body && req.body.message
        });
        if (result.error) return res.status(400).json({ error: result.error });
        res.status(201).json(result);
    } catch (err) {
        console.error("api/contact-admin POST:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.get("/api/contact-admin/mine", requireLogin, async function(req, res){
    try {
        const result = await contactMessagesService.listForUser(req.user._id);
        res.json(result);
    } catch (err) {
        console.error("api/contact-admin/mine:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Admin inbox.
app.get("/api/admin/contact-messages", requireLogin, requireAdmin, async function(req, res){
    try {
        const result = await contactMessagesService.listForAdmin({
            status: req.query && req.query.status,
            page: req.query && req.query.page,
            limit: req.query && req.query.limit
        });
        res.json(result);
    } catch (err) {
        console.error("api/admin/contact-messages:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.patch("/api/admin/contact-messages/:id", requireLogin, requireAdmin, async function(req, res){
    try {
        const body = req.body || {};
        let result;
        if (body.reply) {
            result = await contactMessagesService.reply(req.params.id, req.user, {
                reply: body.reply,
                status: body.status || "replied"
            });
        } else if (body.status) {
            result = await contactMessagesService.updateStatus(req.params.id, body.status);
        } else {
            return res.status(400).json({ error: "nothing-to-update" });
        }
        if (result.error) return res.status(400).json({ error: result.error });
        res.json(result);
    } catch (err) {
        console.error("api/admin/contact-messages PATCH:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.get("/api/account/blocks", requireLogin, async function(req, res){
    try {
        const user = await User.findById(req.user._id).select("blockedUsers").lean();
        const ids = (user && user.blockedUsers) || [];
        const people = await User.find({ _id: { $in: ids } })
            .select("username name avatarUrl")
            .lean();
        res.json({
            users: people.map((person) => ({
                id: String(person._id),
                username: person.username || "",
                name: person.name || "",
                displayName: displayName.displayNameFor(person),
                avatarUrl: person.avatarUrl || ""
            }))
        });
    } catch (err) {
        console.error("api/account/blocks:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/users/:id/block", requireLogin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    if (String(req.params.id) === String(req.user._id)) return res.status(400).json({ error: "self" });

    try {
        const target = await User.findById(req.params.id).select("_id").lean();
        if (!target) return res.status(404).json({ error: "not-found" });

        await User.updateOne(
            { _id: req.user._id },
            { $addToSet: { blockedUsers: target._id } }
        );
        // Blocking a friend should end the friendship too; otherwise the block
        // would hide someone who still sees you in their friend list.
        await Friendship.deleteMany({
            $or: [
                { requester: req.user._id, recipient: target._id },
                { requester: target._id, recipient: req.user._id }
            ]
        });
        // The request that friendship came from, and the news that it was
        // accepted, would otherwise stay in both people's notifications: one
        // with buttons for a request that is gone, the other with a link to
        // a profile that is now closed to them.
        await appNotifications.removeBetween(req.user._id, target._id, ["friend_request", "friend_accepted"]);
        // Their posts are hidden from this person from now on; so are the
        // notifications about them. (Nothing changes for the other account.)
        await postNotifications.retractFor(req.user._id, target._id);
        res.json({ ok: true, blocked: true });
    } catch (err) {
        console.error("api/users/:id/block:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.delete("/api/users/:id/block", requireLogin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    try {
        await User.updateOne(
            { _id: req.user._id },
            { $pull: { blockedUsers: req.params.id } }
        );
        res.json({ ok: true, blocked: false });
    } catch (err) {
        console.error("api/users/:id/block DELETE:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// ---- Moderation queue ------------------------------------------------------
//
// Root admins are configured with ADMIN_EMAILS; an existing admin can also grant
// the same access to another account from the portal (User.isAdmin). The list
// is still deliberately small and every route re-checks it, but adding a
// moderator no longer needs a redeploy. Review holds still expire on their own
// when nobody is configured at all.
// End an account's sign-ins on every device, except (optionally) the one making
// this request. Sessions live in the "sessions" collection, and each records
// who is signed in by email address, as text or as an object depending on how
// the store was configured, so both shapes are matched.
async function endSessionsFor(email, exceptSessionId) {
    const address = String(email || "").trim().toLowerCase();
    if (!address) return 0;
    const escaped = address.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const filter = {
        $or: [
            { session: { $regex: '"passport":\\{"user":"' + escaped + '"', $options: "i" } },
            { "session.passport.user": address }
        ]
    };
    if (exceptSessionId) filter._id = { $ne: exceptSessionId };
    try {
        const result = await mongoose.connection.collection("sessions").deleteMany(filter);
        return result.deletedCount || 0;
    } catch (err) {
        console.error("endSessionsFor:", err.message);
        return 0;
    }
}

function requireAdmin(req, res, next) {
    if (!postModeration.isAdmin(req.user)) return res.status(403).json({ error: "forbidden" });
    next();
}

// A dedicated sign-in for the portal. The ordinary /api/auth/login would sign
// in any account, so a normal user who guessed the /admin URL could end up in a
// session that still cannot do anything - and would have been signed out of
// their own app as a side effect. This route authenticates first and only
// creates the session once the account is an admin. It reuses the same
// IP/account limits as the normal form, so the admin password cannot be guessed
// at a faster rate.
app.post("/api/admin/login", loginIpLimiter, resolveLoginIdentifier, loginAccountLimiter, function(req, res, next){
    const identifier = req.loginIdentifier || "";
    if (!identifier) return res.status(401).json({ error: "invalid-credentials" });
    req.body.email = req.loginEmail;

    passport.authenticate("local", function(err, user){
        if (err) return next(err);
        if (!user) return res.status(401).json({ error: "invalid-credentials" });
        if (!postModeration.isAdmin(user)) return res.status(403).json({ error: "not-admin" });

        completeSignIn(req, res, user);
    })(req, res, next);
});

app.get("/api/admin/moderation", requireLogin, requireAdmin, async function(req, res){
    try {
        const [posts, reports] = await Promise.all([
            Posts.find({ status: "pending" })
                .sort({ _id: -1 })
                .populate("author", "username name avatarUrl")
                .limit(100),
            PostReport.find({ status: "open" })
                .sort({ createdAt: -1 })
                .populate("reporter", "username name")
                .populate({ path: "post", select: "content authorName status statusReason author" })
                .limit(200)
        ]);

        const reportedComments = await PostComment.find({ "reports.0": { $exists: true }, reviewedAt: null })
            .sort({ createdAt: -1 })
            .limit(100)
            .populate("author", "username name")
            .lean();
        res.json({
            comments: reportedComments.map((comment) => ({
                id: String(comment._id),
                postId: String(comment.post),
                content: comment.content,
                hidden: comment.status === "hidden",
                reports: (comment.reports || []).length,
                reasons: [...new Set((comment.reports || []).map((r) => r.reason))],
                author: comment.author ? { username: comment.author.username || "", name: comment.author.name || "" } : null,
                createdAt: comment.createdAt
            })),
            posts: posts.map((post) => presentPost(post, req)),
            reports: reports.map((report) => ({
                id: String(report._id),
                reason: report.reason,
                note: report.note || "",
                createdAt: report.createdAt,
                reporter: report.reporter
                    ? { username: report.reporter.username || "", name: report.reporter.name || "" }
                    : null,
                post: report.post
                    ? {
                        id: String(report.post._id),
                        content: report.post.content || "",
                        authorName: report.post.authorName || "",
                        status: report.post.status || "published"
                    }
                    : null
            }))
        });
    } catch (err) {
        console.error("api/admin/moderation:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/admin/posts/:id/approve", requireLogin, requireAdmin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    try {
        const post = await Posts.findById(req.params.id);
        if (!post) return res.status(404).json({ error: "not-found" });

        // Restores a post that reports had hidden. It was announced when it
        // was written, so restoring it does not announce it again.
        post.status = "published";
        post.statusReason = "";
        post.reviewedAt = new Date();
        post.reviewedBy = req.user._id;
        await post.save();

        await PostReport.updateMany(
            { post: post._id, status: "open" },
            { $set: { status: "dismissed", resolvedAt: new Date() } }
        );

        // An approved post is new to the feed, so announce it. The hold existed
        // to stop an unreviewed blast, and review has now happened.
        const populated = await post.populate("author", "username name avatarUrl");
        res.json({ post: presentPost(populated, req) });
    } catch (err) {
        console.error("api/admin/posts/:id/approve:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/admin/posts/:id/reject", requireLogin, requireAdmin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    try {
        const post = await Posts.findById(req.params.id);
        if (!post) return res.status(404).json({ error: "not-found" });

        post.status = "rejected";
        post.statusReason = "";
        post.reviewedAt = new Date();
        post.reviewedBy = req.user._id;
        await post.save();
        await postNotifications.retract(post._id);

        await PostReport.updateMany(
            { post: post._id, status: "open" },
            { $set: { status: "actioned", resolvedAt: new Date() } }
        );

        res.json({ ok: true });
    } catch (err) {
        console.error("api/admin/posts/:id/reject:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// ---- Admin portal: banners, broadcasts, users and stats -------------------
//
// Everything below is behind the same requireAdmin gate as the moderation
// queue. The functions are small because the models and services own the
// queries; these routes mostly validate input from a browser.

// A call-to-action may be an in-app route ("/posts") or an absolute http(s)
// link. Anything else - notably javascript: - is rejected rather than escaped,
// because a bad banner is a configuration mistake, not user content.
function cleanAdminUrl(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    if (raw.startsWith("/") && !raw.startsWith("//")) return raw.slice(0, 500);
    if (/^https?:\/\//i.test(raw)) return raw.slice(0, 500);
    return null;
}

const EMPTY_POPUP = "Add a title, a message or an image before turning the popup on.";

function adminBannerView(banner, seenCount) {
    const raw = typeof banner.toObject === "function" ? banner.toObject() : banner;
    return {
        ...bannersService.present(raw),
        active: Boolean(raw.active),
        startsAt: raw.startsAt || null,
        endsAt: raw.endsAt || null,
        seenCount: Number(seenCount) || 0
    };
}

// Activating a banner deactivates the other live banner of the same kind. The
// app only ever renders one popup and one sticky bar, so a second active row
// would either queue behind the first (popups) or silently win by sort order
// (sticky) - both look like a bug to the admin who just clicked "Turn on".
async function setBannerActive(banner, active) {
    if (active) {
        await Banner.updateMany(
            { _id: { $ne: banner._id }, kind: banner.kind, active: true },
            { $set: { active: false } }
        );
    }
    banner.active = Boolean(active);
    await banner.save();
}

app.get("/api/admin/banners", requireLogin, requireAdmin, async function(req, res){
    try {
        const items = await Banner.find({})
            .sort({ createdAt: -1, _id: -1 })
            .limit(200)
            .lean();
        const counts = await bannersService.seenCounts(items.map((item) => item._id));
        // Popups are only delivered to signed-in accounts, so the account total
        // is the denominator for "4/7 closed it". Counting every user (rather
        // than only users who existed when the banner was created) keeps the
        // figure honest for a campaign that is still live.
        const totalUsers = await User.countDocuments({});
        res.json({
            items: items.map((item) => adminBannerView(item, counts.get(String(item._id)))),
            totalUsers
        });
    } catch (err) {
        console.error("api/admin/banners:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/admin/banners", requireLogin, requireAdmin, async function(req, res){
    const kind = req.body.kind === "sticky" ? "sticky" : req.body.kind === "otb" ? "otb" : "";
    const title = String(req.body.title || "").trim();
    const ctaUrl = cleanAdminUrl(req.body.ctaUrl);

    const body = String(req.body.body || "").trim();

    if (!kind) return res.status(400).json({ error: "Choose a banner type." });
    // A bar is its title. A popup may be a title, a message, images or any
    // mix; images are added after it exists, so one cannot be created already
    // switched on with nothing in it.
    if (kind === "sticky" && !title) return res.status(400).json({ error: "A sticky bar needs a title." });
    if (req.body.active && !title && !body) return res.status(400).json({ error: EMPTY_POPUP });
    if (ctaUrl === null) return res.status(400).json({ error: "The button link must start with / or http(s)://." });

    try {
        const banner = await Banner.create({
            kind,
            title: title.slice(0, 120),
            body: body.slice(0, 600),
            ctaLabel: String(req.body.ctaLabel || "").trim().slice(0, 40),
            ctaUrl,
            position: kind === "sticky" && req.body.position === "bottom" ? "bottom" : "top",
            active: false,
            createdBy: req.user._id
        });

        if (req.body.active) await setBannerActive(banner, true);
        res.status(201).json({ banner: adminBannerView(banner, 0) });
    } catch (err) {
        console.error("api/admin/banners POST:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.patch("/api/admin/banners/:id", requireLogin, requireAdmin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    try {
        const banner = await Banner.findById(req.params.id);
        if (!banner) return res.status(404).json({ error: "not-found" });

        if (req.body.title !== undefined) {
            const title = String(req.body.title || "").trim();
            if (!title && banner.kind === "sticky") return res.status(400).json({ error: "A sticky bar needs a title." });
            banner.title = title.slice(0, 120);
        }
        if (req.body.body !== undefined) banner.body = String(req.body.body || "").trim().slice(0, 600);
        if (req.body.ctaLabel !== undefined) {
            banner.ctaLabel = String(req.body.ctaLabel || "").trim().slice(0, 40);
        }
        if (req.body.ctaUrl !== undefined) {
            const ctaUrl = cleanAdminUrl(req.body.ctaUrl);
            if (ctaUrl === null) {
                return res.status(400).json({ error: "The button link must start with / or http(s)://." });
            }
            banner.ctaUrl = ctaUrl;
        }
        if (req.body.position !== undefined) {
            banner.position = req.body.position === "bottom" ? "bottom" : "top";
        }

        // Live, or about to be: it must have something to show.
        const live = req.body.active !== undefined ? Boolean(req.body.active) : banner.active;
        if (live && !bannersService.hasContent(banner)) return res.status(400).json({ error: EMPTY_POPUP });

        await banner.save();
        if (req.body.active !== undefined) await setBannerActive(banner, req.body.active);

        const counts = await bannersService.seenCounts([banner._id]);
        res.json({ banner: adminBannerView(banner, counts.get(String(banner._id))) });
    } catch (err) {
        console.error("api/admin/banners PATCH:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.delete("/api/admin/banners/:id", requireLogin, requireAdmin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    try {
        const banner = await Banner.findByIdAndDelete(req.params.id);
        if (!banner) return res.status(404).json({ error: "not-found" });
        await BannerView.deleteMany({ banner: banner._id });
        // Its pictures go with it (best effort: a leftover file is harmless).
        for (const image of banner.images || []) await avatarStore.deleteAvatar(image.path);
        res.json({ ok: true });
    } catch (err) {
        console.error("api/admin/banners DELETE:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// A picture for a popup. One file per request (the admin page sends them in
// order), already scaled down in the browser; `width` and `height` are the
// picture's own size, sent alongside so the dialog can hold its place.
app.post("/api/admin/banners/:id/images", requireLogin, requireAdmin, avatarUpload.singleAvatar, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    if (!avatarStore.isConfigured()) return res.status(503).json({ error: "Image storage is not set up (BLOB_READ_WRITE_TOKEN)." });
    if (!req.file) return res.status(400).json({ error: "Choose an image." });
    try {
        const banner = await Banner.findById(req.params.id);
        if (!banner) return res.status(404).json({ error: "not-found" });
        if (banner.kind !== "otb") return res.status(400).json({ error: "Only a popup can have images." });
        if ((banner.images || []).length >= bannersService.MAX_IMAGES) {
            return res.status(400).json({ error: `A popup can have up to ${bannersService.MAX_IMAGES} images.` });
        }

        const uploaded = await avatarStore.uploadBannerImage({
            buffer: req.file.buffer,
            mimetype: req.file.mimetype,
            bannerId: String(banner._id)
        });
        if (uploaded.error) {
            const status = uploaded.error === "invalid-type" ? 400 : uploaded.error === "storage-not-configured" ? 503 : 502;
            return res.status(status).json({ error: "The image could not be stored. Try again." });
        }

        const size = (value) => Math.min(Math.max(Math.round(Number(value) || 0), 0), 10000);
        try {
            banner.images.push({ url: uploaded.url, path: uploaded.path, width: size(req.body.width), height: size(req.body.height) });
            await banner.save();
        } catch (err) {
            // The file landed but the record did not: drop the orphan.
            await avatarStore.deleteAvatar(uploaded.path);
            throw err;
        }

        const counts = await bannersService.seenCounts([banner._id]);
        res.status(201).json({ banner: adminBannerView(banner, counts.get(String(banner._id))) });
    } catch (err) {
        console.error("api/admin/banners images POST:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.delete("/api/admin/banners/:id/images/:imageId", requireLogin, requireAdmin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.imageId)) {
        return res.status(404).json({ error: "not-found" });
    }
    try {
        const banner = await Banner.findById(req.params.id);
        if (!banner) return res.status(404).json({ error: "not-found" });
        const image = (banner.images || []).find((item) => String(item._id) === req.params.imageId);
        if (!image) return res.status(404).json({ error: "not-found" });

        banner.images = banner.images.filter((item) => String(item._id) !== req.params.imageId);
        // A live popup may not be emptied by removing its last picture.
        if (banner.active && !bannersService.hasContent(banner)) {
            return res.status(400).json({ error: "This popup is live and the image is all it shows. Turn it off, or add a title or message first." });
        }
        await banner.save();
        await avatarStore.deleteAvatar(image.path);

        const counts = await bannersService.seenCounts([banner._id]);
        res.json({ banner: adminBannerView(banner, counts.get(String(banner._id))) });
    } catch (err) {
        console.error("api/admin/banners images DELETE:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Re-show a campaign that is already live. Popups drop every acknowledgement,
// so the popup is delivered again to every account; sticky bars bump the
// revision their browser-side dismissal key is built from. Creating a second
// copy would lose the history and fight the one-live-banner rule, so the same
// row is reused instead.
app.post("/api/admin/banners/:id/retrigger", requireLogin, requireAdmin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    try {
        const banner = await Banner.findById(req.params.id);
        if (!banner) return res.status(404).json({ error: "not-found" });
        if (!banner.active) {
            return res.status(400).json({ error: "Turn the banner on before retriggering it." });
        }

        if (banner.kind === "otb") {
            await BannerView.deleteMany({ banner: banner._id });
        }
        banner.revision = (Number(banner.revision) || 0) + 1;
        await banner.save();

        const counts = await bannersService.seenCounts([banner._id]);
        res.json({ banner: adminBannerView(banner, counts.get(String(banner._id))) });
    } catch (err) {
        console.error("api/admin/banners retrigger:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// The reader acknowledges a one-time popup. Signed-in only: a guest has no
// durable place to remember it, so guests never receive an OTB in the first
// place (see banners.deliverFor).
app.post("/api/banners/:id/seen", requireLogin, async function(req, res){
    try {
        const ok = await bannersService.markSeen(req.params.id, req.user._id);
        if (!ok) return res.status(404).json({ error: "not-found" });
        res.json({ ok: true });
    } catch (err) {
        console.error("api/banners/:id/seen:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.get("/api/admin/broadcasts", requireLogin, requireAdmin, async function(req, res){
    try {
        const items = await Broadcast.find({})
            .sort({ createdAt: -1, _id: -1 })
            .limit(100)
            .lean();
        res.json({ items: items.map(broadcastsService.present) });
    } catch (err) {
        console.error("api/admin/broadcasts:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/admin/broadcasts", requireLogin, requireAdmin, async function(req, res){
    const title = String(req.body.title || "").trim();
    const body = String(req.body.body || "").trim();
    const link = cleanAdminUrl(req.body.link);

    if (!title) return res.status(400).json({ error: "A title is required." });
    if (!body) return res.status(400).json({ error: "Write the message before sending." });
    if (link === null) return res.status(400).json({ error: "The link must start with / or http(s)://." });

    try {
        const result = await broadcastsService.send({
            title: title.slice(0, 120),
            body: body.slice(0, 1200),
            link,
            admin: req.user
        });
        res.status(201).json({
            broadcast: broadcastsService.present(result.broadcast),
            recipients: result.recipients
        });
    } catch (err) {
        console.error("api/admin/broadcasts POST:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.get("/api/admin/users", requireLogin, requireAdmin, async function(req, res){
    try {
        const data = await adminUsersService.list({
            query: req.query.q,
            page: req.query.page,
            limit: req.query.limit
        });
        res.json(data);
    } catch (err) {
        console.error("api/admin/users:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.patch("/api/admin/users/:id", requireLogin, requireAdmin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    const body = req.body || {};
    const changesAdmin = typeof body.isAdmin === "boolean";
    const changesSuspension = typeof body.suspended === "boolean";
    if (!changesAdmin && !changesSuspension) return res.status(400).json({ error: "invalid-admin-flag" });

    try {
        const target = await User.findById(req.params.id).select("username email isAdmin suspended suspendedAt suspendedReason");
        if (!target) return res.status(404).json({ error: "not-found" });

        // Suspend or restore an account. An admin cannot be suspended: remove
        // the admin role first, so one admin cannot quietly lock out another.
        if (changesSuspension) {
            if (String(target._id) === String(req.user._id)) return res.status(400).json({ error: "self" });
            if (postModeration.isAdmin(target)) return res.status(400).json({ error: "is-admin" });

            target.suspended = body.suspended;
            target.suspendedAt = body.suspended ? new Date() : null;
            target.suspendedReason = body.suspended ? String(body.reason || "").trim().slice(0, 300) : "";
            await target.save();
            // Their posts are hidden (or shown again) in the same step, and a
            // suspended account is signed out everywhere at once.
            await Posts.updateMany({ author: target._id }, { $set: { authorSuspended: body.suspended } });
            if (body.suspended) {
                await endSessionsFor(target.email);
                // Their posts are hidden, so the notifications about them go.
                await postNotifications.retractAuthor(target._id);
            }
            console.log("admin: " + (req.user.username || req.user.email) + (body.suspended ? " suspended " : " restored ") + (target.username || target.email));

            return res.json({
                user: {
                    id: String(target._id),
                    username: target.username || "",
                    isAdmin: Boolean(target.isAdmin),
                    envAdmin: false,
                    suspended: Boolean(target.suspended),
                    suspendedAt: target.suspendedAt,
                    suspendedReason: target.suspendedReason
                }
            });
        }

        // The environment list is root access. Letting the portal edit it would
        // mean a demoted account keeps coming back after the next request.
        if (postModeration.isEnvAdmin(target)) return res.status(400).json({ error: "env-admin" });

        // Changing your own flag is either a no-op or a way to lock yourself
        // out of the only screen that can undo it. Another admin can still
        // revoke you.
        if (String(target._id) === String(req.user._id)) return res.status(400).json({ error: "self" });

        target.isAdmin = req.body.isAdmin;
        await target.save();

        res.json({
            user: {
                id: String(target._id),
                username: target.username || "",
                isAdmin: Boolean(target.isAdmin),
                envAdmin: false
            }
        });
    } catch (err) {
        console.error("api/admin/users/:id PATCH:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.get("/api/admin/stats", requireLogin, requireAdmin, async function(req, res){
    try {
        res.json(await adminStatsService.overview());
    } catch (err) {
        console.error("api/admin/stats:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// ---- Limits: signups and posting ----
//
// One page for every adjustable limit. The list of limits, their ranges and
// their defaults live in services/limits.js; these routes only pass them on.

// ---- Invitations (Admin > Limits) ----
//
// The addresses allowed to sign up while signups are capped or closed. Adding
// one emails that person an invitation; adding it again sends the email again.
// (The code calls this "early access", its name before the public launch.)
app.get("/api/admin/early-access", requireLogin, requireAdmin, async function(req, res){
    try {
        res.json({ entries: await earlyAccess.list() });
    } catch (err) {
        console.error("api/admin/early-access GET:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/admin/early-access", requireLogin, requireAdmin, async function(req, res){
    try {
        const result = await earlyAccess.invite(req.body && req.body.email, req.user);
        if (result.error) {
            const status = result.error === "already-registered" ? 409 : 400;
            return res.status(status).json({ error: result.error });
        }
        console.log("admin: " + (req.user.username || req.user.email) + " invited " + result.entry.email + (result.emailed ? " (emailed)" : " (EMAIL NOT SENT)"));
        res.status(201).json({ entry: result.entry, emailed: result.emailed, entries: await earlyAccess.list() });
    } catch (err) {
        console.error("api/admin/early-access POST:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.delete("/api/admin/early-access/:id", requireLogin, requireAdmin, async function(req, res){
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not-found" });
    try {
        await earlyAccess.remove(req.params.id);
        res.json({ ok: true, entries: await earlyAccess.list() });
    } catch (err) {
        console.error("api/admin/early-access DELETE:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// What this server sees of the caller's network address. The limits for
// visitors who are not signed in are counted by address, so this is how to
// check, once, that the address seen is the visitor's own and not the hosting
// provider's: open /api/admin/request-info from two different networks and
// compare the "ip" values. They should differ.
app.get("/api/admin/request-info", requireLogin, requireAdmin, function(req, res){
    res.json({
        ip: req.ip,
        forwardedFor: req.headers["x-forwarded-for"] || null,
        realIp: req.headers["x-real-ip"] || null,
        vercelForwardedFor: req.headers["x-vercel-forwarded-for"] || null
    });
});

app.get("/api/admin/limits", requireLogin, requireAdmin, async function(req, res){
    try {
        res.json(await limits.describe());
    } catch (err) {
        console.error("api/admin/limits GET:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Body: { values: { <key>: number | null, ... }, thresholdPercent }. null turns
// a limit off; a number turns it on, and 0 means zero.
app.put("/api/admin/limits", requireLogin, requireAdmin, async function(req, res){
    try {
        await limits.update(req.body || {}, req.user && (req.user.username || req.user.email));
        res.json(await limits.describe());
    } catch (err) {
        if (err instanceof limits.LimitError) {
            return res.status(400).json({ error: "invalid-limit", key: err.key });
        }
        console.error("api/admin/limits PUT:", err.message);
        res.status(500).json({ error: "failed" });
    }
});


// ---- Profile ----

app.get("/api/u/:username", async function(req, res){
    try {
        const author = await User.findOne({ username: String(req.params.username || "").toLowerCase() })
            .select("username name createdAt avatarUrl");
        if (!author) return res.status(404).json({ error: "not-found" });

        const isOwner = Boolean(req.isAuthenticated() && req.user && String(req.user._id) === String(author._id));
        const viewerId = req.isAuthenticated() && req.user ? req.user._id : null;
        const viewer = req.isAuthenticated() ? req.user : null;
        // Blocking hides the whole profile from this viewer, not just the
        // posts: the friend list and the friend actions are part of it. The
        // client needs the flag to draw the blocked state and its Unblock
        // button instead of an Add friend button.
        const blocked = Boolean(viewer && postModeration.isBlocked(viewer, author._id));

        // A profile shows published posts. The owner also sees their pending
        // ones (with a badge) so a review hold is not a silent disappearance.
        // Rejected posts are hidden from everyone. A viewer who blocked this
        // author sees no posts at all.
        let posts = [];
        let postsHasMore = false;
        let postsNextCursor = null;
        let postCount = 0;
        if (!blocked) {
            const filter = { author: author._id };
            filter.status = isOwner
                ? { $ne: "rejected" }
                : { $nin: ["pending", "rejected"] };
            // Populate the author so a post on this profile carries the same
            // name/@handle attribution (and avatar) the feed shows, instead of
            // falling back to the snapshot written at post time.
            const page = postPageOf(req);
            // The page and the profile's total are independent: ask for both at once.
            const [result, total] = await Promise.all([
                readPostPage(filter, page, "username name avatarUrl"),
                page.before ? null : Posts.countDocuments(filter)
            ]);
            posts = result.items;
            postsHasMore = result.hasMore;
            postsNextCursor = result.nextCursor;

            // "Load more" on a profile asks only for the next posts. Answer with
            // just those: the header, friendship and friend list are unchanged
            // and already on the page.
            if (page.before) {
                return res.json({
                    posts: posts.map((post) => presentPost(post, req)),
                    hasMore: postsHasMore,
                    nextCursor: postsNextCursor
                });
            }
            postCount = total;
        }

        // The profile carries the viewer's relationship to this handle, which
        // is what lets the page offer Add friend / Accept / Request sent without
        // a second round trip. A signed-out visitor gets "none" and is sent to
        // sign in by the client.
        // The friend list travels with the profile because the profile owns the
        // Friends tab now: one request answers posts, relationship and friends
        // together instead of making the tab wait on a second round trip.
        // A blocked profile returns none of the owner's friend graph either.
        const [friendship, friendCount, friends] = blocked
            ? [{ state: "none" }, 0, []]
            : await Promise.all([
                friendsService.relationship(viewerId, author._id),
                friendsService.friendCount(author._id),
                friendsService.listFriends(author._id)
            ]);

        res.json({
            owner: {
                id: String(author._id),
                username: author.username || "",
                name: author.name || "",
                displayName: displayName.displayNameFor(author),
                avatarUrl: author.avatarUrl || "",
                createdAt: author.createdAt
            },
            posts: posts.map((post) => presentPost(post, req)),
            hasMore: postsHasMore,
            nextCursor: postsNextCursor,
            postCount,
            permalinkBase: originOf(req),
            isOwner,
            blocked,
            friendship,
            friendCount,
            friends
        });
    } catch (err) {
        console.error("api/u/:username:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// ---- Friends ---------------------------------------------------------------
//
// Requests are addressed by username rather than by an id from the browser:
// the public handle is the only identity a person can be expected to know, and
// it keeps the routes shareable ("add me at /u/irfan").

app.get("/api/friends", requireLogin, async function(req, res){
    try {
        const [friends, incoming, outgoing] = await Promise.all([
            friendsService.listFriends(req.user._id),
            friendsService.incomingRequests(req.user._id),
            friendsService.outgoingRequests(req.user._id)
        ]);
        res.json({ friends, incoming, outgoing });
    } catch (err) {
        console.error("api/friends:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// "People you may know" for the friends tab: friends of friends first, then the
// newest accounts. Anyone already friends or with a pending request is omitted.
app.get("/api/friends/suggestions", requireLogin, async function(req, res){
    try {
        const users = await friendsService.suggestions(req.user._id);
        res.json({ users });
    } catch (err) {
        console.error("api/friends/suggestions:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Username search for the find-friends field. Never searches email addresses.
app.get("/api/users/search", requireLogin, async function(req, res){
    try {
        const users = await friendsService.search(req.user._id, req.query.q);
        res.json({ users });
    } catch (err) {
        console.error("api/users/search:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/friends/requests", requireLogin, async function(req, res){
    try {
        const result = await friendsService.sendRequest(req.user, req.body.username);
        if (result.error) {
            const status = result.error === "not-found" ? 404
                : result.error === "already-friends" ? 409
                : 400;
            return res.status(status).json({
                error: result.error,
                friendshipId: result.friendshipId || null
            });
        }
        res.status(201).json({ ok: true, friendshipId: String(result.friendship._id) });
    } catch (err) {
        console.error("api/friends/requests POST:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/friends/requests/:id/accept", requireLogin, async function(req, res){
    try {
        const result = await friendsService.respond(req.user, req.params.id, "accept");
        if (result.error) return res.status(404).json({ error: result.error });
        res.json({ ok: true, friend: result.friend });
    } catch (err) {
        console.error("api/friends/requests accept:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/friends/requests/:id/decline", requireLogin, async function(req, res){
    try {
        const result = await friendsService.respond(req.user, req.params.id, "decline");
        if (result.error) return res.status(404).json({ error: result.error });
        res.json({ ok: true });
    } catch (err) {
        console.error("api/friends/requests decline:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Also used to withdraw a pending request: the row is one relationship, and
// removing it is the same act either way.
app.delete("/api/friends/:username", requireLogin, async function(req, res){
    try {
        const result = await friendsService.removeFriend(req.user._id, req.params.username);
        if (result.error) return res.status(404).json({ error: result.error });
        res.json({ ok: true });
    } catch (err) {
        console.error("api/friends DELETE:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// ---- In-app notifications --------------------------------------------------
//
// The badge polls only the count; the tab reads the list. Both are scoped to
// req.user._id, so a client cannot read or clear someone else's centre.

app.get("/api/notifications", requireLogin, async function(req, res){
    try {
        // Invitations to challenges that have since been deleted (or already
        // answered elsewhere) are cleared before the list is read, so nobody
        // is shown Accept and Decline for something that is gone. A failure
        // here must not cost the reader their notifications.
        // The same for friend requests already answered or withdrawn.
        try {
            await friendChallengesService.dropDeadInvitations(req.user._id);
            await friendsService.dropDeadRequests(req.user._id);
            // And for posts this person can no longer open.
            await postNotifications.dropDead(req.user._id, Posts, postModeration.visibleFilter(req.user));
        } catch (err) {
            console.error("api/notifications dead rows:", err.message);
        }
        // The evening check-in reminder, if its time has come today.
        await challengeReminder.safeRunFor(req.user);
        const [items, unread] = await Promise.all([
            appNotifications.listFor(req.user._id),
            appNotifications.unreadCount(req.user._id)
        ]);
        res.json({ items, unread });
    } catch (err) {
        console.error("api/notifications:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Whose posts this account is told about: "everyone" (the default),
// "friends" or "off". Kept on the account, not on the device, because the
// server decides who gets a notification when a post is published.
// Also the evening challenge reminder: "20:00", "21:00", "22:00" or "off".
function preferencesOf(user) {
    return {
        posts: postNotifications.choiceOf(user),
        choices: postNotifications.CHOICES,
        challengeReminder: challengeReminder.choiceOf(user),
        challengeReminderChoices: challengeReminder.CHOICES,
        activity: postActivity.preferencesOf(user),
    };
}

app.get("/api/notifications/preferences", requireLogin, function(req, res){
    res.json(preferencesOf(req.user));
});

app.post("/api/notifications/preferences", requireLogin, async function(req, res){
    const body = req.body || {};
    const set = {};
    if (body.posts !== undefined) {
        const posts = String(body.posts || "");
        if (!postNotifications.CHOICES.includes(posts)) return res.status(400).json({ error: "invalid-choice" });
        set.postNotifications = posts;
    }
    if (body.challengeReminder !== undefined) {
        const time = String(body.challengeReminder || "");
        if (!challengeReminder.CHOICES.includes(time)) return res.status(400).json({ error: "invalid-choice" });
        set["challengeReminder.time"] = time;
        // The browser's own timezone, so 9 PM is the person's 9 PM.
        const tz = String(body.timezone || "").slice(0, 64);
        if (tz) {
            try {
                new Intl.DateTimeFormat("en-GB", { timeZone: tz });
                set["challengeReminder.timezone"] = tz;
            } catch (err) { /* ignored: not a timezone */ }
        }
    }
    if (body.activity && typeof body.activity === "object") {
        for (const kind of postActivity.KINDS) {
            if (typeof body.activity[kind] === "boolean") set[`postActivity.${kind}`] = body.activity[kind];
        }
    }
    if (!Object.keys(set).length) return res.status(400).json({ error: "invalid-choice" });
    try {
        await User.updateOne({ _id: req.user._id }, { $set: set });
        const fresh = await User.findById(req.user._id).lean();
        res.json(preferencesOf(fresh || req.user));
    } catch (err) {
        console.error("api/notifications/preferences:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.get("/api/notifications/count", requireLogin, async function(req, res){
    try {
        await challengeReminder.safeRunFor(req.user);
        res.json({ unread: await appNotifications.unreadCount(req.user._id) });
    } catch (err) {
        console.error("api/notifications/count:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/notifications/read-all", requireLogin, async function(req, res){
    try {
        const changed = await appNotifications.markAllRead(req.user._id);
        res.json({ ok: true, changed });
    } catch (err) {
        console.error("api/notifications/read-all:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/notifications/:id/read", requireLogin, async function(req, res){
    try {
        await appNotifications.markRead(req.user._id, req.params.id);
        res.json({ ok: true });
    } catch (err) {
        console.error("api/notifications/read:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// ---- Friend challenges -----------------------------------------------------
//
// Personal challenges stay on the user document; a shared challenge is its own
// document because its streak belongs to each participant and its leaderboard
// has to be readable by every member.

app.get("/api/friend-challenges", requireLogin, async function(req, res){
    try {
        const challenges = await friendChallengesService.listChallenges(req.user._id, req.today);
        res.json({ challenges });
    } catch (err) {
        console.error("api/friend-challenges:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/friend-challenges", requireLogin, async function(req, res){
    try {
        const result = await friendChallengesService.createChallenge(req.user, {
            name: req.body.name,
            friends: req.body.friends,
            startDate: req.body.startDate,
            period: req.body.period,
            endDate: req.body.endDate,
            kind: req.body.kind,
            dailyTarget: req.body.dailyTarget
        }, req.today);
        if (result.error === "invalid-name") return res.status(400).json({ error: "invalid-name" });
        if (result.error === "no-friends") return res.status(400).json({ error: "no-friends" });
        if (result.error) return res.status(400).json({ error: result.error });
        res.status(201).json({ challenge: result.challenge });
    } catch (err) {
        console.error("api/friend-challenges POST:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/friend-challenges/:id/respond", requireLogin, async function(req, res){
    try {
        const action = String(req.body.action || "");
        const result = await friendChallengesService.respond(req.user, req.params.id, action, req.today);
        if (result.error === "invalid-action") return res.status(400).json({ error: "invalid-action" });
        if (result.error) return res.status(404).json({ error: result.error });
        res.json({ ok: true, declined: Boolean(result.declined), challenge: result.challenge || null });
    } catch (err) {
        console.error("api/friend-challenges respond:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Creator-only: rename the challenge, extend its end date, and/or invite
// friends who joined later.
const CHALLENGE_EDIT_ERRORS = new Set([
    "invalid-name", "invalid-end", "end-before-start", "end-in-past", "period-too-long",
    "invalid-target", "not-reading"
]);

app.patch("/api/friend-challenges/:id", requireLogin, async function(req, res){
    try {
        const result = await friendChallengesService.updateChallenge(req.user, req.params.id, {
            name: req.body.name,
            friends: req.body.friends,
            endDate: req.body.endDate,
            noEnd: Boolean(req.body.noEnd),
            dailyTarget: req.body.dailyTarget
        }, req.today);
        if (CHALLENGE_EDIT_ERRORS.has(result.error)) {
            return res.status(400).json({ error: result.error });
        }
        if (result.error) return res.status(404).json({ error: result.error });
        res.json({
            ok: true,
            challenge: result.challenge,
            invited: result.invited
        });
    } catch (err) {
        console.error("api/friend-challenges PATCH:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/friend-challenges/:id/checkin", requireLogin, async function(req, res){
    try {
        const result = await friendChallengesService.toggleCheckin(req.user, req.params.id, {
            date: req.body.date
        }, req.today);
        if (result.error === "invalid-date") return res.status(400).json({ error: "invalid-date" });
        // A reading challenge has no manual checkbox; the reader is the only
        // way to earn its day.
        if (result.error === "read-required") return res.status(400).json({ error: "read-required" });
        if (result.error) return res.status(404).json({ error: result.error });
        res.json({ ok: true, checkedIn: result.checkedIn, challenge: result.challenge });
    } catch (err) {
        console.error("api/friend-challenges checkin:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Reading progress for a shared Qur'an challenge: one call per verse opened.
// The server dedupes and checks the day in when the shared target is reached.
app.post("/api/friend-challenges/:id/ayah", requireLogin, async function(req, res){
    try {
        const result = await friendChallengesService.recordAyah(req.user, req.params.id, {
            surahNo: req.body.surahNo,
            ayahNo: req.body.ayahNo
        }, req.today);
        if (result.error === "not-found") return res.status(404).json({ error: "not-found" });
        if (result.error) return res.status(400).json({ error: result.error });
        res.json({
            ok: true,
            challenge: result.challenge,
            todayAyahs: result.todayAyahs,
            checkedIn: result.checkedIn,
            justCompleted: result.justCompleted
        });
    } catch (err) {
        console.error("api/friend-challenges ayah:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.delete("/api/friend-challenges/:id", requireLogin, async function(req, res){
    try {
        const result = await friendChallengesService.removeOrLeave(req.user, req.params.id);
        if (result.error) return res.status(404).json({ error: result.error });
        res.json({ ok: true, deleted: Boolean(result.deleted), left: Boolean(result.left) });
    } catch (err) {
        console.error("api/friend-challenges DELETE:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// ---- Account ----

app.get("/api/account", requireLogin, function(req, res){
    const user = req.user;
    const username = user.username || "";
    res.json({
        username,
        // `name` is the editable display name (may be empty); `displayName` is
        // the resolved label the UI should show, falling back to the username.
        name: user.name || "",
        displayName: displayName.displayNameFor(user),
        email: user.email,
        // Null for an account without a photo; the client renders the initial.
        avatarUrl: user.avatarUrl || null,
        // emailVerifiedAt only exists on accounts created since OTP signup.
        verified: Boolean(user.emailVerifiedAt),
        // False for an account made with Google that has not chosen a password
        // yet: the page then offers "Set a password" and confirms changes with
        // an emailed code. `google` says a Google identity is linked.
        hasPassword: !user.passwordless,
        google: Boolean(user.googleId)
    });
});

// Mail a 6-digit code to the account's own address. It stands in for the
// password wherever one is asked for below (see services/ownerProof.js), which
// is the only way an account made with Google can change its username, set a
// password or delete itself. Limited like every other route that sends mail.
app.post("/api/account/confirm-code", requireLogin, otpIpLimiter, function(req, res, next){
    req.emailTarget = String(req.user.email || "").trim().toLowerCase();
    next();
}, otpEmailLimiter, async function(req, res){
    try {
        const out = await ownerProof.sendCode(req.session, req.user);
        res.status(out.status).json(out.body);
    } catch (err) {
        console.error("api/account/confirm-code POST:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Change the friendly name. Unlike the username this is not an identity: it is
// not unique, it does not appear in /u/<handle>, and changing it breaks no
// links. So it does not need the password re-proof the username route asks for.
// An empty value is allowed and falls back to the username for display.
// The first-time welcome is over for this account, finished or skipped, so it
// is not offered again on this device or any other.
app.post("/api/account/welcomed", requireLogin, async function(req, res){
    try {
        const now = new Date();
        await User.updateOne({ _id: req.user._id }, { $set: { welcomedAt: now } });
        if (req.user) req.user.welcomedAt = now;
        res.json({ ok: true });
    } catch (err) {
        console.error("api/account/welcomed POST:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/account/display-name", requireLogin, async function(req, res){
    try {
        const raw = String(req.body.name == null ? "" : req.body.name);
        const name = displayName.cleanName(raw);
        // A value made only of control characters is a mistake, not a request
        // to clear the name. Treat it as invalid rather than silently clearing.
        if (raw.trim() && !name) return res.status(400).json({ error: "invalid-name" });

        await User.updateOne({ _id: req.user._id }, { $set: { name } });
        // Keep the session copy in step for anything that renders before the
        // next /api/app/meta refresh.
        if (req.user) req.user.name = name;

        res.json({
            ok: true,
            name,
            displayName: displayName.displayNameFor({ name, username: req.user.username, email: req.user.email })
        });
    } catch (err) {
        console.error("api/account/display-name POST:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Update the public handle behind /u/<username>. The password re-proves it is
// the account holder - the handle is how shared post links resolve, so a
// hijacked session must not be able to swap it silently. Usernames are
// lower-cased on save (see the model's pre-save hook), so uniqueness is
// checked against the sanitised candidate, excluding the caller's own document.
app.post("/api/settings/username", requireLogin, async function(req, res){
    try {
        const body = req.body || {};
        const candidate = usernameUtil.sanitize(String(body.username || ""));
        if (!usernameUtil.isValid(candidate)) return res.status(400).json({ error: "invalid-username" });
        if (usernameUtil.isReserved(candidate)) return res.status(400).json({ error: "reserved" });

        const user = await User.findById(req.user._id);
        if (!user) return res.status(401).json({ error: "login-required" });

        // The password, or the emailed code for an account that has none.
        const proof = await ownerProof.check(req.session, user, body);
        if (!proof.ok) return res.status(proof.status).json(proof.body);

        // Same handle as before: nothing to write, and no link breaks. Report
        // success so the client can close its dialog cleanly.
        if (candidate === user.username) return res.json({ ok: true, username: user.username, unchanged: true });

        const clash = await User.findOne({ username: candidate, _id: { $ne: user._id } })
            .select("_id")
            .lean();
        if (clash) return res.status(409).json({ error: "taken" });

        user.username = candidate;
        await user.save();
        proof.used();
        res.json({ ok: true, username: user.username });
    } catch (err) {
        console.error("api/settings/username POST:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Change the password from the account page. The current password is required:
// a borrowed session must not be able to lock the owner out. An account made
// with Google has no password to give, and somebody may have forgotten theirs,
// so a code mailed to the account's address is accepted in its place. The new
// password goes through the same plugin hash path as signup, so authenticate()
// keeps working without any special case.
app.post("/api/account/password", requireLogin, async function(req, res){
    try {
        const body = req.body || {};
        const current = String(body.currentPassword || "");
        const password = String(body.password || "");
        const confirm = String(body.cpassword || "");

        if (!current && !body.code) return res.status(400).json({ error: "password-required" });
        if (password.length < 8) return res.status(400).json({ error: "weak-password" });
        if (password !== confirm) return res.status(400).json({ error: "mismatch" });
        if (!body.code && password === current) return res.status(400).json({ error: "same-password" });

        const user = await User.findById(req.user._id);
        if (!user) return res.status(401).json({ error: "login-required" });

        const proof = await ownerProof.check(req.session, user, body, "currentPassword");
        if (!proof.ok) return res.status(proof.status).json(proof.body);

        await user.setPassword(password);
        // From here the account has a password its owner knows.
        user.passwordless = undefined;
        await user.save();
        proof.used();
        // Whoever else is signed in to this account, on any device, is signed
        // out now. If the password was changed because someone else got in,
        // this is what actually puts them out. This device stays signed in.
        const ended = await endSessionsFor(user.email, req.sessionID);
        res.json({ ok: true, signedOutElsewhere: ended });
    } catch (err) {
        console.error("api/account/password POST:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Profile photo. The browser crops and re-encodes to a 512px square JPEG before
// sending, so this receives one small image rather than an arbitrary camera
// file. Storage is optional at boot (see utils/avatarStore): without credentials
// the route says so, and the rest of the app keeps working.
app.post("/api/account/avatar", requireLogin, avatarUpload.singleAvatar, async function(req, res){
    if (!avatarStore.isConfigured()) return res.status(503).json({ error: "storage-not-configured" });
    if (!req.file) return res.status(400).json({ error: "no-file" });

    const uploaded = await avatarStore.uploadAvatar({
        buffer: req.file.buffer,
        mimetype: req.file.mimetype,
        userId: String(req.user._id)
    });
    if (uploaded.error) {
        const status = uploaded.error === "invalid-type" ? 400
            : uploaded.error === "storage-not-configured" ? 503
                : 502;
        return res.status(status).json({ error: uploaded.error });
    }

    try {
        const user = await User.findById(req.user._id);
        if (!user) {
            await avatarStore.deleteAvatar(uploaded.path);
            return res.status(401).json({ error: "login-required" });
        }

        const previous = user.avatarPath;
        user.avatarUrl = uploaded.url;
        user.avatarPath = uploaded.path;
        await user.save();

        // The old object is unreachable now. Deleting it is housekeeping, not
        // part of the save the user was promised.
        if (previous && previous !== uploaded.path) await avatarStore.deleteAvatar(previous);

        res.json({ ok: true, avatarUrl: user.avatarUrl });
    } catch (err) {
        // The upload landed but the record did not: drop the orphan.
        await avatarStore.deleteAvatar(uploaded.path);
        console.error("api/account/avatar POST:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.delete("/api/account/avatar", requireLogin, async function(req, res){
    try {
        const user = await User.findById(req.user._id);
        if (!user) return res.status(401).json({ error: "login-required" });

        const previous = user.avatarPath;
        user.avatarUrl = null;
        user.avatarPath = null;
        await user.save();

        await avatarStore.deleteAvatar(previous);
        res.json({ ok: true });
    } catch (err) {
        console.error("api/account/avatar DELETE:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Full account deletion. The password - or, for an account that has none, a
// code mailed to its address - re-proves it is the account holder: a hijacked
// session must not be able to erase the account. Every write the user made is
// removed, not just the profile row.
app.delete("/api/account", requireLogin, async function(req, res){
    try {
        const user = await User.findById(req.user._id);
        if (!user) return res.status(401).json({ error: "login-required" });

        const proof = await ownerProof.check(req.session, user, req.body);
        if (!proof.ok) return res.status(proof.status).json(proof.body);
        // Spent here rather than at the end: the session is destroyed with
        // the account, and a half-finished deletion must not leave a live code.
        proof.used();

        // Reports are about this account (as author or reporter) and would
        // outlive the rows they point at, so remove both directions first.
        await PostReport.deleteMany({
            $or: [{ reporter: user._id }, { postAuthor: user._id }]
        });
        await Posts.deleteMany({ author: user._id });
        await postNotifications.retractAuthor(user._id);
        // Posts by others keep their like counts honest: remove this user from
        // every like list rather than deleting the posts.
        await Posts.updateMany({ likedBy: user._id }, { $pull: { likedBy: user._id } });
        // Nobody can unblock an account that no longer exists.
        await User.updateMany({ blockedUsers: user._id }, { $pull: { blockedUsers: user._id } });

        // Friendships, shared challenges and the notification centre all point
        // at this account. Delete the rows nobody could act on afterwards, and
        // pull this user out of challenges other people still share.
        await Friendship.deleteMany({ $or: [{ requester: user._id }, { recipient: user._id }] });
        await FriendChallenge.deleteMany({ creator: user._id });
        await FriendChallenge.updateMany(
            { "participants.user": user._id },
            { $pull: { participants: { user: user._id } } }
        );
        await appNotifications.removeForUser(user._id);
        // And what this account left in other people's lists: requests and
        // invitations nobody can answer now, and links to a profile that will
        // not exist. Messages from an admin are not touched.
        await appNotifications.removeCausedBy(user._id, [
            "friend_request", "friend_accepted",
            "challenge_invite", "challenge_accepted", "challenge_declined"
        ]);

        // The photo lives outside Mongo; without this the object would stay in
        // the bucket forever with no account pointing at it.
        await avatarStore.deleteAvatar(user.avatarPath);

        req.logout((err) => {
            const finish = () => {
                User.findByIdAndDelete(user._id)
                    .then(() => res.json({ ok: true }))
                    .catch((deleteErr) => {
                        console.error("api/account DELETE:", deleteErr.message);
                        res.status(500).json({ error: "failed" });
                    });
            };
            if (err) {
                console.error("api/account DELETE logout:", err.message);
                return finish();
            }
            if (req.session && typeof req.session.destroy === "function") {
                req.session.destroy(finish);
                return;
            }
            finish();
        });
    } catch (err) {
        console.error("api/account DELETE:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// ---- Settings ----

// One payload rather than several: the settings page needs all of it at once,
// and the upstream reads behind it are already cached.
app.get("/api/settings", async function(req, res){
    try {
        const settings = await userData.getSettings(req);

        const [recitersJson, editionsJson] = await Promise.all([
            cachedJsonOrNull("https://quranapi.pages.dev/api/reciters.json"),
            cachedJsonOrNull("https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/editions.json")
        ]);

        res.json({
            settings: {
                defaultHome: settings.defaultHome || "quran",
                // Empty until the reader picks a place. The picker shows its
                // own "Choose location" prompt rather than a pre-filled city.
                location: settings.location || "",
                // Coordinates and methods travel with the settings so the page
                // can save a location atomically (label + place) and show the
                // method actually in use. Null means "not picked yet".
                locationLat: settings.locationLat === null || settings.locationLat === undefined || settings.locationLat === ""
                    ? null
                    : Number.isFinite(Number(settings.locationLat))
                        ? Number(settings.locationLat)
                        : null,
                locationLng: settings.locationLng === null || settings.locationLng === undefined || settings.locationLng === ""
                    ? null
                    : Number.isFinite(Number(settings.locationLng))
                        ? Number(settings.locationLng)
                        : null,
                locationTimezone: settings.locationTimezone || "",
                calculationMethod: prayerTimes.methodId(settings.calculationMethod),
                asrSchool: prayerTimes.schoolId(settings.asrSchool),
                timeFormat: prayerTimes.timeFormatId(settings.timeFormat),
                // -2...+2 days; the calendar, timings and Telegram digest all
                // move the Hijri date by this much.
                hijriAdjustment: prayerTimes.hijriAdjustmentValue(settings.hijriAdjustment),
                favoriteReciter: settings.favoriteReciter || 1,
                favoriteFont: settings.favoriteFont || "QPC-Hafs",
                favoriteEdition: getFavoriteEditions(settings),
                primaryTranslation: getPrimaryEdition(settings) || "",
                theme: settings.theme || "system",
                accent: settings.accent || "green",
                // Interface typography: absent values resolve to the same
                // defaults the meta endpoint reports, so the Settings page and
                // the shell agree even when the stored record predates these
                // preferences.
                // The glass look, so the Settings page shows the switch as it
                // is saved. This object is built field by field: a setting
                // that is not listed here never reaches the page.
                glass: settings.glass === true,
                appFont: settings.appFont || "default",
                appFontSize: Number.isFinite(Number(settings.appFontSize)) ? Number(settings.appFontSize) : 100,
                quranFontSize: Number.isFinite(Number(settings.quranFontSize)) ? Number(settings.quranFontSize) : 100,
                translationFontSize: Number.isFinite(Number(settings.translationFontSize)) ? Number(settings.translationFontSize) : 100
                // audioProgress removed: no frontend file reads it. The player
                // restores from GET /api/quran/progress, which is the only
                // consumer, and it resolves the audio URL itself. Shipping it
                // here duplicated data into a payload the Settings page never
                // used.
            },
            // reciters.json is an object keyed by id ("1": "Name"), which the
            // EJS page iterates directly. Normalised to a list here so the
            // client is not handed two different shapes for the same data.
            reciters: Object.entries(recitersJson || {}).map(([id, name]) => ({ id: String(id), name })),
            fonts: TARTEEL_FONTS,
            homeOptions: HOME_OPTIONS,
            // Calculation methods offered for prayer times, from the single
            // catalogue the backend uses to validate a saved choice.
            calculationMethods: prayerTimes.METHODS,
            asrSchools: prayerTimes.ASR_SCHOOLS,
            timeFormats: prayerTimes.TIME_FORMATS,
            // Language names only. The full catalogue is 98 languages and ~32KB,
            // which was 96% of this response and made the settings page the
            // slowest in the app. Editions are fetched per language on demand -
            // see GET /api/editions.
            editionLanguages: Object.keys(groupEditionsByLanguage(editionsJson)).sort(),
            telegram: {
                enabled: Boolean(notify.telegramPrefs(req.user).enabled),
                chatId: await userData.getTelegramChatId(req),
                botConfigured: botIsConfigured(),
                prefs: notify.telegramPrefs(req.user)
            },
            // Settings > Salah: the prayer list and logging values with their
            // limits. Read here rather than in the `settings` object because
            // these are edited by their own routes, which also rewrite the
            // stored days.
            salah: await salahCustomisation(req),
            username: (req.isAuthenticated && req.isAuthenticated() && req.user.username) || "",
            isLoggedIn: Boolean(req.isAuthenticated && req.isAuthenticated())
        });
    } catch (err) {
        console.error("api/settings:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// ============================================================================
// JSON settings API.
//
// The EJS settings page POSTs one large form. The React page does the same
// thing in pieces as the user changes each section, so these endpoints persist
// the same fields through the same userData.updateSettings call - one route per
// concern rather than one route per UI, which keeps the write path identical.
//
// Telegram gets JSON equivalents of the three redirect-only routes, because the
// client has to be able to tell "code issued" from "chat not found" without
// parsing a Location header.
// ============================================================================

// Everything the settings page edits, in one payload. Partial updates are
// fine: absent keys are simply not touched.
app.post("/api/settings", async function(req, res){
    const body = req.body || {};
    const patch = {};

    if (body.theme !== undefined) {
        const theme = String(body.theme);
        patch.theme = ["light", "dark", "system"].includes(theme) ? theme : "light";
    }
    // Accent is validated against the stylesheet's palette ids in userData;
    // this route only forwards the name.
    if (body.accent !== undefined) patch.accent = String(body.accent);
    // The glass look: a plain on/off. This route forwards only the fields it
    // names, so a setting that is not listed here is silently never saved.
    if (body.glass !== undefined) patch.glass = body.glass === true || body.glass === "true" || body.glass === "on";
    if (body.defaultHome !== undefined) patch.defaultHome = String(body.defaultHome);
    // The phone footer's order; userData keeps only known module ids.
    if (body.footerOrder !== undefined) patch.footerOrder = Array.isArray(body.footerOrder) ? body.footerOrder : [];
    if (body.font !== undefined) patch.favoriteFont = String(body.font);
    if (body.location !== undefined) patch.location = String(body.location);
    // The place is saved as a whole: label, coordinates and IANA zone. A
    // partial update would leave the label pointing somewhere the times are
    // not computed for.
    if (body.locationLat !== undefined) patch.locationLat = body.locationLat;
    if (body.locationLng !== undefined) patch.locationLng = body.locationLng;
    if (body.locationTimezone !== undefined) patch.locationTimezone = String(body.locationTimezone);
    if (body.calculationMethod !== undefined) patch.calculationMethod = Number(body.calculationMethod);
    // The first-time setup asks for the place, and with it chooses the method
    // usually followed there (services/prayerTimes.js), so a new reader's
    // times agree with their masjid's without a setting they would not know
    // to look for. Only asked for by the setup (`regionalMethod`), only for
    // a reader's first place, and never over a method they chose themselves.
    if (body.regionalMethod === true && patch.location && patch.calculationMethod === undefined) {
        const regional = prayerTimes.regionalMethod(patch.locationTimezone);
        if (regional !== null) {
            const current = await userData.getSettings(req).catch(() => null);
            const untouched = current && !current.location
                && prayerTimes.methodId(current.calculationMethod) === prayerTimes.DEFAULT_METHOD;
            if (untouched) patch.calculationMethod = regional;
        }
    }
    if (body.asrSchool !== undefined) patch.asrSchool = Number(body.asrSchool);
    if (body.timeFormat !== undefined) patch.timeFormat = String(body.timeFormat);
    // "male", "female" or empty; userData keeps nothing else.
    if (body.gender !== undefined) patch.gender = String(body.gender || "");
    // Whole days -2...+2; userData checks the range and drops anything else.
    if (body.hijriAdjustment !== undefined) patch.hijriAdjustment = Number(body.hijriAdjustment);
    if (body.primaryTranslation !== undefined) patch.primaryTranslation = String(body.primaryTranslation);

    // Interface typography. The font id is one of the fixed ids the settings
    // page offers (userData trims it); the two scales arrive as percents and
    // are clamped to 80-150 in userData so neither client nor a crafted
    // request can shrink the app to unreadable sizes.
    if (body.appFont !== undefined) patch.appFont = String(body.appFont);
    if (body.appFontSize !== undefined) patch.appFontSize = Number(body.appFontSize);
    if (body.quranFontSize !== undefined) patch.quranFontSize = Number(body.quranFontSize);
    if (body.translationFontSize !== undefined) patch.translationFontSize = Number(body.translationFontSize);

    // Reciter is validated against the live catalogue rather than trusted, for
    // the same reason /reciter validates: an unknown id would break playback
    // later with nothing to point at.
    if (body.reciter !== undefined && body.reciter !== "") {
        const reciter = String(body.reciter);
        if (!/^\d+$/.test(reciter)) return res.status(400).json({ error: "invalid-reciter" });
        const catalogue = await cachedJsonOrNull("https://quranapi.pages.dev/api/reciters.json").catch(() => null);
        if (catalogue && !catalogue[reciter]) return res.status(400).json({ error: "unknown-reciter" });
        patch.favoriteReciter = reciter;
    }

    // Editions arrive as the same combined "id:language:author" strings the EJS
    // form sends, so getFavoriteEditions keeps working unchanged.
    if (body.edition !== undefined) {
        const value = body.edition;
        patch.favoriteEdition = Array.isArray(value)
            ? value
            : (String(value).split(",").map((s) => s.trim()).filter(Boolean));
    }

    try {
        await userData.updateSettings(req, patch);
        res.json({ ok: true, patch });
    } catch (err) {
        console.error("api/settings POST:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// ---- Telegram: JSON equivalents of the redirect-only routes ----

app.post("/api/telegram/setup-code", requireLogin, async function(req, res){
    if (!botIsConfigured()) return res.status(503).json({ error: "bot-not-configured" });
    try {
        // Persist the toggle the user just flipped, so issuing a code does not
        // silently discard it - the same reason the EJS route does this.
        await saveTelegramPrefs(req, req.body);
        const code = makeVerifyCode();
        req.session.tgVerifyCode = code;
        req.session.tgVerifyCodeAt = Date.now();
        // The code is returned so the UI can show it if the user cannot see the
        // email, e.g. because Resend is in sandbox mode.
        res.json({ ok: true, code });
    } catch (err) {
        console.error("api/telegram/setup-code:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/telegram/chat-id", requireLogin, async function(req, res){
    if (!botIsConfigured()) return res.status(503).json({ error: "bot-not-configured" });
    try {
        await saveTelegramPrefs(req, req.body);

        const code = req.session.tgVerifyCode;
        const issuedAt = req.session.tgVerifyCodeAt || 0;
        if (!code || Date.now() - issuedAt > 15 * 60 * 1000) {
            return res.status(400).json({ error: "no-code" });
        }

        const result = await claimChatByCode(undefined, code);
        if (!result.chatId) {
            return res.status(400).json({ error: result.code || "no-messages" });
        }

        await userData.setTelegramChatId(req, result.chatId);
        // One-shot, so a stale code cannot rebind someone later.
        delete req.session.tgVerifyCode;
        delete req.session.tgVerifyCodeAt;

        res.json({ ok: true, chatId: result.chatId });
    } catch (err) {
        console.error("api/telegram/chat-id:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/telegram/test", requireLogin, async function(req, res){
    if (!botIsConfigured()) return res.status(503).json({ error: "bot-not-configured" });

    try {
        const chatId = await userData.getTelegramChatId(req);
        if (!chatId) return res.status(400).json({ error: "missing-chat" });

        const module = req.body.module;
        const known = notify.EVENT_KEYS.concat(["all"]);
        if (module && !known.includes(module)) return res.status(400).json({ error: "unknown-module" });

        const dateLabel = scheduler.dateLabelIn(
            (req.user.telegram && req.user.telegram.timezone) || "UTC", new Date()
        );

        const text = module
            ? await notify.buildModulePreview(req.user, module, { dateLabel })
            : `<b>Hasanath</b> — test message\n\nTelegram notifications are connected.`;
        // The preview is only null when the salah-timings module has no saved
        // place to calculate for; the module name itself is validated above.
        if (!text) return res.status(400).json({ error: "no-location" });

        const result = await sendTelegramMessage({ chatId, text });
        if (!result.sent) return res.status(502).json({ error: result.code || "send-failed" });
        res.json({ ok: true, module: module || "all" });
    } catch (err) {
        console.error("api/telegram/test:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Persists the notification preferences on their own, so the React settings page
// can save one toggle without posting the whole form. Same helper the EJS
// /settings route uses, so the two write identical state.
app.post("/api/telegram/prefs", requireLogin, async function(req, res){
    try {
        await saveTelegramPrefs(req, req.body);
        res.json({ ok: true });
    } catch (err) {
        console.error("api/telegram/prefs:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// ============================================================================
// JSON API: salah timings and the Islamic calendar.
//
// Timings come from Aladhan, computed at the reader's coordinates with the
// calculation method they chose. The old scraper only knew five city ids; this
// works for any place the geocoder can find.
// ============================================================================

// City/place search for the location pickers. Public: a signed-out visitor can
// change the location for the preview without an account.
app.get("/api/locations/search", async function(req, res){
    const query = String(req.query.q || "");
    if (query.trim().length < 2) return res.json({ locations: [] });
    try {
        res.json({ locations: await prayerTimes.searchLocations(query) });
    } catch (err) {
        console.error("api/locations/search:", err.message);
        res.status(502).json({ error: "unavailable" });
    }
});

// ---- Masjids nearby ----
//
// GET /api/masjids/nearby?lat=..&lng=..&radius=2000|5000|10000
// With coordinates (the phone's own position), masjids around that point.
// Without, around the place saved for prayer times; with neither, the page is
// told to ask for a location rather than being shown masjids in a city the
// reader never chose. Places come from OpenStreetMap (see services/masjids.js).
app.get("/api/masjids/nearby", masjidsLimiter, async function(req, res){
    try {
        const radius = masjids.radiusOf(req.query.radius);
        let latitude = Number(req.query.lat);
        let longitude = Number(req.query.lng);
        let source = "gps";
        let label = "";

        if (req.query.lat === undefined || req.query.lng === undefined || !masjids.validCoordinates(latitude, longitude)) {
            const settings = await userData.getSettings(req);
            const saved = await prayerTimes.resolveLocation(settings);
            if (!saved) return res.json({ needsLocation: true, masjids: [], radius, radii: masjids.RADII });
            latitude = saved.latitude;
            longitude = saved.longitude;
            label = saved.label || "";
            source = "saved";
        }

        const list = await masjids.nearby(latitude, longitude, radius);
        res.json({
            needsLocation: false,
            masjids: list,
            center: { latitude, longitude, label },
            source,
            radius,
            radii: masjids.RADII
        });
    } catch (err) {
        console.error("api/masjids/nearby:", err.message);
        // The map service is busy or unreachable: say so, so the page can offer a retry.
        res.status(502).json({ error: "unavailable" });
    }
});

app.get("/api/salah-timings", async function(req, res){
    try {
        const settings = await userData.getSettings(req);
        const location = await prayerTimes.resolveLocation(settings);
        const method = prayerTimes.methodId(settings.calculationMethod);
        const school = prayerTimes.schoolId(settings.asrSchool);
        const timeFormat = prayerTimes.timeFormatId(settings.timeFormat);

        // A new account has no saved place. Answer with the catalogues alone and
        // let the page ask for one, rather than silently calculating times for
        // a city the reader never chose.
        if (!location) {
            return res.json({
                needsLocation: true,
                location: "",
                latitude: null,
                longitude: null,
                timezone: "",
                method,
                suggestedMethod: null,
                school,
                timeFormat,
                dateKey: null,
                methods: prayerTimes.METHODS,
                asrSchools: prayerTimes.ASR_SCHOOLS,
                timeFormats: prayerTimes.TIME_FORMATS,
                details: null
            });
        }

        // The reader's local day, not the server's: a place far from the
        // deployment must still see its own "today". The client may pin an
        // explicit day; otherwise it is derived in the location's timezone.
        const requested = String(req.query.date || "");
        const dateKey = prayerTimes.isIsoDay(requested)
            ? requested
            : prayerTimes.dateKeyInTimeZone(location.timezone);

        const details = await prayerTimes.fetchTimings({
            latitude: location.latitude,
            longitude: location.longitude,
            method,
            school,
            dateKey,
            timezone: location.timezone,
            timeFormat,
            hijriAdjustment: settings.hijriAdjustment
        });
        if (!details) return res.status(502).json({ error: "unavailable" });

        res.json({
            needsLocation: false,
            location: location.label,
            latitude: location.latitude,
            longitude: location.longitude,
            timezone: details.timezone || location.timezone,
            method,
            // The method usually followed at this place, or null (the setup
            // says so beside the method in force).
            suggestedMethod: prayerTimes.regionalMethod(location.timezone),
            school,
            timeFormat,
            // The ISO day the server resolved or the client pinned, so the date
            // control can show exactly which day these cards belong to.
            dateKey: details.dateKey,
            // The picker renders these without a second round trip.
            methods: prayerTimes.METHODS,
            asrSchools: prayerTimes.ASR_SCHOOLS,
            timeFormats: prayerTimes.TIME_FORMATS,
            details
        });
    } catch (err) {
        console.error("api/salah-timings:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Scrape the special-days table. Shared by /calendar and /api/calendar.
async function fetchSpecialDays() {
    const response = await islamicFinderFetch(`https://www.islamicfinder.org/specialislamicdays`);
    const $ = cheerio.load(await response.text());
    const specialDays = [];

    $("#special-days-table tr").each((index, element) => {
        const month = $(element).find(".date-box .title span").text().trim();
        const day = $(element).find(".date-box .date span").text().trim();
        const event = $(element).find(".day-details h2 a").text().trim();
        const heading = $(element).find(".day-details h4").text();
        if (month && day && event) {
            specialDays.push({
                date: `${month} ${day}`,
                event,
                weekday: heading.split(",")[0].trim(),
                hijriDate: heading.split(",")[1] ? heading.split(",")[1].trim() : "",
                hijriYear: heading.split(",")[2] ? heading.split(",")[2].trim() : ""
            });
        }
    });
    return specialDays;
}

// Aladhan sends Gregorian days as DD-MM-YYYY. The calendar grid works with a
// real ISO date so it can shift it and read a weekday from it.
const CALENDAR_WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const CALENDAR_MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
];

function aladhanGregorianIso(gregorian) {
    const [day, month, year] = String(gregorian.date || "").split("-");
    if (!day || !month || !year) return "";
    return `${year}-${month}-${day}`;
}

app.get("/api/calendar", async function(req, res){
    try {
        const settings = await userData.getSettings(req);
        // The reader may have moved the Hijri date by a day or two to match
        // their local sighting. That moves the whole Gregorian ↔ Hijri mapping
        // on this page, not just today's label.
        const adjustment = prayerTimes.hijriAdjustmentValue(settings.hijriAdjustment);

        // ?month= and ?year= default to the current Hijri month (as the reader
        // counts it, so through the same adjustment), and the month name / year
        // labels are taken from the payload rather than computed, so they
        // always agree with the grid.
        let hijriMonth = parseInt(req.query.month, 10);
        let hijriYear = parseInt(req.query.year, 10);
        if (!hijriMonth || !hijriYear) {
            const today = await prayerTimes.hijriForDay(
                prayerTimes.dateKeyInTimeZone(settings.locationTimezone),
                adjustment
            );
            if (today) {
                if (!hijriMonth) hijriMonth = Number(today.month.number);
                if (!hijriYear) hijriYear = Number(today.year);
            }
        }
        if (!hijriMonth) hijriMonth = (await cachedJson('https://api.aladhan.com/v1/currentIslamicMonth')).data;
        if (!hijriYear) hijriYear = (await cachedJson('https://api.aladhan.com/v1/currentIslamicYear')).data;

        const json = await cachedJson(`https://api.aladhan.com/v1/hToGCalendar/${hijriMonth}/${hijriYear}`);

        const days = json.data.map((d) => {
            // A Hijri date that is one day ahead falls on the Gregorian day
            // before Aladhan's, so the Gregorian side moves back by the
            // adjustment. The Hijri day numbers themselves stay put.
            const isoDate = prayerTimes.shiftIsoDay(aladhanGregorianIso(d.gregorian), -adjustment);
            const date = new Date(isoDate + "T00:00:00Z");
            return {
                hijri: d.hijri.day,
                gregorian: date.getUTCDate(),
                weekday: CALENDAR_WEEKDAYS[date.getUTCDay()],
                date: isoDate,
                fullHijri: `${d.hijri.day} ${d.hijri.month.en} ${d.hijri.year}`
            };
        });

        // Pad the front so the first day lands under the right weekday column.
        const firstWeekday = days.length
            ? new Date(days[0].date + "T00:00:00Z").getUTCDay()
            : 0;

        const padded = Array(firstWeekday).fill(null).concat(days);
        const weeks = [];
        for (let i = 0; i < padded.length; i += 7) weeks.push(padded.slice(i, i + 7));

        // The Gregorian heading belongs to the shifted grid, so it is read from
        // the first cell rather than from the unadjusted payload.
        const firstDate = days.length ? new Date(days[0].date + "T00:00:00Z") : new Date();

        res.json({
            hijriMonth: json.data[0].hijri.month.en,
            hijriMonthNumber: hijriMonth,
            hijriYear: Number(hijriYear),
            gregorianMonth: CALENDAR_MONTHS[firstDate.getUTCMonth()],
            gregorianYear: firstDate.getUTCFullYear(),
            weeks,
            specialDays: await fetchSpecialDays()
        });
    } catch (err) {
        console.error("api/calendar:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Editions catalogue, fetched on demand rather than shipped with every settings
// response. No query returns the full grouped list; ?lang= returns one language;
// ?q= searches across all of them.
//
// The upstream read is already cached, so this is cheap; what it avoids is
// serialising 32KB on every settings load.
app.get("/api/editions", async function(req, res){
    try {
        const editionsJson = await cachedJsonOrNull("https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/editions.json");
        if (!editionsJson) return res.status(503).json({ error: "editions-unavailable" });

        const grouped = groupEditionsByLanguage(editionsJson);
        const q = String(req.query.q || "").trim().toLowerCase();
        const lang = String(req.query.lang || "");

        if (lang) {
            return res.json({ editions: grouped[lang] || [], languages: Object.keys(grouped).sort() });
        }

        if (q) {
            const hits = [];
            for (const [language, list] of Object.entries(grouped)) {
                for (const e of list) {
                    // Search the edition name as well as the author and
                    // language: the picker's visible label is the author, but
                    // callers may know an edition by its catalogue name.
                    if (`${e.author} ${e.name} ${language}`.toLowerCase().includes(q)) {
                        hits.push({ ...e, language });
                    }
                }
            }
            return res.json({ editions: hits.slice(0, 50), truncated: hits.length > 50 });
        }

        // Whatever is already memoised ships with the list, so opening the
        // picker a second time needs no preview requests at all.
        const previews = {};
        const allEditionNames = [];
        for (const list of Object.values(grouped)) {
            for (const edition of list) {
                allEditionNames.push(edition.name);
                const text = cachedEditionPreview(edition.name);
                if (text) previews[edition.name] = text;
            }
        }

        // Started, not awaited: the list answers immediately and the picker's
        // own chunk requests still take priority for anything on screen.
        warmEditionPreviews(allEditionNames);

        res.json({ groups: grouped, languages: Object.keys(grouped).sort(), previews });
    } catch (err) {
        console.error("api/editions:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Batch of first-ayah previews: ?names=a,b,c. The picker calls this as it
// renders rows, so the list is usable immediately and previews fill in behind
// it instead of holding the whole dropdown on 492 upstream reads.
app.get("/api/editions/previews", async function(req, res){
    const names = [...new Set(
        String(req.query.names || req.query.name || "")
            .split(",")
            .map((n) => n.trim())
            .filter(Boolean)
    )].slice(0, 40);
    if (!names.length) return res.status(400).json({ error: "invalid" });

    try {
        const texts = await mapWithConcurrency(names, 10, loadEditionPreview);
        const previews = {};
        names.forEach((name, index) => { previews[name] = texts[index]; });
        res.json({ previews });
    } catch (err) {
        console.error("api/editions/previews:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// ============================================================================
// Hadith module.
//
// The ten collections (six canonical books + three forties) are read from the
// same immutable cache the Quran module uses, split per section by
// scripts/seed-hadiths.js. Reading is public - like the Quran reader, only the
// per-user features (favourites, progress) would ever sit behind requireLogin.
// ============================================================================

const hadithStore = require("./utils/hadithStore.js");

// Bookmarks: coordinates only on the user ({ collection, number }); the list
// resolves texts from the same cached section documents the reader uses.
// Declared before the /:collection wildcard, which would otherwise capture
// the "bookmarks" segment.
const handleHadithBookmarks = async(req, res) => {
    try {
        const entries = await hadithStore.resolveBookmarks(req, req.user.bookmarkHadiths || []);
        const settings = await userData.getSettings(req);
        res.json({ ok: true, entries, favoriteFont: settings.favoriteFont || "QPC-Hafs" });
    } catch (err) {
        console.error("hadiths/bookmarks:", err.message);
        res.status(500).json({ error: "failed" });
    }
};

app.get("/api/hadiths/bookmarks", requireLogin, handleHadithBookmarks);

app.post("/api/hadiths/bookmarks/toggle", requireLogin, async function(req, res){
    const collection = String(req.body.collection || "");
    const number = parseInt(req.body.number, 10);
    if (!hadithStore.COLLECTIONS.some((c) => c.id === collection) || !Number.isInteger(number) || number < 1 || number > 20000) {
        return res.status(400).json({ error: "invalid-reference" });
    }
    try {
        const result = await userData.toggleHadithBookmark(req, { collection, number });
        res.json({ ok: true, bookmarked: result.bookmarked, collection, number });
    } catch (err) {
        console.error("hadiths/bookmarks/toggle:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Dua bookmarks: with the other private routes, in api/routes/privateData.js.
privateData.registerDuaBookmarks(app, privateDataDeps);

app.get("/api/hadiths/collections", async function(req, res){
    try {
        // Languages come from each collection's seeded manifest, so the cards
        // advertise only what is really offered (Tamil, for instance, exists
        // for Bukhari and Muslim only). Unseeded collections still list.
        const collections = await Promise.all(hadithStore.COLLECTIONS.map(async (c) => {
            const manifest = await hadithStore.getManifest(c.id);
            return {
                ...c,
                languages: manifest?.languages || [{ code: "eng", label: "English", dir: "ltr" }]
            };
        }));
        res.json({ collections });
    } catch (err) {
        console.error("api/hadiths/collections:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Where is hadith № N? Resolves to the section and page that hold it, so the
// reader can deep-link straight to it.
app.get("/api/hadiths/:collection/find", async function(req, res){
    try {
        const per = Math.min(50, Math.max(5, parseInt(req.query.per, 10) || 25));
        const hit = await hadithStore.findByNumber(req.params.collection, req.query.no, { per });
        if (!hit) return res.status(404).json({ error: "hadith-not-found" });
        res.json(hit);
    } catch (err) {
        console.error("api/hadiths/find:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// One collection's manifest: its sections, with the hadith-number range each
// covers - the client renders the section chips and pager from this.
app.get("/api/hadiths/:collection", async function(req, res){
    try {
        const collection = await hadithStore.getCollection(req.params.collection);
        if (!collection) return res.status(404).json({ error: "unknown-collection" });
        res.json(collection);
    } catch (err) {
        console.error("api/hadiths/collection:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// One page of one section, Arabic + the requested translation merged and
// ordered by number. lang falls back to English server-side.
app.get("/api/hadiths/:collection/section/:sectionId", async function(req, res){
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const per = Math.min(50, Math.max(5, parseInt(req.query.per, 10) || 25));
        const lang = String(req.query.lang || "eng");
        const section = await hadithStore.getSection(req.params.collection, req.params.sectionId, { page, per, lang });
        if (!section) return res.status(404).json({ error: "unknown-section" });
        // The Arabic face follows the user's Quran Font preference, the same
        // way the surah payload carries it.
        const settings = await userData.getSettings(req);
        res.json({ ...section, favoriteFont: settings.favoriteFont || "QPC-Hafs" });
    } catch (err) {
        console.error("api/hadiths/section:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// ============================================================================
// JSON auth for the React login / register / verify screens.
//
// The EJS routes render pages on every outcome. These return status codes and a
// message instead, but the underlying operations are the same functions: the
// same validation, the same OTP session fields, the same passport strategy. The
// email and password are never handled differently between the two.
// ============================================================================

const AUTH_MESSAGES = {
    'invalid-email': 'Enter a valid email address.',
    'weak-password': 'Password must be at least 8 characters.',
    'mismatch': 'Passwords do not match.',
    'duplicate': 'That email is already registered.',
    'invalid-credentials': 'Invalid email, username or password.',
    'invalid-code': 'That code is not correct.',
    'expired': 'That code has expired. Please register again.',
    'no-pending': 'Start by registering again.',
    'too-many-attempts': 'Too many incorrect attempts. Please register again.',
    'email-not-sent': 'We could not send a verification email. Please try again.',
    'terms-required': 'Please confirm that you agree to the Terms of Use and the Privacy Policy.',
    'google-unavailable': 'Google sign-in is not available right now. Please use your email and password.',
    'google-invalid': 'That Google sign-in could not be verified. Please try again.',
    'google-account-conflict': 'This email is already linked to a different Google account. Sign in with your email and password instead.',
    'app-sign-in-invalid': 'That sign-in link has expired or was already used. Tap "Continue with Google" again.',
    'account-suspended': 'This account has been suspended. If you think this is a mistake, write to support@hasanath.app.',
    // A signup the caps on Admin > Limits refuse is told why, and where to
    // write if it needs an account all the same.
    'signups-closed': 'Hasanath is not open for new signups right now. If you need an account, write to support@hasanath.app.',
    'signup-daily-limit': 'Hasanath has reached its signup limit for today. Please try again tomorrow, or write to support@hasanath.app.',
    'signup-weekly-limit': 'Hasanath has reached its signup limit for this week. Please try again later, or write to support@hasanath.app.'
};

// Every way into an account ends here: establish the session, fold in whatever
// the reader did while signed out, then drop the guest cookie. Login, password
// reset and the admin portal all used to clear the cookie on their own, and the
// React login route had lost the merge entirely - so a font or translation
// chosen on a signed-out screen vanished the moment the person signed in.
function completeSignIn(req, res, user) {
    req.logIn(user, async (err) => {
        if (err) return res.status(500).json({ error: "failed" });
        try {
            // An account made moments ago (a first Google sign-in) takes the
            // signed-out choices; an existing account keeps its own.
            // (The id's own time, not createdAt: Mongoose fills a missing
            // createdAt with "now" on load, which would make every old
            // account look new.)
            const created = user._id && typeof user._id.getTimestamp === 'function'
                ? user._id.getTimestamp().getTime()
                : 0;
            const isNew = created > 0 && Date.now() - created < 10 * 60 * 1000;
            await mergeGuestIntoUser(req, user, { isNew });
        } catch (mergeErr) {
            // A failed merge must not cost the person their sign-in.
            console.error("guest merge:", mergeErr.message);
        }
        userData.clearGuestCookie(req, res);
        res.json({ ok: true, username: user.username || null });
    });
}

// Attach a Google identity to an account that was found by its email address.
//
// This is safe because verifyIdToken() has already checked that Google proved
// the mailbox. An account already linked to a different Google identity is
// never overwritten: that would let one Google account take over another.
async function linkGoogleIdentity(user, identity) {
    if (user.googleId && user.googleId !== identity.sub) {
        const err = new Error("google-account-conflict");
        err.code = "google-account-conflict";
        throw err;
    }

    const updates = {};
    if (!user.googleId) updates.googleId = identity.sub;
    if (!user.emailVerifiedAt) updates.emailVerifiedAt = new Date();

    if (!Object.keys(updates).length) return user;
    await User.updateOne({ _id: user._id }, { $set: updates });
    Object.assign(user, updates);
    return user;
}

// The public client ID for the Google button. Only the client ID is exposed;
// the app uses a token flow, so there is no client secret to keep.
app.get("/api/auth/config", function(req, res){
    res.json({ googleClientId: String(process.env.GOOGLE_CLIENT_ID || "").trim() || null });
});

// Who a verified Google identity is in Hasanath: the linked account, the
// account with that email (which is then linked), or a new account. Shared by
// the website's Google button and the Android app's browser hand-off, so both
// follow exactly the same rules. Throws an error with .status and .code for
// every answer that is not a usable account.
async function accountForGoogle(identity) {
    const refuse = (status, code) => { const e = new Error(code); e.status = status; e.code = code; return e; };

    let user = await User.findOne({ googleId: identity.sub });
    if (!user) {
        user = await User.findOne({ email: identity.email });
        if (user) user = await linkGoogleIdentity(user, identity);
    }

    if (!user) {
        // The same signup-limit gate as the emailed-code signup: closed or
        // at a daily/weekly cap means no new account, whichever way it is
        // being created.
        try {
            const check = await limits.checkSignupAllowed(identity.email);
            if (!check.allowed) throw refuse(check.error === "signups-closed" ? 403 : 429, check.error);
        } catch (err) {
            if (err.status) throw err;
            // Matches /api/auth/register: a failed check does not block an
            // account, because the limits service is a guard, not the
            // source of truth.
            console.error("google signup limit check:", err.message);
        }

        try {
            const account = new User({
                email: identity.email,
                googleId: identity.sub,
                username: await allocateUsername(identity.email),
                emailVerifiedAt: new Date(),
                // Continuing with Google is stated to accept both documents
                // beside the button, the same promise the sign-up checkbox
                // records.
                termsAcceptedAt: new Date(),
                name: identity.name || undefined
            });
            // A Google account still gets a password record, filled with a
            // random value nobody is told. Without one, a later attempt to
            // sign in with this address and a typed password makes the
            // local strategy raise NoSaltValueStoredError, which surfaced
            // as "Request failed (500)" instead of the ordinary wrong-
            // password answer. "Forgot password?" can replace it later.
            await account.setPassword(crypto.randomBytes(32).toString("hex"));
            account.passwordless = true;
            user = await account.save();
        } catch (err) {
            // Two taps at once can race to create the same address. The
            // unique email index is the real guard; re-read the winner and
            // sign in to it.
            if (!err || err.code !== 11000) throw err;
            user = await User.findOne({ email: identity.email });
            if (user) user = await linkGoogleIdentity(user, identity);
            if (!user) throw err;
        }
    }

    if (user.suspended) throw refuse(403, "account-suspended");

    // Same bookkeeping as the emailed-code signup: if this address was on
    // the invitation list, note that it has now been used. Idempotent, so
    // signing in again changes nothing.
    earlyAccess.markSignedUp(user.email).catch((err) => console.error("invitation mark:", err.message));
    return user;
}

// Verify the Google credential in a request body. Answers the request itself
// and returns null when it is missing, invalid or Google is unreachable.
async function verifiedGoogleIdentity(req, res, label) {
    const clientId = String(process.env.GOOGLE_CLIENT_ID || "").trim();
    if (!clientId) { res.status(503).json({ error: "google-unavailable", message: AUTH_MESSAGES }); return null; }

    const credential = String((req.body || {}).credential || "");
    if (!credential) { res.status(400).json({ error: "google-invalid", message: AUTH_MESSAGES }); return null; }

    try {
        return await googleAuth.verifyIdToken(credential, clientId);
    } catch (err) {
        if (err.code === "google-invalid") {
            res.status(401).json({ error: "google-invalid", message: AUTH_MESSAGES });
        } else {
            console.error(label + " verify:", err.message);
            res.status(503).json({ error: "google-unavailable", message: AUTH_MESSAGES });
        }
        return null;
    }
}

function sendGoogleAccountError(res, err, label) {
    if (err && err.status) return res.status(err.status).json({ error: err.code, message: AUTH_MESSAGES });
    if (err && err.code === "google-account-conflict") {
        return res.status(409).json({ error: "google-account-conflict", message: AUTH_MESSAGES });
    }
    console.error(label + ":", err);
    res.status(500).json({ error: "failed" });
}

app.post("/api/auth/google", loginIpLimiter, async function(req, res){
    const identity = await verifiedGoogleIdentity(req, res, "api/auth/google");
    if (!identity) return;
    try {
        completeSignIn(req, res, await accountForGoogle(identity));
    } catch (err) {
        sendGoogleAccountError(res, err, "api/auth/google");
    }
});

// --- Google sign-in for the Android app --------------------------------------
// Google blocks its sign-in page inside a WebView, so the app opens
// /app-login in the phone's browser with a challenge (the SHA-256 of a secret
// only the app holds). The browser signs in with Google and posts here; the
// answer is a one-time code, which the browser hands to the app. The app then
// redeems the code together with its secret. See models/AppSignInCode.js.
const SIGN_IN_CODE_MINUTES = 5;
const base64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const sha256url = (text) => base64url(crypto.createHash("sha256").update(text).digest());
// A base64url SHA-256 is exactly 43 characters.
const CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

app.post("/api/auth/google/app-code", loginIpLimiter, async function(req, res){
    const challenge = String((req.body || {}).challenge || "");
    if (!CHALLENGE_PATTERN.test(challenge)) return res.status(400).json({ error: "app-sign-in-invalid", message: AUTH_MESSAGES });

    const identity = await verifiedGoogleIdentity(req, res, "api/auth/google/app-code");
    if (!identity) return;
    try {
        const user = await accountForGoogle(identity);
        const code = base64url(crypto.randomBytes(32));
        await AppSignInCode.create({
            codeHash: sha256url(code),
            challenge,
            user: user._id,
            expiresAt: new Date(Date.now() + SIGN_IN_CODE_MINUTES * 60 * 1000)
        });
        res.json({ ok: true, code });
    } catch (err) {
        sendGoogleAccountError(res, err, "api/auth/google/app-code");
    }
});

app.post("/api/auth/app-code", loginIpLimiter, async function(req, res){
    const code = String((req.body || {}).code || "");
    const verifier = String((req.body || {}).verifier || "");
    // The app's secret is 32 random bytes in base64url: 43 characters.
    if (!/^[A-Za-z0-9_-]{43}$/.test(code) || !/^[A-Za-z0-9_-]{43,128}$/.test(verifier)) {
        return res.status(400).json({ error: "app-sign-in-invalid", message: AUTH_MESSAGES });
    }
    try {
        // Deleted as it is read, so a code works once, and only together with
        // the secret whose hash it was issued for.
        const entry = await AppSignInCode.findOneAndDelete({
            codeHash: sha256url(code),
            challenge: sha256url(verifier),
            expiresAt: { $gt: new Date() }
        });
        if (!entry) return res.status(400).json({ error: "app-sign-in-invalid", message: AUTH_MESSAGES });
        const user = await User.findById(entry.user);
        if (!user) return res.status(400).json({ error: "app-sign-in-invalid", message: AUTH_MESSAGES });
        if (user.suspended) return res.status(403).json({ error: "account-suspended", message: AUTH_MESSAGES });
        completeSignIn(req, res, user);
    } catch (err) {
        console.error("api/auth/app-code:", err);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/auth/register", otpIpLimiter, resolveOtpTarget, otpEmailLimiter, async function(req, res){
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const confirm = String(req.body.cpassword || "");

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "invalid-email" });
    if (password.length < 8) return res.status(400).json({ error: "weak-password" });
    if (password !== confirm) return res.status(400).json({ error: "mismatch" });
    // The tick box on the sign-up form: agreement to the Terms of Use and the
    // Privacy Policy. Checked here too, so the form cannot be skipped.
    if (req.body.agree !== true) return res.status(400).json({ error: "terms-required", message: AUTH_MESSAGES });

    // Signup limits from the admin Limits page: closed, or a daily/weekly cap.
    // Checked here so we do not send an OTP that can never be used.
    try {
        const check = await limits.checkSignupAllowed(email);
        if (!check.allowed) {
            return res.status(check.error === "signups-closed" ? 403 : 429).json({ error: check.error, message: AUTH_MESSAGES });
        }
    } catch (err) {
        console.error("signup limit check:", err.message);
    }

    try {
        if (await User.exists({ email })) return res.status(409).json({ error: "duplicate" });
    } catch (err) {
        return res.status(500).json({ error: "failed" });
    }

    const code = emailService.makeOtp();
    const { hash, salt } = passwordUtil.createPasswordRecord(password);
    req.session.pendingSignup = {
        email, hash, salt,
        otpHash: emailService.hashOtp(code),
        expiresAt: Date.now() + 10 * 60 * 1000,
        attempts: 0,
        sentAt: Date.now(),
        // When the terms were agreed to; saved on the account once it exists.
        agreedAt: Date.now()
    };

    const sent = await emailService.sendOtpEmail({ to: email, code });
    if (!sent.ok) {
        // No half-started signup left behind: without a delivered code there is
        // nothing the user can do but retry.
        delete req.session.pendingSignup;
        return res.status(502).json({ error: "email-not-sent" });
    }

    res.json({ ok: true, email, message: AUTH_MESSAGES });
});

app.post("/api/auth/resend", otpIpLimiter, resolveOtpTarget, otpEmailLimiter, async function(req, res){
    const { ok, pending } = pendingSignup(req);
    if (!ok) return res.status(400).json({ error: "expired" });

    const elapsed = Date.now() - (pending.sentAt || 0);
    if (elapsed < OTP_RESEND_COOLDOWN_MS) {
        return res.status(429).json({
            error: 'cooldown',
            wait: Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsed) / 1000)
        });
    }

    const code = emailService.makeOtp();
    pending.otpHash = emailService.hashOtp(code);
    pending.sentAt = Date.now();
    pending.attempts = 0;
    req.session.pendingSignup = pending;

    const sent = await emailService.sendOtpEmail({ to: pending.email, code });
    if (!sent.ok) return res.status(502).json({ error: "email-not-sent" });
    res.json({ ok: true, message: AUTH_MESSAGES });
});

app.post("/api/auth/verify", async function(req, res){
    const code = String(req.body.code || "").replace(/\D/g, "");
    const { ok, pending, reason } = pendingSignup(req);

    if (!ok) return res.status(400).json({ error: reason === "expired" ? "expired" : "no-pending" });
    if (code.length !== 6) return res.status(400).json({ error: 'invalid-code' });

    if (!emailService.otpMatches(pending.otpHash, code)) {
        // Counted, so a 6-digit code cannot be brute-forced. 10^6 is small
        // enough that an unthrottled attacker would get through it.
        pending.attempts = (pending.attempts || 0) + 1;
        if (pending.attempts >= OTP_MAX_ATTEMPTS) {
            delete req.session.pendingSignup;
            return res.status(429).json({ error: "too-many-attempts" });
        }
        return res.status(400).json({
            error: "invalid-code",
            attemptsLeft: OTP_MAX_ATTEMPTS - pending.attempts,
            message: AUTH_MESSAGES
        });
    }

    try {
        const check = await limits.checkSignupAllowed(pending.email);
        if (!check.allowed) {
            delete req.session.pendingSignup;
            return res.status(check.error === "signups-closed" ? 403 : 429).json({ error: check.error, message: AUTH_MESSAGES });
        }
    } catch (err) {
        console.error("signup limit check:", err.message);
    }

    try {
        const user = await User.create({
            email: pending.email,
            hash: pending.hash,
            salt: pending.salt,
            username: await allocateUsername(pending.email),
            emailVerifiedAt: new Date(),
            termsAcceptedAt: pending.agreedAt ? new Date(pending.agreedAt) : new Date()
        });

        delete req.session.pendingSignup;
        // If this address was on the invitation list, note that it was used.
        earlyAccess.markSignedUp(user.email).catch((err) => console.error("invitation mark:", err.message));
        await mergeGuestIntoUser(req, user, { isNew: true });
        req.logIn(user, (err) => {
            if (err) return res.status(500).json({ error: "failed" });
            userData.clearGuestCookie(req, res);
            res.json({ ok: true, username: user.username });
        });
    } catch (err) {
        const isDuplicate = (err && err.code === 11000) || (err && err.name === "UserExistsError");
        if (isDuplicate) {
            delete req.session.pendingSignup;
            return res.status(409).json({ error: "duplicate" });
        }
        console.error("api/auth/verify:", err);
        res.status(500).json({ error: "failed" });
    }
});

app.post("/api/auth/login", loginIpLimiter, resolveLoginIdentifier, loginAccountLimiter, function(req, res, next){
    // resolveLoginIdentifier filled these from `identifier` (the SPA) or the
    // older `email` field, and mapped a username to its account's address.
    const identifier = req.loginIdentifier || "";
    if (!identifier) return res.status(401).json({ error: "invalid-credentials" });

    // createStrategy() reads req.body[usernameField]; point it at the resolved
    // address so a username login checks the password for the same account.
    req.body.email = req.loginEmail;

    passport.authenticate("local", function(err, user){
        if (err) return next(err);
        if (!user) return res.status(401).json({ error: "invalid-credentials" });
        // Said only after the password was right, so it tells nothing to
        // someone guessing at accounts.
        if (user.suspended) return res.status(403).json({ error: "account-suspended", message: AUTH_MESSAGES });

        // Fold anything the reader set while signed out into the account
        // before the guest cookie is cleared.
        completeSignIn(req, res, user);
    })(req, res, next);
});

// ---- Password reset --------------------------------------------------------
//
// Two steps, both in the session that asked for the reset:
//
//   /api/auth/forgot - mail a 6-digit code to the address
//   /api/auth/reset  - the code plus the new password
//
// Unlike signup, the account already exists, so /forgot must not become an
// address book for strangers: it answers the same way whether or not the email
// is registered, and only sends mail when it is. The per-session cooldown is
// only a UX guard; the per-address and per-IP limits on the route are what stop
// a fresh session from mailing an inbox over and over.

app.post("/api/auth/forgot", otpIpLimiter, resolveOtpTarget, otpEmailLimiter, async function(req, res){
    const email = String((req.body || {}).email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "invalid-email" });

    const previous = req.session.pendingReset;
    if (previous && previous.email === email) {
        const elapsed = Date.now() - (previous.sentAt || 0);
        if (elapsed < OTP_RESEND_COOLDOWN_MS) {
            return res.status(429).json({
                error: 'cooldown',
                wait: Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsed) / 1000)
            });
        }
    }

    let account = null;
    try {
        account = await User.findOne({ email }).select("_id email").lean();
    } catch (err) {
        console.error("api/auth/forgot lookup:", err.message);
        return res.status(500).json({ error: "failed" });
    }

    // Deliberately indistinguishable from the success path: telling an
    // anonymous caller "no such account" would leak who has an account here.
    if (!account) return res.json({ ok: true });

    const code = emailService.makeOtp();
    req.session.pendingReset = {
        userId: String(account._id),
        email,
        otpHash: emailService.hashOtp(code),
        expiresAt: Date.now() + 10 * 60 * 1000,
        attempts: 0,
        sentAt: Date.now()
    };

    const sent = await emailService.sendOtpEmail({ to: email, code, purpose: "reset" });
    if (!sent.ok) {
        // Leave nothing behind that could be completed without the code.
        delete req.session.pendingReset;
        return res.status(502).json({ error: "email-not-sent" });
    }

    res.json({ ok: true });
});

app.post("/api/auth/reset", async function(req, res){
    const body = req.body || {};
    const code = String(body.code || "").replace(/\D/g, "");
    const password = String(body.password || "");
    const confirm = String(body.cpassword || "");

    // Validate the new password before spending an attempt on the code, so a
    // mistyped confirmation does not count against the six digits.
    if (password.length < 8) return res.status(400).json({ error: "weak-password" });
    if (password !== confirm) return res.status(400).json({ error: "mismatch" });

    const { ok, pending, reason } = pendingReset(req);
    if (!ok) return res.status(400).json({ error: reason === "expired" ? "expired" : "no-pending" });
    if (code.length !== 6) return res.status(400).json({ error: "invalid-code" });

    if (!emailService.otpMatches(pending.otpHash, code)) {
        pending.attempts = (pending.attempts || 0) + 1;
        if (pending.attempts >= OTP_MAX_ATTEMPTS) {
            delete req.session.pendingReset;
            return res.status(429).json({ error: "too-many-attempts" });
        }
        req.session.pendingReset = pending;
        return res.status(400).json({
            error: "invalid-code",
            attemptsLeft: OTP_MAX_ATTEMPTS - pending.attempts
        });
    }

    try {
        const user = await User.findById(pending.userId);
        if (!user) {
            delete req.session.pendingReset;
            return res.status(400).json({ error: "no-pending" });
        }

        await user.setPassword(password);
        user.passwordless = undefined;
        await user.save();
        delete req.session.pendingReset;
        // A reset usually means the old password is no longer trusted, so
        // every earlier sign-in to this account ends here.
        await endSessionsFor(user.email, req.sessionID);
        if (user.suspended) return res.status(403).json({ error: "account-suspended", message: AUTH_MESSAGES });

        // The mailbox just proved ownership, so signing in here is the same
        // promise the login form makes - no extra round trip through /login.
        completeSignIn(req, res, user);
    } catch (err) {
        console.error("api/auth/reset:", err.message);
        res.status(500).json({ error: "failed" });
    }
});

// Sign out. The React app cannot POST to /logout: the frontend's vercel.json
// only forwards /api/* to this backend, so a plain form action would be
// swallowed by the SPA catch-all and return index.html - i.e. Sign out would
// silently do nothing. Every write the client makes must live under /api.
app.post("/api/auth/logout", function(req, res){
    req.logout((err) => {
        if (err) return res.status(500).json({ error: "failed" });
        // Destroy the session rather than just clearing req.session: a session
        // that survives logout can still be resumed with its cookie.
        if (req.session && typeof req.session.destroy === "function") {
            req.session.destroy(() => res.json({ ok: true }));
            return;
        }
        res.json({ ok: true });
    });
});

// ---- Everything else redirects to the frontend -----------------------------
//
// The React SPA is the only user-facing surface; this backend serves /api/*.
// A bare path reaching here used to be server-rendered, so old links are still
// out there - /posts, /surah/18, /u/umirfan29 in anything shared or bookmarked.
//
// Redirect rather than 404 so those keep working. Uses FRONTEND_URL when set,
// and otherwise derives it, so local development redirects to Vite instead of
// bouncing the developer to production.
//
// POSTs are NOT redirected: a 302 turns them into GETs and silently discards
// the body, which is how the old form handlers quietly lost data. Those now
// return 405 with a pointer to the JSON endpoint.
const FRONTEND_URL = (
    process.env.FRONTEND_URL ||
    (process.env.NODE_ENV === "production"
        ? "https://hasanath.app"
        : "http://localhost:5173")
).replace(/\/+$/, "");

// ---- Android App Links -----------------------------------------------------
//
// Share links that already went out point at this host (/post/..., /u/...).
// Android only opens them in the Hasanath app if this host serves the app's
// signing certificate here, and it does NOT follow redirects for this file,
// so it is answered directly rather than by the catch-all below.
// Three signatures: the key Google Play signs the app with now, the key it
// signed with before that one was upgraded, and the upload key (the APK on
// the website). The one in use must be listed or links open in the browser
// instead of the app, and Android leaves "Supported web addresses" switched
// off. Play Console shows the key in use, and this list ready to copy, under
// Protected with Play > Play app signing: when the key is upgraded there, add
// the new one here and in public/.well-known/assetlinks.json.
const ANDROID_APP_LINKS = [{
    relation: ["delegate_permission/common.handle_all_urls"],
    target: {
        namespace: "android_app",
        package_name: "app.hasanath",
        sha256_cert_fingerprints: [
            // Google Play app signing key, in use
            "87:2A:6E:4D:D0:65:95:FC:7A:E7:B1:F1:C1:89:79:11:EB:8B:A6:DD:D1:1F:F5:6B:A2:94:8C:40:34:E4:AC:91",
            // Google Play app signing key before the upgrade
            "A5:35:BD:22:55:8E:1D:3D:FB:FB:84:D5:6F:F7:80:23:89:86:7D:C6:CD:7A:2A:CC:69:2A:88:E4:D3:C5:2E:78",
            // Upload key (hasanath-release.jks), used for the website APK
            "07:CF:2A:43:BF:D9:F5:B6:FC:B3:46:47:29:9E:D8:17:59:F9:80:35:D3:81:D3:2F:75:1A:47:0F:0E:18:6E:53"
        ]
    }
}];

app.get("/.well-known/assetlinks.json", function(req, res){
    res.set("Access-Control-Allow-Origin", "*");
    res.json(ANDROID_APP_LINKS);
});

// Is the key the app is signed with still on that list? Every copy of the app
// says which key it carries; one that is in use and not listed is shown at
// the top of Admin > Overview and emailed to the admins, so a key Google Play
// has changed is noticed before readers find their links opening in the
// browser (routes/signingKeys.js, services/signingKeys.js).
require("./routes/signingKeys.js").register(app, {
    requireLogin, requireAdmin, signingKeyLimiter, appLinks: ANDROID_APP_LINKS
});

app.use(function(req, res){
    // Unknown API path: JSON 404, never a redirect. The client is expecting
    // JSON and reports a parse failure on an HTML body.
    if (req.path === "/api" || req.path.startsWith("/api/")) {
        return res.status(404).json({ error: "not-found", path: req.path });
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
        return res.status(405).json({
            error: "method-not-allowed",
            hint: "This backend serves the JSON API under /api. Use the React frontend.",
            path: req.path
        });
    }

    res.redirect(302, FRONTEND_URL + req.originalUrl);
});

// Last middleware: anything a route threw reaches here now that handlers are
// wrapped (see wrapAsyncHandler at the top). Always JSON, so the client can
// show the message instead of a bare "Request failed (500)".
app.use(function(err, req, res, next) {
    console.error("api error:", req.method, req.originalUrl, "-", (err && err.stack) || err);
    if (res.headersSent) return next(err);

    const status = Number(err && (err.status || err.statusCode)) || 500;
    res.status(status).json({
        error: status === 500 ? "server-error" : (err.code || "request-failed"),
        message: status === 500
            ? "Something went wrong. Please try again."
            : (err.message || "Request failed.")
    });
});
