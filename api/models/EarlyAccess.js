const mongoose = require("mongoose");

// Invitations. The name "early access" is from before the public launch; the
// app's own pages and emails call these invitations now.
//
// While signups are capped or closed on the Limits page, an email address on
// this list may still sign up. An admin adds the address (Admin > Limits), the
// person is emailed that they can register, and the signup checks let that one
// address through. While the signup limits are off the list has no effect;
// see docs/developer-notes.md for removing it.
const earlyAccessSchema = new mongoose.Schema({
    // Lower-cased; one entry per address.
    email: { type: String, required: true, unique: true, trim: true, lowercase: true, maxlength: 254 },
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // When the invitation email was last sent, and whether it went out.
    invitedAt: { type: Date, default: null },
    emailSent: { type: Boolean, default: false },
    // Set when an account is created with this address.
    signedUpAt: { type: Date, default: null }
}, { timestamps: true, versionKey: false });

module.exports = mongoose.model("EarlyAccess", earlyAccessSchema);
