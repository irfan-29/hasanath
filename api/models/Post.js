const mongoose = require("mongoose");

// A feed post.
//
// `status` is the moderation state, and it is what keeps a brand-new account's
// posts from reaching every Telegram subscriber on the first attempt:
//
//   published - visible in the feed, and a candidate for the new-post broadcast
//   pending   - visible only to its author until it is approved (or its hold
//               expires, see api/services/postModeration.js)
//   rejected  - hidden from everyone; only kept so reports and the admin queue
//               still have something to point at
//
// Posts created before moderation existed have no status at all. Queries treat
// a missing value as published (see postModeration.visibleFilter), so no
// migration is needed.
const postSchema = new mongoose.Schema({
    // Posts stay public (everyone can read the feed) but we remember who wrote
    // them, so the UI can attribute them.
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    authorName: { type: String, default: "" },
    content: String,
    reference: String,
    postedDate: String,
    isVideo: Boolean,
    // A video post's player (api/utils/videoLinks.js): YouTube, Instagram or
    // Facebook, and whether it is a tall reel or Short. `content` is then the
    // optional caption. Video posts from before this kept the YouTube id in
    // `content` and have no `video`; presentPost() reads those as before.
    video: {
        provider: { type: String, enum: ["youtube", "instagram", "facebook"] },
        id: String,
        kind: String,
        url: String
    },
    // Up to four photos, stored on Vercel Blob under posts/<author>/ and
    // removed with the post. The browser has already scaled each one down.
    images: [{
        _id: false,
        url: String,
        path: String,
        width: Number,
        height: Number
    }],
    // When the author last changed the post after publishing; shown as
    // "edited".
    editedAt: { type: Date, default: null },
    // How many comments are showing (PostComment), kept here so the feed can
    // show the count without counting.
    commentCount: { type: Number, default: 0 },
    // Friends of the author tagged with @username in the post.
    mentions: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    // Their usernames as they were when tagged, so the page can link them
    // without looking anyone up.
    mentionNames: [String],
    // Stored as ids rather than a counter so a person can like once and unlike
    // later. The list itself is never sent to the browser; presentPost() turns
    // it into a count plus a per-viewer flag.
    likedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],

    // True while the author's account is suspended. Kept on the post so the
    // feed can leave it out with the same query it already runs, instead of
    // looking up every author. Set and cleared in one step when an admin
    // suspends or restores the account.
    authorSuspended: { type: Boolean, default: false },
    status: {
        type: String,
        enum: ["published", "pending", "rejected"],
        default: "published",
        index: true
    },
    // Why the post is pending. Today only "reported": enough people reported
    // it, and it stays hidden until an admin restores or removes it. (Older
    // rows may carry "review" from the retired new-account hold; those are
    // published on the first feed read after this change.)
    statusReason: { type: String, default: "" },
    reviewedAt: Date,
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
});

// Paging reads "this author's posts, newest first" (a profile) and "posts this
// person liked, newest first" (the Liked filter). Without these, each page
// would scan the whole collection once it grows.
postSchema.index({ author: 1, _id: -1 });
postSchema.index({ likedBy: 1, _id: -1 });

// The model is still named "Posts": the collection and the notification
// service's `mongoose.models.Posts` lookup both depend on it.
module.exports = mongoose.model("Posts", postSchema);
