// Activity on a person's own posts, and being tagged.
//
//   Likes     one notification per post, updated as likes arrive while it is
//             unread: "Aisha liked your post", then "Aisha and Omar liked your
//             post", then "Aisha and 3 others liked your post".
//   Comments  "Aisha commented on your post", with the comment.
//   Mentions  "Aisha tagged you in a post" (or a comment).
//
// Each kind can be switched off (User.postActivity, Settings > Notifications).
// They go to the bell, and so to the phone through the Android app's check;
// nobody is told about their own action.
//
// Tagging: "@username" in a post or a comment tags that person only if they
// are a friend of the writer. Anyone else's name stays plain text and nobody
// is told.

const AppNotification = require("../models/AppNotification.js");
const User = require("../models/User.js");
const appNotifications = require("./appNotifications.js");
const friends = require("./friends.js");
const { displayNameFor } = require("../utils/displayName.js");

const MENTION = /(^|[^A-Za-z0-9._@])@([a-z0-9._]{3,30})/gi;
const KINDS = ["likes", "comments", "mentions"];

function wants(user, kind) {
    const prefs = user && user.postActivity;
    return !(prefs && prefs[kind] === false);
}

function preferencesOf(user) {
    const out = {};
    for (const kind of KINDS) out[kind] = wants(user, kind);
    return out;
}

function snippet(text, max = 90) {
    const value = String(text || "").replace(/\s+/g, " ").trim();
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function actorOf(user) {
    return { id: user._id, username: user.username || "", displayName: displayNameFor(user) };
}

// The usernames written as @name in some text, lower-cased, at most ten.
function usernamesIn(text) {
    const names = new Set();
    let match;
    MENTION.lastIndex = 0;
    while ((match = MENTION.exec(String(text || ""))) && names.size < 10) {
        names.add(match[2].toLowerCase().replace(/\.+$/, ""));
    }
    return [...names];
}

// The writer's friends named in the text: [{ _id, username }].
async function mentionedFriends(writer, text) {
    const names = usernamesIn(text);
    if (!names.length || !writer) return [];
    const ids = (await friends.friendIds(writer._id)).map(String);
    if (!ids.length) return [];
    const people = await User.find({ username: { $in: names }, _id: { $in: ids }, suspended: { $ne: true } })
        .select("username name").lean();
    return people;
}

// Tell the newly tagged (not those tagged before an edit, not the writer).
async function notifyMentions({ people, writer, post, comment = null, before = [] }) {
    const already = new Set(before.map(String));
    for (const person of people) {
        const id = String(person._id);
        if (id === String(writer._id) || already.has(id)) continue;
        const full = await User.findById(id).select("postActivity").lean();
        if (!wants(full, "mentions")) continue;
        await appNotifications.push({
            userId: id,
            type: "post_mention",
            actor: actorOf(writer),
            title: comment ? `${displayNameFor(writer)} tagged you in a comment` : `${displayNameFor(writer)} tagged you in a post`,
            body: snippet(comment ? comment.content : post.content),
            link: comment ? `/post/${post._id}?comments=1` : `/post/${post._id}`,
            data: { postId: String(post._id), commentId: comment ? String(comment._id) : "" }
        });
    }
}

function likeTitle(names, count) {
    if (count <= 1) return `${names[0]} liked your post`;
    if (count === 2 && names[1]) return `${names[0]} and ${names[1]} liked your post`;
    return `${names[0]} and ${count - 1} others liked your post`;
}

// A like: the post's one unread like notification is brought up to date, or
// a new one is started.
async function notifyLike(post, liker) {
    if (!post.author || String(post.author) === String(liker._id)) return;
    const author = await User.findById(post.author).select("postActivity").lean();
    if (!author || !wants(author, "likes")) return;
    const name = displayNameFor(liker);
    const open = await AppNotification.findOne({ user: post.author, type: "post_like", readAt: null, "data.postId": String(post._id) });
    if (open) {
        const data = open.data || {};
        const likers = (data.likers || []).filter((id) => id !== String(liker._id));
        const names = (data.names || []).filter((n, i) => (data.likers || [])[i] !== String(liker._id));
        likers.unshift(String(liker._id));
        names.unshift(name);
        const count = (data.count || likers.length) + ((data.likers || []).includes(String(liker._id)) ? 0 : 1);
        open.data = { ...data, likers: likers.slice(0, 5), names: names.slice(0, 5), count };
        open.title = likeTitle(names, count);
        open.actor = { id: liker._id, username: liker.username || "", displayName: name };
        open.createdAt = new Date();
        open.markModified("data");
        await open.save();
        return;
    }
    await appNotifications.push({
        userId: post.author,
        type: "post_like",
        actor: actorOf(liker),
        title: likeTitle([name], 1),
        body: snippet(post.content),
        link: `/post/${post._id}`,
        data: { postId: String(post._id), likers: [String(liker._id)], names: [name], count: 1 }
    });
}

async function notifyComment(post, comment, writer) {
    if (!post.author || String(post.author) === String(writer._id)) return;
    const author = await User.findById(post.author).select("postActivity").lean();
    if (!author || !wants(author, "comments")) return;
    await appNotifications.push({
        userId: post.author,
        type: "post_comment",
        actor: actorOf(writer),
        title: `${displayNameFor(writer)} commented on your post`,
        body: snippet(comment.content),
        link: `/post/${post._id}?comments=1`,
        data: { postId: String(post._id), commentId: String(comment._id) }
    });
}

// A comment or post removed: its notifications go too.
async function retract({ postId, commentId }) {
    if (commentId) return AppNotification.deleteMany({ "data.commentId": String(commentId) });
    if (postId) return AppNotification.deleteMany({ type: { $in: ["post_like", "post_comment", "post_mention"] }, "data.postId": String(postId) });
    return null;
}

module.exports = { KINDS, wants, preferencesOf, usernamesIn, mentionedFriends, notifyMentions, notifyLike, notifyComment, retract };
