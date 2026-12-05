// Sign in with Google.
//
// The browser receives a Google ID token (a signed JWT) from Google Identity
// Services and posts it here. Nothing is trusted until this module has checked
// the signature against Google's published keys and the claims inside.
//
// The token flow is used rather than a redirect/callback flow because it needs
// no client secret: the client ID is public, and the signature is what proves
// the token came from Google. It also keeps the existing session cookie and
// guest-settings merge unchanged, because by the time we answer, this is just
// another way into completeSignIn().

const crypto = require("crypto");
const fetch = require("node-fetch");

const CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);

// Google rotates these keys. Cache them for as long as Google's Cache-Control
// allows (usually an hour), and refetch once if a token names a key we have
// not seen yet - that is the rotation window.
let keyCache = null;
let keyCacheExpiresAt = 0;
let keyFetch = null;

class GoogleTokenError extends Error {
    constructor(code, status) {
        super(code);
        this.name = "GoogleTokenError";
        this.code = code;
        this.status = status || 401;
    }
}

function cacheLifetimeMs(response) {
    const header = String(response.headers.get("cache-control") || "");
    const match = /max-age=(\d+)/i.exec(header);
    const seconds = match ? Number(match[1]) : 3600;
    // A short floor keeps a bad or missing header from causing a fetch on every
    // sign-in; the ceiling stops a huge value from pinning a stale key forever.
    return Math.max(300, Math.min(86400, seconds)) * 1000;
}

async function fetchKeys() {
    if (keyFetch) return keyFetch;
    keyFetch = fetch(CERTS_URL)
        .then(async (response) => {
            if (!response.ok) throw new Error("certs " + response.status);
            const body = await response.json();
            if (!Array.isArray(body.keys)) throw new Error("certs malformed");
            keyCache = body.keys;
            keyCacheExpiresAt = Date.now() + cacheLifetimeMs(response);
            return keyCache;
        })
        .finally(() => {
            keyFetch = null;
        });
    return keyFetch;
}

async function getKeys(force) {
    if (!force && keyCache && Date.now() < keyCacheExpiresAt) return keyCache;
    return fetchKeys();
}

function decode(part) {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

// Verify a Google ID token and return only the fields the app uses.
//
// Throws GoogleTokenError with:
//   google-unavailable - Google's keys could not be read; try again later.
//   google-invalid     - the token is malformed, unsigned, expired, for another
//                        site, or the email is not verified.
async function verifyIdToken(token, clientId) {
    if (!clientId) throw new GoogleTokenError("google-unavailable", 503);

    const parts = String(token || "").split(".");
    if (parts.length !== 3) throw new GoogleTokenError("google-invalid");

    let header;
    let payload;
    try {
        header = decode(parts[0]);
        payload = decode(parts[1]);
    } catch (err) {
        throw new GoogleTokenError("google-invalid");
    }

    if (!header || header.alg !== "RS256" || !header.kid) {
        throw new GoogleTokenError("google-invalid");
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw new GoogleTokenError("google-invalid");
    }

    let keys;
    try {
        keys = await getKeys(false);
    } catch (err) {
        console.error("google certs:", err.message);
        throw new GoogleTokenError("google-unavailable", 503);
    }

    let jwk = keys.find((key) => key.kid === header.kid);
    if (!jwk) {
        try {
            keys = await getKeys(true);
            jwk = keys.find((key) => key.kid === header.kid);
        } catch (err) {
            console.error("google certs refresh:", err.message);
            throw new GoogleTokenError("google-unavailable", 503);
        }
    }
    if (!jwk) throw new GoogleTokenError("google-invalid");

    let verified = false;
    try {
        const publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
        verified = crypto.verify(
            "RSA-SHA256",
            Buffer.from(parts[0] + "." + parts[1]),
            publicKey,
            Buffer.from(parts[2], "base64url")
        );
    } catch (err) {
        verified = false;
    }
    if (!verified) throw new GoogleTokenError("google-invalid");

    if (!ISSUERS.has(payload.iss)) throw new GoogleTokenError("google-invalid");

    // The audience is this app's client ID. Without this check a token minted
    // for any other site could be replayed here.
    const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audiences.includes(clientId)) throw new GoogleTokenError("google-invalid");
    if (payload.azp && payload.azp !== clientId) throw new GoogleTokenError("google-invalid");

    const now = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp <= now) throw new GoogleTokenError("google-invalid");
    // A token cannot have been issued in the future. Some clock drift is
    // allowed, because Google's servers and ours are not the same machine.
    if (!payload.iat || payload.iat > now + 300) throw new GoogleTokenError("google-invalid");

    if (!payload.sub) throw new GoogleTokenError("google-invalid");

    const email = String(payload.email || "").trim().toLowerCase();
    if (!email) throw new GoogleTokenError("google-invalid");
    // Linking or creating an account by address is only safe when Google has
    // proved the address belongs to this person.
    if (!(payload.email_verified === true || payload.email_verified === "true")) {
        throw new GoogleTokenError("google-invalid");
    }

    return {
        sub: String(payload.sub),
        email,
        name: String(payload.name || "").trim().slice(0, 50)
    };
}

module.exports = { verifyIdToken, GoogleTokenError };
