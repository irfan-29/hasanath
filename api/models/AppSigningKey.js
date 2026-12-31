const mongoose = require("mongoose");

// One document per signing key that a copy of the Android app has reported
// (services/signingKeys.js). Nothing about a person or a phone is kept: only
// the key, how often and when it was reported, and the app's version.
const appSigningKeySchema = new mongoose.Schema({
    // The certificate's SHA-256 as Play Console writes it: "87:2A:6E:...".
    _id: String,
    firstSeenAt: { type: Date, required: true },
    lastSeenAt: { type: Date, required: true },
    reports: { type: Number, default: 0 },
    // The version of the app that reported it last, e.g. "1.2.3" and 15.
    versionName: { type: String, default: "" },
    versionCode: { type: Number, default: 0 },
    // When the admins were emailed about it. Only a key the site does not
    // list is ever emailed, and only once.
    warnedAt: { type: Date, default: null },
    // When that email was last attempted. If nobody could be reached, it is
    // tried again, but not before an hour has passed.
    warnTriedAt: { type: Date, default: null },
    // An admin has said this key is not Hasanath's (a changed copy of the
    // app): no warning is shown or sent for it.
    ignoredAt: { type: Date, default: null },
    ignoredBy: { type: String, default: "" }
}, { versionKey: false });

module.exports = mongoose.model("AppSigningKey", appSigningKeySchema);
