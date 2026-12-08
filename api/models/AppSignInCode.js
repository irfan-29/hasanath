const mongoose = require("mongoose");

// One-time codes that carry a Google sign-in from the phone's browser back
// into the Android app.
//
// Google refuses to show its sign-in page inside an app's WebView, so the app
// opens hasanath.app/app-login in the phone's browser instead. Once Google has
// confirmed the person there, the server stores one of these and the browser
// hands the code to the app, which redeems it for a session.
//
// The code alone is not enough to sign in. The app made a random secret (the
// verifier) before opening the browser and sent only its SHA-256 (the
// challenge); redeeming needs the verifier itself, which never left the app.
// So a code read off the screen, a log or another app is useless, and nobody
// can push their own account into someone else's app with one.
const appSignInCodeSchema = new mongoose.Schema({
    // SHA-256 of the code, base64url. The code itself is never stored.
    codeHash: { type: String, required: true, unique: true },
    // base64url SHA-256 of the app's verifier.
    challenge: { type: String, required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    // A few minutes is plenty: the browser hands the code over at once.
    // MongoDB deletes expired rows by itself (TTL index).
    expiresAt: { type: Date, required: true, index: { expires: 0 } }
}, { versionKey: false });

module.exports = mongoose.model("AppSignInCode", appSignInCodeSchema);
