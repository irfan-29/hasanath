const mongoose = require("mongoose");

// A comment on a post. Any signed-in reader may comment on a post they can
// see. The comment's author can delete it, and so can the post's author (it
// is their post) and admins. Reports work like post reports: enough distinct
// reporters hide the comment until an admin looks at it
// (services/postComments.js).
const postCommentSchema = new mongoose.Schema({
    post: { type: mongoose.Schema.Types.ObjectId, ref: "Posts", required: true, index: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    content: { type: String, required: true, maxlength: 1000 },
    // Friends of the author tagged with @username (only friends can be tagged).
    mentions: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    mentionNames: [String],
    // published, or hidden after enough reports (only its author sees it).
    status: { type: String, enum: ["published", "hidden"], default: "published", index: true },
    reports: [{
        _id: false,
        reporter: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        reason: { type: String, enum: ["spam", "harassment", "misinformation", "other"] },
        at: { type: Date, default: Date.now }
    }],
    reviewedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now }
});

postCommentSchema.index({ post: 1, createdAt: 1 });
postCommentSchema.index({ status: 1, "reports.0": 1 });

module.exports = mongoose.model("PostComment", postCommentSchema);
