// "Someone shared a post": a row in the notifications of the people who want
// to hear about it.
//
// Each account chooses whom it hears from (Settings > Notifications): everyone
// (the default), only its friends, or nobody. A notification row is written
// per recipient when a post is published, the same way an admin announcement
// is, and it reaches the phone's notification shade through the same list the
// Android app already reads.
//
// A row must never outlive what it points at. It is removed when the post is
// deleted, rejected or hidden by reports, when its author is suspended or
// deletes their account, and when the reader blocks the author; anything that
// still slips through is cleared when the notifications are opened.

const User = require("../models/User.js");
const Friendship = require("../models/Friendship.js");
const AppNotification = require("../models/AppNotification.js");
const { displayNameFor } = require("../utils/displayName.js");

const TYPE = "new_post";
const CHOICES = ["everyone", "friends", "off"];
const DEFAULT_CHOICE = "everyone";
const BATCH_SIZE = 500;

// What an account has chosen. An account that has never chosen hears from
// everyone.
function choiceOf(user) {
    const value = user && user.postNotifications;
    return CHOICES.includes(value) ? value : DEFAULT_CHOICE;
}

async function friendIdsOf(userId) {
    const rows = await Friendship.find({
        status: "accepted",
        $or: [{ requester: userId }, { recipient: userId }]
    }).select("requester recipient").lean();
    const me = String(userId);
    return rows.map((row) => (String(row.requester) === me ? row.recipient : row.requester));
}

// Tell the people who want to know. `toEveryone` is false for an account too
// new to reach people it has no tie to (the same rule that keeps a new
// account's post off Telegram): only its friends hear of it then.
//
// Never told: the author, a suspended account, anyone who has blocked the
// author, and anyone who has turned these off.
async function announce(post, author, { toEveryone = true } = {}) {
    if (!post || !post._id || !author || !author._id) return 0;

    const friendIds = await friendIdsOf(author._id);
    const who = [];
    if (toEveryone) who.push({ postNotifications: { $in: [null, "everyone"] } });
    if (friendIds.length) {
        who.push({
            _id: { $in: friendIds },
            postNotifications: toEveryone ? "friends" : { $ne: "off" }
        });
    }
    if (!who.length) return 0;

    const name = displayNameFor(author);
    const row = {
        type: TYPE,
        actor: { id: author._id, username: author.username, displayName: name },
        title: "New post",
        body: post.isVideo ? `${name} shared a video.` : (post.images && post.images.length) ? `${name} shared a photo.` : `${name} shared a post.`,
        link: `/post/${post._id}`,
        data: { postId: String(post._id) }
    };

    let told = 0;
    let batch = [];
    const flush = async () => {
        if (!batch.length) return;
        await AppNotification.insertMany(batch, { ordered: false });
        told += batch.length;
        batch = [];
    };

    const authorId = String(author._id);
    const cursor = User.find({
        suspended: { $ne: true },
        blockedUsers: { $ne: author._id },
        $or: who
    }, "_id").lean().cursor();
    for await (const user of cursor) {
        if (String(user._id) === authorId) continue;
        batch.push({ ...row, user: user._id });
        if (batch.length >= BATCH_SIZE) await flush();
    }
    await flush();
    return told;
}

// The post is gone or hidden: nobody keeps a notification about it.
async function retract(postId) {
    if (!postId) return;
    await AppNotification.deleteMany({ type: TYPE, "data.postId": String(postId) });
}

// Every post by this author is gone or hidden (suspended, account deleted).
async function retractAuthor(authorId) {
    if (!authorId) return;
    await AppNotification.deleteMany({ type: TYPE, "actor.id": authorId });
}

// One person no longer wants to see an author's posts (they blocked them).
async function retractFor(userId, authorId) {
    if (!userId || !authorId) return;
    await AppNotification.deleteMany({ user: userId, type: TYPE, "actor.id": authorId });
}

// Clear this account's rows about posts it can no longer open. `visible` is
// the feed's own filter for this viewer, so the rule is the feed's rule and
// cannot drift from it. One small query, and none without such rows.
async function dropDead(viewerId, Posts, visible) {
    if (!viewerId) return 0;
    const rows = await AppNotification.find({ user: viewerId, type: TYPE }).select("data.postId").lean();
    const all = [...new Set(rows.map((row) => String((row.data && row.data.postId) || "")).filter(Boolean))];
    if (!all.length) return 0;

    const ids = all.filter((id) => /^[a-f0-9]{24}$/i.test(id));
    const open = ids.length
        ? await Posts.find({ $and: [{ _id: { $in: ids } }, visible] }).select("_id").lean()
        : [];
    const alive = new Set(open.map((post) => String(post._id)));
    const dead = all.filter((id) => !alive.has(id));
    if (!dead.length) return 0;

    await AppNotification.deleteMany({ user: viewerId, type: TYPE, "data.postId": { $in: dead } });
    return dead.length;
}

module.exports = {
    TYPE,
    CHOICES,
    DEFAULT_CHOICE,
    choiceOf,
    announce,
    retract,
    retractAuthor,
    retractFor,
    dropDead
};
