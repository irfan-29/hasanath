// Re-proving who holds a session before a change that cannot be taken back:
// a new username, a new password, deleting the account.
//
// The proof used to be the password alone. An account made with "Continue with
// Google" has no password its owner knows (it is given a random one, see
// accountForGoogle), so it could not change its username, set a password or
// delete itself. The second proof is a 6-digit code mailed to the account's own
// address - the same kind of code that signs an account up and resets a
// forgotten password - and it is open to every account, so somebody who has
// forgotten their password is not locked out of these either.
//
// The code lives in the session that asked for it. It is good for ten minutes,
// for five tries, and for one change.

const emailService = require("./email.js");

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_ATTEMPTS = 5;

// Mail a code to the signed-in account's own address. Answers { status, body }.
async function sendCode(session, user, mailer = emailService) {
    const previous = session.pendingConfirm;
    if (previous && previous.userId === String(user._id)) {
        const elapsed = Date.now() - (previous.sentAt || 0);
        if (elapsed < RESEND_COOLDOWN_MS) {
            return {
                status: 429,
                body: { error: "cooldown", wait: Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000) }
            };
        }
    }

    const code = mailer.makeOtp();
    session.pendingConfirm = {
        userId: String(user._id),
        otpHash: mailer.hashOtp(code),
        expiresAt: Date.now() + CODE_TTL_MS,
        attempts: 0,
        sentAt: Date.now()
    };

    const sent = await mailer.sendOtpEmail({ to: user.email, code, purpose: "confirm" });
    if (!sent.ok) {
        // Leave nothing behind that could be completed without the code.
        delete session.pendingConfirm;
        return { status: 502, body: { error: "email-not-sent" } };
    }
    return { status: 200, body: { ok: true } };
}

// Check the proof in a request body: `code` when one is sent, otherwise the
// password under `passwordField`.
//
//   { ok: true, by: "code" | "password", used() }  - call used() once the change
//                                                    is made, so a code that was
//                                                    right is not spent on a
//                                                    request that then failed
//   { ok: false, status, body }                    - answer the request with it
async function check(session, user, body, passwordField = "password", mailer = emailService) {
    const input = body || {};
    const code = String(input.code || "").replace(/\D/g, "");
    const password = String(input[passwordField] || "");

    if (input.code) {
        const pending = session.pendingConfirm;
        if (!pending || pending.userId !== String(user._id)) {
            return { ok: false, status: 400, body: { error: "no-code" } };
        }
        if (Date.now() > pending.expiresAt) {
            delete session.pendingConfirm;
            return { ok: false, status: 400, body: { error: "code-expired" } };
        }
        if (code.length !== 6 || !mailer.otpMatches(pending.otpHash, code)) {
            pending.attempts = (pending.attempts || 0) + 1;
            if (pending.attempts >= MAX_ATTEMPTS) {
                delete session.pendingConfirm;
                return { ok: false, status: 429, body: { error: "too-many-attempts" } };
            }
            session.pendingConfirm = pending;
            return {
                ok: false,
                status: 400,
                body: { error: "invalid-code", attemptsLeft: MAX_ATTEMPTS - pending.attempts }
            };
        }
        return { ok: true, by: "code", used: () => { delete session.pendingConfirm; } };
    }

    if (!password) return { ok: false, status: 400, body: { error: "password-required" } };

    // v9 of passport-local-mongoose resolves { user, error } instead of taking
    // a callback; a wrong password resolves with user:false.
    const { user: match } = await user.authenticate(password);
    if (!match) return { ok: false, status: 403, body: { error: "wrong-password" } };
    return { ok: true, by: "password", used: () => {} };
}

module.exports = { sendCode, check, CODE_TTL_MS, RESEND_COOLDOWN_MS, MAX_ATTEMPTS };
