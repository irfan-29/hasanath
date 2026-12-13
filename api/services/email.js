// One-time-password email delivery.
//
// Two transports, because they suit different situations:
//
//   gmail   - sends from a plain Gmail address over SMTP. Needs no domain and no
//             third-party account, but requires 2FA plus an App Password on that
//             Gmail, and consumer Gmail is capped around 500 messages/day. There
//             is no SPF/DKIM for the domain, so some mail lands in spam.
//
//   resend  - needs a domain you control and have verified in the Resend
//             dashboard. Better deliverability and far higher limits;
//             `onboarding@resend.dev` only ever delivers to the account's own
//             inbox, which is fine for local testing and useless for signups.
//
// EMAIL_PROVIDER picks one; "auto" prefers Gmail when its App Password is set
// and falls back to Resend, so a half-finished configuration still works.
//
// Sending the OTP is the part of signup that reaches outside the app, so it is
// isolated here: the routes above only care whether a code was sent, not how.
//
// It never throws on send failure. A signup must not be reported as failed
// because a mail provider hiccupped - the account is still unverified, so
// returning false lets the caller offer a resend instead of a dead end.

const crypto = require("crypto");
const { compose } = require("./emailTemplate.js");

const PROVIDER = (process.env.EMAIL_PROVIDER || "auto").toLowerCase();

const GMAIL_USER = process.env.GMAIL_USER || "";
// Google shows app passwords in groups of four with spaces and expects them
// without, so they are stripped here rather than trusting users to paste right.
const GMAIL_APP_PASSWORD = String(process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
const GMAIL_FROM_NAME = process.env.GMAIL_FROM_NAME || "Hasanath";

const RESEND_API_KEY = process.env.RESEND_API_KEY || "";
const RESEND_FROM = process.env.RESEND_FROM || "Hasanath <onboarding@resend.dev>";

// onboarding@resend.dev only delivers to the account's own email, which is fine
// for local testing and useless in production. Catch that misconfiguration
// early rather than silently dropping every OTP.
function resendIsSandbox() {
    return /@resend\.dev>\s*$/.test(RESEND_FROM);
}

function resolvedProvider() {
    if (PROVIDER === "gmail" || PROVIDER === "resend") return PROVIDER;
    if (GMAIL_USER && GMAIL_APP_PASSWORD) return "gmail";
    if (RESEND_API_KEY) return "resend";
    return "none";
}

function isConfigured() {
    const provider = resolvedProvider();
    if (provider === "gmail") return Boolean(GMAIL_USER && GMAIL_APP_PASSWORD);
    if (provider === "resend") return Boolean(RESEND_API_KEY);
    return false;
}

/** Human-readable misconfiguration, or null when the transport looks usable. */
function warning() {
    const provider = resolvedProvider();
    if (provider === "none") {
        return "No email transport configured (set GMAIL_APP_PASSWORD or RESEND_API_KEY)";
    }
    if (provider === "gmail" && !GMAIL_USER) return "EMAIL_PROVIDER=gmail but GMAIL_USER is not set";
    if (provider === "gmail" && !GMAIL_APP_PASSWORD) {
        return "EMAIL_PROVIDER=gmail but GMAIL_APP_PASSWORD is not set (a Google App Password, spaces removed)";
    }
    if (provider === "resend" && !RESEND_API_KEY) return "EMAIL_PROVIDER=resend but RESEND_API_KEY is not set";
    if (provider === "resend" && resendIsSandbox()) {
        return "RESEND_FROM is still onboarding@resend.dev - that only delivers to your own inbox";
    }
    return null;
}

/**
 * A 6-digit numeric code from a CSPRNG.
 *
 * Math.random() is not acceptable here: the code is a one-shot bearer token for
 * an account, and a predictable sequence lets someone claim an email they do
 * not own.
 */
function makeOtp() {
    // Rejection sampling, so every digit is equally likely. % 10 alone biases the
    // low digits whenever 2^32 is not a multiple of 10.
    let n;
    do {
        n = crypto.randomBytes(4).readUInt32BE(0);
    } while (n >= 4294967296 - (4294967296 % 1000000));
    return String(n % 1000000).padStart(6, "0");
}

/**
 * Hash an OTP for storage. A database or session-store read should not be
 * enough to log someone in, so the plaintext code is never persisted.
 */
function hashOtp(code) {
    return crypto.createHash("sha256").update(String(code)).digest("hex");
}

/** Constant-time comparison of two hex digests. */
function otpMatches(storedHash, candidate) {
    if (!storedHash) return false;
    const a = Buffer.from(String(storedHash), "utf8");
    const b = Buffer.from(hashOtp(candidate), "utf8");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

let resendClient = null;
function resend() {
    if (!resendClient) {
        const { Resend } = require("resend");
        resendClient = new Resend(RESEND_API_KEY);
    }
    return resendClient;
}

// One pooled SMTP connection, created lazily. Gmail rejects auth from unexpected
// hosts, so the transport is reused across sends rather than dialling per OTP.
let gmailTransport = null;
function gmail() {
    if (!gmailTransport) {
        const nodemailer = require("nodemailer");
        gmailTransport = nodemailer.createTransport({
            host: "smtp.gmail.com",
            port: 465,
            secure: true,
            auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD },
            // Keep the connection warm between the rare sends this app makes.
            pool: true,
            maxConnections: 1,
        });
    }
    return gmailTransport;
}

// Two codes leave this app: the signup confirmation and the password reset.
// They carry different consequences, so the words differ - a reset mail that
// said "no account was created" would be alarming and wrong. Both are laid
// out by emailTemplate.compose(), like every other email the app sends.
function messageFor(code, purpose) {
    if (purpose === "reset") {
        return compose({
            subject: `${code} is your Hasanath password reset code`,
            heading: "Reset your password",
            lines: ["Use this code to choose a new password for your Hasanath account:"],
            code,
            after: ["It expires in 10 minutes. Enter it in the app to continue."],
            note: "If you did not ask to reset your password, you can ignore this email. Your current password still works."
        });
    }

    if (purpose === "confirm") {
        return compose({
            subject: `${code} is your Hasanath confirmation code`,
            heading: "Confirm it is you",
            lines: ["Use this code to confirm a change to your Hasanath account:"],
            code,
            after: ["It expires in 10 minutes. Enter it in the app to continue."],
            note: "The app asks for this before a username or password is changed, or an account is deleted. If you did not ask for it, do not share the code. Nothing changes without it."
        });
    }

    return compose({
        subject: `${code} is your Hasanath verification code`,
        heading: "Verify your email",
        lines: ["Use this code to finish creating your Hasanath account:"],
        code,
        after: ["It expires in 10 minutes."],
        note: "If you did not try to create an account, you can ignore this email. No account was created."
    });
}

async function sendViaGmail({ to, code, purpose }) {
    const info = await gmail().sendMail({
        from: `"${GMAIL_FROM_NAME}" <${GMAIL_USER}>`,
        to,
        ...messageFor(code, purpose),
    });
    if (!info || !info.messageId) throw new Error("Gmail accepted the message but returned no id");
    return true;
}

async function sendViaResend({ to, code, purpose }) {
    const { error } = await resend().emails.send({
        from: RESEND_FROM,
        to: [to],
        ...messageFor(code, purpose),
    });
    if (error) throw new Error(error.message || "Resend rejected the send");
    return true;
}

// Development-only escape hatch. Without it the signup flow cannot be exercised
// locally, because the code is emailed and neither transport is configured
// there.
//
// Gated on BOTH flags, and the environment test is an ALLOWLIST rather than
// "anything that is not production". The first version read
//
//     OTP_DEV_ECHO === "true" && NODE_ENV !== "production"
//
// which is exactly backwards for this app: it runs on Vercel, where NODE_ENV is
// commonly UNSET. An unset NODE_ENV is not "production", so that comparison was
// true and the code was printed to the logs - a working test and a confirmed
// leak, since running with NODE_ENV unset is the realistic deploy case.
//
// Now it only unlocks when NODE_ENV is positively known to be development or
// test. Everything else, including unset, refuses.
function devEchoEnabled() {
    const env = String(process.env.NODE_ENV || "").toLowerCase();
    return process.env.OTP_DEV_ECHO === "true" && (env === "development" || env === "test");
}

/**
 * Deliver an OTP.
 *
 * Returns { ok, reason } rather than a bare boolean, because the two failure
 * modes need different fixes and the caller should be able to tell them apart:
 *
 *   not-configured - nobody set up an email transport. Operator's problem.
 *   send-failed    - transport exists but the provider refused. Usually an
 *                    invalid or revoked App Password.
 *
 * Never throws: the caller can offer a resend but cannot handle an exception.
 */
async function sendOtpEmail({ to, code, purpose }) {
    const provider = resolvedProvider();

    if (!isConfigured()) {
        if (devEchoEnabled()) {
            console.warn(`email: no transport configured - DEV ONLY, ${purpose === "reset" ? "reset " : purpose === "confirm" ? "confirmation " : ""}code for ${to}: ${code}`);
            return { ok: true, reason: "dev-echo" };
        }
        const problem = warning() || "no transport configured";
        console.error(`email: NOT CONFIGURED - OTP not sent. ${problem}`);
        return { ok: false, reason: "not-configured" };
    }

    try {
        provider === "gmail"
            ? await sendViaGmail({ to, code, purpose })
            : await sendViaResend({ to, code, purpose });
        return { ok: true, reason: null };
    } catch (err) {
        // Gmail reports 535 for a wrong/revoked App Password and 534 when 2FA is
        // off; both are misconfiguration rather than a transient fault, so name
        // them instead of logging a bare failure the operator has to decode.
        let hint = "";
        if (err && err.responseCode === 535) {
            hint = " - Gmail rejected the App Password. Regenerate it at myaccount.google.com/apppasswords and update Vercel.";
        } else if (err && err.responseCode === 534) {
            hint = " - Gmail requires 2-Step Verification to be on before App Passwords will work.";
        } else if (err && err.responseCode === 421) {
            hint = " - Gmail is temporarily blocking this sign-in. Wait a few minutes and retry.";
        }
        console.error(`email: ${provider} SEND FAILED - ${err.message}${hint}`);
        return { ok: false, reason: "send-failed" };
    }
}

/** Release pooled SMTP sockets. Used by scripts and tests; harmless otherwise. */
function close() {
    if (gmailTransport && typeof gmailTransport.close === "function") {
        gmailTransport.close();
        gmailTransport = null;
    }
}

async function sendEmail({ to, subject, text, html }) {
    const provider = resolvedProvider();
    if (!isConfigured()) {
        if (devEchoEnabled()) {
            console.warn(`email: no transport configured - DEV ONLY, email to ${to}: ${subject}`);
            return { ok: true, reason: "dev-echo" };
        }
        const problem = warning() || "no transport configured";
        console.error(`email: NOT CONFIGURED - email not sent. ${problem}`);
        return { ok: false, reason: "not-configured" };
    }

    const fromGmail = `"${GMAIL_FROM_NAME}" <${GMAIL_USER}>`;
    try {
        if (provider === "gmail") {
            const info = await gmail().sendMail({
                from: fromGmail,
                to,
                subject,
                text,
                html: html || text
            });
            if (!info || !info.messageId) throw new Error("Gmail accepted the message but returned no id");
        } else {
            const { error } = await resend().emails.send({
                from: RESEND_FROM,
                to: [to],
                subject,
                text,
                html: html || text
            });
            if (error) throw new Error(error.message || "Resend rejected the send");
        }
        return { ok: true, reason: null };
    } catch (err) {
        console.error("email: SEND FAILED -", err.message);
        return { ok: false, reason: "send-failed" };
    }
}

module.exports = {
    isConfigured,
    resolvedProvider,
    warning,
    close,
    devEchoEnabled,
    makeOtp,
    hashOtp,
    otpMatches,
    sendOtpEmail,
    sendEmail,
    // Exposed for tests.
    _messageFor: messageFor,
};