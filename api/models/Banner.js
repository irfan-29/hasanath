const mongoose = require("mongoose");

// An announcement rendered by the shell.
//
//   otb    - a one-time popup. Each signed-in account sees it until it has been
//            acknowledged once (see BannerView), which is what lets an admin
//            announce a new feature without permanently covering the app.
//   sticky - a thin bar pinned to the top or bottom of the viewport, e.g. the
//            Android app download prompt. Sticky bars are not tracked per user;
//            they are meant to be dismissible in the browser and removable by
//            the admin when the campaign ends.
//
// `active` is the only scheduling an admin needs today: create the banner as
// inactive to stage it, then flip it on. The optional window keeps a scheduled
// end possible without a background job.
const bannerSchema = new mongoose.Schema({
    kind: {
        type: String,
        required: true,
        enum: ["otb", "sticky"],
        default: "otb",
        index: true
    },
    // A sticky bar needs its title; a popup may be a title, a message, images
    // or any mix (the admin route refuses to turn on one with none of them).
    title: { type: String, default: "", trim: true, maxlength: 120 },
    body: { type: String, default: "", trim: true, maxlength: 600 },
    // Popups only: pictures shown across the top of the dialog, in order (the
    // reader swipes between them). The files live in the same blob store as
    // profile photos; `path` is what deletes one. Width and height are the
    // picture's own, so the dialog can keep room for it before it loads.
    images: {
        type: [{
            url: { type: String, required: true },
            path: { type: String, required: true },
            width: { type: Number, default: 0 },
            height: { type: Number, default: 0 }
        }],
        default: []
    },
    // Optional call to action. The URL is validated in the admin route so an
    // `javascript:` link can never reach an anchor.
    ctaLabel: { type: String, default: "", trim: true, maxlength: 40 },
    ctaUrl: { type: String, default: "", trim: true, maxlength: 500 },
    // Sticky bars only. OTB is always a centred dialog.
    position: {
        type: String,
        enum: ["top", "bottom"],
        default: "top"
    },
    active: { type: Boolean, default: false, index: true },
    // Bumped by "retrigger". A sticky bar records its dismissal in
    // localStorage as `id:revision`, so incrementing this makes a bar that was
    // already closed appear again without creating a duplicate campaign. A
    // one-time popup also bumps it for symmetry, though its re-delivery comes
    // from clearing BannerView rows.
    revision: { type: Number, default: 0 },
    startsAt: { type: Date, default: Date.now },
    endsAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
}, { timestamps: true });

// The delivery query: active banners of one kind, inside their window.
bannerSchema.index({ kind: 1, active: 1, startsAt: 1, endsAt: 1 });

module.exports = mongoose.model("Banner", bannerSchema);
