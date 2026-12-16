// Reading, writing and resolving in-app notifications.
//
// The service owns the shape the client sees, so the feed and the badge can
// never disagree about what "unread" means or which rows are actionable.

const AppNotification = require("../models/AppNotification.js");
const User = require("../models/User.js");

const MAX_ITEMS = 50;
const OBJECT_ID = /^[a-f\d]{24}$/i;

function present(doc) {
    const raw = doc && typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
    const data = raw.data && typeof raw.data === "object" ? raw.data : {};

    // Which inline actions the row offers. Kept here rather than in the client
    // so a new actionable type only has to be taught once.
    let actions = [];
    if (raw.type === "friend_request" && data.friendshipId) actions = ["accept", "decline"];
    if (raw.type === "challenge_invite" && data.challengeId) actions = ["accept", "decline"];

    return {
        id: String(raw._id || ""),
        type: raw.type,
        title: raw.title || "",
        body: raw.body || "",
        link: raw.link || "",
        actor: raw.actor && raw.actor.username
            ? {
                id: raw.actor.id ? String(raw.actor.id) : "",
                username: raw.actor.username,
                displayName: raw.actor.displayName || raw.actor.name || raw.actor.username
            }
            : null,
        data,
        read: Boolean(raw.readAt),
        createdAt: raw.createdAt,
        actions
    };
}

async function push({ userId, type, actor, title, body = "", link = "", data = {} }) {
    if (!userId || !type || !title) return null;
    return AppNotification.create({
        user: userId,
        type,
        actor: actor
            ? {
                id: actor._id || actor.id,
                username: actor.username || "",
                displayName: actor.name || actor.displayName || actor.username || ""
            }
            : undefined,
        title,
        body,
        link,
        data
    });
}

async function listFor(userId, { limit = MAX_ITEMS } = {}) {
    const items = await AppNotification.find({ user: userId })
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit)
        .lean();
    return withCurrentNames(items.map(present));
}

// A row keeps the name its actor had when it was written, and "View" on a
// friend request or an acceptance opens that person's profile by username. If
// they have changed their username since, the old address leads nowhere. The
// rows whose link is their actor's profile get the username the account has
// now. One query, and none when no row has such a link.
async function withCurrentNames(rows) {
    const profile = (row) => row.actor && row.actor.id && row.link === `/u/${row.actor.username}`;
    const ids = [...new Set(rows.filter(profile).map((row) => row.actor.id))];
    if (!ids.length) return rows;

    const users = await User.find({ _id: { $in: ids } }).select("username").lean();
    const now = new Map(users.map((user) => [String(user._id), user.username]));
    return rows.map((row) => {
        if (!profile(row)) return row;
        const username = now.get(row.actor.id);
        if (!username || username === row.actor.username) return row;
        return { ...row, link: `/u/${username}`, actor: { ...row.actor, username } };
    });
}

async function unreadCount(userId) {
    if (!userId) return 0;
    return AppNotification.countDocuments({ user: userId, readAt: null });
}

async function markRead(userId, id) {
    if (!userId || !id || !OBJECT_ID.test(String(id))) return false;
    const result = await AppNotification.updateOne(
        { _id: id, user: userId, readAt: null },
        { $set: { readAt: new Date() } }
    );
    return result.modifiedCount > 0;
}

async function markAllRead(userId) {
    if (!userId) return 0;
    const result = await AppNotification.updateMany(
        { user: userId, readAt: null },
        { $set: { readAt: new Date() } }
    );
    return result.modifiedCount || 0;
}

// Delete rows a completed action has made pointless. Without this, accepting a
// request left the original invite sitting in the centre with dead buttons.
async function removeRelated(userId, filter) {
    if (!userId) return;
    await AppNotification.deleteMany({ user: userId, ...filter });
}

// The same notification, for everybody who has it. An invitation to a
// challenge that has been deleted is nobody's to answer any more. The filter
// must name what to remove: an empty one would remove everything.
async function removeEverywhere(filter) {
    if (!filter || !filter.type) return;
    await AppNotification.deleteMany(filter);
}

// The ids this account's notifications of one kind point at: the challenges
// it holds invitations to, or the friend requests it has been sent.
async function pointedAt(userId, type, field) {
    if (!userId) return [];
    const rows = await AppNotification.find({ user: userId, type })
        .select(`data.${field}`)
        .lean();
    return [...new Set(rows.map((row) => String((row.data && row.data[field]) || "")).filter(Boolean))];
}

const invitedChallengeIds = (userId) => pointedAt(userId, "challenge_invite", "challengeId");
const requestedFriendshipIds = (userId) => pointedAt(userId, "friend_request", "friendshipId");

// The notifications two accounts have caused in each other's lists, of the
// given kinds. For when one blocks the other.
async function removeBetween(a, b, types) {
    if (!a || !b || !Array.isArray(types) || !types.length) return;
    await AppNotification.deleteMany({
        type: { $in: types },
        $or: [
            { user: a, "actor.id": b },
            { user: b, "actor.id": a }
        ]
    });
}

// Everything an account caused in other people's lists, of the given kinds.
// For when the account is deleted: a request nobody can answer, a "View" that
// opens a profile that no longer exists.
async function removeCausedBy(actorId, types) {
    if (!actorId || !Array.isArray(types) || !types.length) return;
    await AppNotification.deleteMany({ type: { $in: types }, "actor.id": actorId });
}

async function removeForUser(userId) {
    if (!userId) return;
    await AppNotification.deleteMany({ user: userId });
}

module.exports = {
    present,
    push,
    removeEverywhere,
    removeBetween,
    removeCausedBy,
    invitedChallengeIds,
    requestedFriendshipIds,
    listFor,
    unreadCount,
    markRead,
    markAllRead,
    removeRelated,
    removeForUser
};
