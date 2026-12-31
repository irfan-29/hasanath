// Rate limits for the paths that create side effects: sign-in, code emails and
// posts.
//
// Two dimensions wherever it applies, because they stop different attacks:
//
//   loginIpLimiter      - one source cannot spray guesses across many accounts.
//   loginAccountLimiter - many sources cannot focus on one account. The key is
//                         the account's email, resolved from either the email or
//                         the username the visitor typed, so alternating between
//                         the two does not double the budget.
//
// Only failures are counted (skipSuccessfulRequests): a person who signs in
// normally never approaches the limit, while a password-guessing loop trips it.
// Both counters live in Mongo through MongoRateLimitStore, since Vercel gives
// every invocation a fresh process and an in-memory counter would reset on each
// cold start.

const { rateLimit, ipKeyGenerator } = require("express-rate-limit");
const limits = require("../services/limits.js");
const postModeration = require("../services/postModeration.js");
const { MongoRateLimitStore } = require("../utils/rateLimitStore.js");

const WINDOW_MS = 15 * 60 * 1000;

// A shared office/NAT address can legitimately produce several failed logins,
// so the IP ceiling is looser than the per-account one.
const IP_MAX_FAILURES = 30;

// Ten wrong passwords in fifteen minutes is far beyond a mistyping human and
// still short enough that a motivated guesser makes no progress.
const ACCOUNT_MAX_FAILURES = 10;

// Every limiter answers the same way, with a machine-readable wait so the client
// can say how long to pause instead of just "try later". `scope` says which
// limit fired; it helps while debugging and is harmless to expose.
function tooManyAttempts(scope, windowMs) {
    return function handler(req, res) {
        const resetTime = req.rateLimit && req.rateLimit.resetTime;
        const retryAfter = resetTime instanceof Date
            ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
            : Math.ceil(windowMs / 1000);
        res.status(429)
            .set("Retry-After", String(retryAfter))
            .json({ error: "rate-limited", scope, retryAfter });
    };
}

const loginIpLimiter = rateLimit({
    windowMs: WINDOW_MS,
    limit: IP_MAX_FAILURES,
    skipSuccessfulRequests: true,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    store: new MongoRateLimitStore("login-ip:"),
    handler: tooManyAttempts("ip", WINDOW_MS)
});

const loginAccountLimiter = rateLimit({
    windowMs: WINDOW_MS,
    limit: ACCOUNT_MAX_FAILURES,
    skipSuccessfulRequests: true,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    store: new MongoRateLimitStore("login-account:"),
    // resolveLoginIdentifier runs first and leaves both fields on the request.
    // An empty identifier falls back to the IP, using the helper the library
    // requires for IPv6 subnetting.
    keyGenerator: (req) => req.loginEmail || req.loginIdentifier || ipKeyGenerator(req.ip || ""),
    handler: tooManyAttempts("account", WINDOW_MS)
});

// --- One-time-code emails ---------------------------------------------------
//
// Sign-up, resend and forgot-password all make the server send mail. Their
// 30-second cooldown lives in the visitor's session, which anyone can drop by
// clearing cookies, so it cannot be the only guard: a loop could mail-bomb an
// address and burn the Resend quota. These counters are keyed on the recipient
// and the source IP and stored in Mongo, so a fresh session changes nothing.
//
// Every request counts here, successful send or not. The emails are the scarce
// resource, and counting the request (not the delivery) keeps the check a
// single atomic increment before any work happens.
const OTP_WINDOW_MS = 60 * 60 * 1000;

// Five messages an hour still allows a sign-up plus a few resends, while
// capping what one address can be made to receive.
const OTP_EMAIL_MAX = 5;

// A shared connection can hold several people signing up; the per-address cap
// is what actually protects an inbox.
const OTP_IP_MAX = 20;

// The address a code-email route is about to write to: the form field for
// register/forgot, the pending sign-up for resend (which has no body field).
function resolveOtpTarget(req, res, next) {
    const body = req.body || {};
    const pending = (req.session && req.session.pendingSignup) || {};
    req.emailTarget = String(body.email || pending.email || "").trim().toLowerCase();
    return next();
}

const otpIpLimiter = rateLimit({
    windowMs: OTP_WINDOW_MS,
    limit: OTP_IP_MAX,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    store: new MongoRateLimitStore("otp-ip:"),
    handler: tooManyAttempts("otp-ip", OTP_WINDOW_MS)
});

const otpEmailLimiter = rateLimit({
    windowMs: OTP_WINDOW_MS,
    limit: OTP_EMAIL_MAX,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    store: new MongoRateLimitStore("otp-email:"),
    keyGenerator: (req) => req.emailTarget || ipKeyGenerator(req.ip || ""),
    handler: tooManyAttempts("otp-email", OTP_WINDOW_MS)
});

// --- Posts ------------------------------------------------------------------
//
// Every published post fans out to every Telegram subscriber, so the cost of one
// post is not the size of the request - it is the size of the audience. Five an
// hour is more than a person reflecting needs and far below what a spam loop
// wants. Posting needs a signed-in account, so the limits are per account;
// there is no per-IP limit, which could only punish people sharing a network.
//
// Only successful posts count (skipFailedRequests): a rejected empty post never
// reached anybody, so it should not spend the allowance.
const POST_WINDOW_MS = 60 * 60 * 1000;

// How many posts an account may make in an hour is set on the admin Limits
// page (postsPerUserPerHour), so it is read per request rather than fixed
// here. The limiter is skipped when that limit is switched off, and for
// admins, who post the announcements. The gap between posts, the app-wide
// daily cap and "posting closed" are checked in services/limits.js, because a
// rate limiter's window cannot change from one request to the next.
const postAccountLimiter = rateLimit({
    windowMs: POST_WINDOW_MS,
    limit: async () => {
        const perHour = await limits.get("postsPerUserPerHour");
        return perHour === null ? Number.MAX_SAFE_INTEGER : Math.max(1, perHour);
    },
    skip: async (req) => postModeration.isAdmin(req.user) || (await limits.get("postsPerUserPerHour")) === null,
    skipFailedRequests: true,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    store: new MongoRateLimitStore("post-account:"),
    // requireLogin runs before this limiter, so an account id is always present.
    // The fallback keeps a misordered mount failing closed on the IP rather than
    // sharing one "undefined" bucket between every visitor.
    keyGenerator: (req) => (req.user && req.user._id ? String(req.user._id) : ipKeyGenerator(req.ip || "")),
    handler: tooManyAttempts("post-account", POST_WINDOW_MS)
});

const CONTACT_WINDOW_MS = 60 * 60 * 1000;
const CONTACT_ACCOUNT_MAX = 5;

const contactAccountLimiter = rateLimit({
    windowMs: CONTACT_WINDOW_MS,
    limit: CONTACT_ACCOUNT_MAX,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    store: new MongoRateLimitStore("contact-account:"),
    keyGenerator: (req) => (req.user && req.user._id ? String(req.user._id) : ipKeyGenerator(req.ip || "")),
    handler: tooManyAttempts("contact-account", CONTACT_WINDOW_MS)
});

// --- Masjids nearby ----------------------------------------------------------
//
// Each uncached lookup asks OpenStreetMap's shared, donated Overpass service a
// question. A person changing the distance a few times needs a handful of
// requests; nobody needs dozens. This keeps one visitor (or a script) from
// spending that service's goodwill in the app's name.
const MASJIDS_WINDOW_MS = 10 * 60 * 1000;
const MASJIDS_MAX = 40;

const masjidsLimiter = rateLimit({
    windowMs: MASJIDS_WINDOW_MS,
    limit: MASJIDS_MAX,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    store: new MongoRateLimitStore("masjids:"),
    keyGenerator: (req) => (req.user && req.user._id ? String(req.user._id) : ipKeyGenerator(req.ip || "")),
    handler: tooManyAttempts("masjids", MASJIDS_WINDOW_MS)
});

// --- The API as a whole ------------------------------------------------------
//
// The limits above protect particular actions. These two put a ceiling on
// everything else, so that a script cannot spend the month's hosting allowance
// by calling ordinary endpoints in a loop.
//
// They are kept in this server's memory, not in MongoDB like the others. A
// database write on every single request would slow the whole app down and
// use up the very allowance being protected. The cost of memory is that each
// running server keeps its own count, so the real ceiling is a little higher
// than the number below when several are running; that is fine for a ceiling
// whose job is to stop floods, not to meter people.
//
// A person using the app makes a few requests per page. 300 in five minutes is
// far above that and far below what a script wants.
//
// Visitors who are not signed in can only be counted by network address, and
// one address is often many people (an office, a mobile carrier, a campus).
// Their ceiling is therefore three times higher, so a busy shared address is
// not mistaken for one greedy visitor.
const API_WINDOW_MS = 5 * 60 * 1000;
const API_MAX = 300;
const API_MAX_PER_ADDRESS = 900;
const WRITE_WINDOW_MS = 60 * 1000;
const WRITE_MAX = 60;
const WRITE_MAX_PER_ADDRESS = 120;

// Signed in: counted per account, so people behind one shared address (an
// office, a mobile carrier) do not use up each other's allowance.
function visitorKey(req) {
    return req.user && req.user._id ? "u:" + String(req.user._id) : ipKeyGenerator(req.ip || "");
}

// The scheduler's own calls are signed and arrive on a fixed timetable; they
// are not a visitor and must never be turned away.
function isSchedulerCall(req) {
    return req.path.startsWith("/qstash/") || req.originalUrl.startsWith("/api/qstash/");
}

const signedIn = (req) => Boolean(req.user && req.user._id);

const apiLimiter = rateLimit({
    windowMs: API_WINDOW_MS,
    limit: (req) => (signedIn(req) ? API_MAX : API_MAX_PER_ADDRESS),
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: visitorKey,
    skip: isSchedulerCall,
    handler: tooManyAttempts("api", API_WINDOW_MS)
});

// Anything that changes data: a tighter ceiling, on top of the one above.
const writeLimiter = rateLimit({
    windowMs: WRITE_WINDOW_MS,
    limit: (req) => (signedIn(req) ? WRITE_MAX : WRITE_MAX_PER_ADDRESS),
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: visitorKey,
    skip: (req) => isSchedulerCall(req) || req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS",
    handler: tooManyAttempts("writes", WRITE_WINDOW_MS)
});

// --- The Android app's signing key -------------------------------------------
//
// Each copy of the app says which key it is signed with, about once a week
// (services/signingKeys.js). Nobody has to be signed in for it, so a script
// could post made-up keys; this keeps one source to a handful of reports an
// hour. An account needs very few. An address is often many phones (a mobile
// carrier), so it is allowed more. A report turned away is not lost: the app
// sends it again the next time it is opened.
const SIGNING_KEY_WINDOW_MS = 60 * 60 * 1000;
const SIGNING_KEY_MAX = 6;
const SIGNING_KEY_MAX_PER_ADDRESS = 60;

const signingKeyLimiter = rateLimit({
    windowMs: SIGNING_KEY_WINDOW_MS,
    limit: (req) => (signedIn(req) ? SIGNING_KEY_MAX : SIGNING_KEY_MAX_PER_ADDRESS),
    standardHeaders: "draft-7",
    legacyHeaders: false,
    store: new MongoRateLimitStore("signing-key:"),
    keyGenerator: visitorKey,
    handler: tooManyAttempts("signing-key", SIGNING_KEY_WINDOW_MS)
});

module.exports = {
    apiLimiter,
    writeLimiter,
    API_MAX,
    API_MAX_PER_ADDRESS,
    WRITE_MAX,
    WRITE_MAX_PER_ADDRESS,
    masjidsLimiter,
    loginIpLimiter,
    loginAccountLimiter,
    otpIpLimiter,
    otpEmailLimiter,
    postAccountLimiter,
    contactAccountLimiter,
    signingKeyLimiter,
    resolveOtpTarget
};
