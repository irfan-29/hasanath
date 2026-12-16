// Challenges shared between friends, and the leaderboard they produce.
//
// A check-in is a dated history entry, not a counter. The streak is recomputed
// from the history after every change, so unchecking a day cannot leave a
// number that no longer matches the record - the same reason the personal
// challenge history stores dates.

const FriendChallenge = require("../models/FriendChallenge.js");
const User = require("../models/User.js");
const Friendship = require("../models/Friendship.js");
const appNotifications = require("./appNotifications.js");
const notify = require("./notifications.js");
const { displayNameFor } = require("../utils/displayName.js");

const {
    isoDay,
    computeStreak,
    bestRunFrom,
    isRealDay,
    checkinWindow,
    recentDays,
    validateChallengeDates,
    validateChallengeEnd,
    challengeStatus,
    challengeWindow,
    daysRemaining,
    MIN_DAILY_AYAHS,
    MAX_DAILY_AYAHS,
    clampDailyTarget
} = require("../utils/challengeDays.js");

const MAX_FRIENDS = 20;
const MAX_HISTORY = 730;
// The same ceiling the personal reader uses (the longest surah, Al-Baqarah).
const MAX_AYAHS_PER_SURAH = 286;

// "Aisha (@aisha)" for notifications; the display name is optional and never
// replaces the unique handle as the identity.
function label(user) {
    const name = user && user.name ? displayNameFor(user) : "";
    const handle = user && user.username ? `@${user.username}` : "";
    if (name && handle) return `${name} (${handle})`;
    return name || handle || "Someone";
}

// `doc` is expected to have creator and participants.user populated with at
// least `username`. `today` is the viewer's local day (see req.today).
function present(doc, viewerId, today = isoDay()) {
    const raw = doc && typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
    const viewer = String(viewerId);

    const startDate = raw.startDate || "";
    const endDate = raw.endDate || "";
    const status = challengeStatus(today, startDate, endDate);
    // A reading challenge counts today's distinct ayahs against a shared
    // target. Manual challenges keep the original hand-ticked day.
    const kind = raw.kind === "quran" ? "quran" : "manual";
    const dailyTarget = kind === "quran" ? clampDailyTarget(raw.dailyTarget) : 0;
    // Dated challenges recompute every streak from its history, so a missed day
    // cannot leave a stale number on the leaderboard. An ended challenge is
    // read at its final day instead of today. Only a start date makes a
    // challenge "dated": giving a legacy row an end date later must not replace
    // its saved counters with zero from an empty history.
    const dated = Boolean(startDate);
    const anchor = status === "ended" && endDate ? endDate : today;

    const participants = (raw.participants || []).map((entry) => {
        const user = entry.user && entry.user._id ? entry.user : { _id: entry.user, username: "" };
        const history = (entry.history || []).filter(Boolean);
        // Progress belongs to one day, exactly like the personal card: a new
        // day starts a new count without touching the streak already earned.
        const progressAyahs = (entry.progressDate === today ? entry.progressAyahs || [] : [])
            .filter(Boolean);
        return {
            id: String(user._id),
            username: user.username || "",
            name: user.name || "",
            displayName: displayNameFor(user),
            avatarUrl: user.avatarUrl || "",
            status: entry.status,
            currentStreak: dated
                ? computeStreak(history, anchor)
                : Number(entry.currentStreak) || 0,
            maxStreak: Number(entry.maxStreak) || 0,
            checkedInToday: history.includes(today),
            // Only a reading challenge has progress to show; the leaderboard
            // reads the count but never the verse keys.
            todayAyahs: kind === "quran" ? progressAyahs.length : 0,
            targetReached: kind === "quran" && dailyTarget > 0 && progressAyahs.length >= dailyTarget,
            lastAyah: progressAyahs[progressAyahs.length - 1] || "",
            history,
            progressAyahs,
            isYou: String(user._id) === viewer
        };
    });

    const you = participants.find((entry) => entry.isYou) || null;
    // Declined participants are hidden from everyone still in the challenge:
    // their answer is between them and the creator.
    const accepted = participants
        .filter((entry) => entry.status === "accepted")
        .sort((a, b) => (
            (b.currentStreak - a.currentStreak)
            // On a reading day, the person who has read more of the shared
            // target stands higher when streaks are level.
            || (b.todayAyahs - a.todayAyahs)
            || (b.maxStreak - a.maxStreak)
            || a.username.localeCompare(b.username)
        ));

    const creator = raw.creator && raw.creator._id
        ? raw.creator
        : { _id: raw.creator, username: "" };

    return {
        id: String(raw._id),
        name: raw.name || "",
        creator: {
            id: String(creator._id || ""),
            username: creator.username || "",
            name: creator.name || "",
            displayName: displayNameFor(creator),
            avatarUrl: creator.avatarUrl || ""
        },
        createdAt: raw.createdAt,
        startDate,
        endDate,
        kind,
        dailyTarget,
        // The viewer's own progress at the top level, matching the personal
        // challenge shape. The surah page's reading strip reads these fields
        // directly; without them a shared challenge always showed 0 of target
        // even while the server was counting the verses.
        todayAyahs: you ? you.todayAyahs : 0,
        targetReached: you ? you.targetReached : false,
        lastAyah: you ? you.lastAyah : "",
        status,
        daysRemaining: daysRemaining(today, endDate),
        me: you
            ? {
                status: you.status,
                currentStreak: you.currentStreak,
                maxStreak: you.maxStreak,
                checkedInToday: you.checkedInToday,
                todayAyahs: you.todayAyahs,
                targetReached: you.targetReached,
                lastAyah: you.lastAyah,
                // Only your own history leaves the server; the leaderboard below
                // strips it so nobody can read a friend's private days. The same
                // goes for the exact verses behind your progress.
                history: you.history,
                progressAyahs: you.progressAyahs,
                recentDays: recentDays(you, today, { startDate, endDate })
            }
            : null,
        leaderboard: accepted.map(({ history, progressAyahs, ...entry }, index) => ({
            ...entry,
            rank: index + 1
        })),
        invited: participants
            .filter((entry) => entry.status === "pending")
            .map((entry) => ({
                id: entry.id,
                username: entry.username,
                name: entry.name,
                displayName: entry.displayName,
                avatarUrl: entry.avatarUrl,
                isYou: entry.isYou
            })),
        participantCount: accepted.length
    };
}

function populated(id) {
    return FriendChallenge.findById(id)
        .populate("creator", "username name avatarUrl")
        .populate("participants.user", "username name avatarUrl");
}

async function listChallenges(viewerId, today = isoDay()) {
    if (!viewerId) return [];
    const docs = await FriendChallenge.find({
        participants: {
            $elemMatch: { user: viewerId, status: { $in: ["pending", "accepted"] } }
        }
    })
        .populate("creator", "username name avatarUrl")
        .populate("participants.user", "username name avatarUrl")
        .sort({ createdAt: -1 });

    return docs.map((doc) => present(doc, viewerId, today));
}

async function createChallenge(viewer, { name, friends, startDate, period, endDate, kind, dailyTarget } = {}, today = isoDay()) {
    const cleanName = String(name || "").trim().slice(0, 80);
    if (!cleanName) return { error: "invalid-name" };

    // A reading challenge is completed by opening verses, so its target is
    // required and shared by every participant. Manual challenges keep no
    // target at all.
    const challengeKind = kind === "quran" ? "quran" : "manual";
    let target = 0;
    if (challengeKind === "quran") {
        target = Number(dailyTarget);
        if (!Number.isInteger(target) || target < MIN_DAILY_AYAHS || target > MAX_DAILY_AYAHS) {
            return { error: "invalid-target" };
        }
    }

    // The window is shared by every participant, so it is validated once here.
    const dates = validateChallengeDates({ startDate, period, endDate }, today);
    if (dates.error) return { error: dates.error };

    const usernames = Array.from(new Set(
        (Array.isArray(friends) ? friends : [])
            .map((entry) => String(entry || "").trim().toLowerCase())
            .filter(Boolean)
    )).slice(0, MAX_FRIENDS);

    if (!usernames.length) return { error: "no-friends" };

    // Only accepted friends can be invited, and that is re-checked here: the
    // browser's friend list is convenience, not authority.
    const users = await User.find({ username: { $in: usernames } })
        .select("username name telegram telegramChatId")
        .lean();
    const keys = users.map((user) => Friendship.keyFor(viewer._id, user._id));
    const acceptedRows = await Friendship.find({ status: "accepted", key: { $in: keys } })
        .select("key")
        .lean();
    const friendKeys = new Set(acceptedRows.map((row) => row.key));
    const byUsername = new Map(users.map((user) => [user.username, user]));

    const invited = [];
    for (const username of usernames) {
        const user = byUsername.get(username);
        if (!user) continue;
        if (String(user._id) === String(viewer._id)) continue;
        if (!friendKeys.has(Friendship.keyFor(viewer._id, user._id))) continue;
        invited.push(user);
    }
    if (!invited.length) return { error: "no-friends" };

    const challenge = await FriendChallenge.create({
        name: cleanName,
        creator: viewer._id,
        kind: challengeKind,
        dailyTarget: target,
        startDate: dates.startDate,
        endDate: dates.endDate,
        participants: [
            { user: viewer._id, status: "accepted", respondedAt: new Date() },
            ...invited.map((user) => ({ user: user._id, status: "pending" }))
        ]
    });

    for (const user of invited) {
        await appNotifications.push({
            userId: user._id,
            type: "challenge_invite",
            actor: viewer,
            title: "Challenge invitation",
            body: `${label(viewer)} invited you to "${cleanName}".`,
            link: "/challenges",
            data: { challengeId: String(challenge._id), challengeName: cleanName }
        });

        notify.safeDeliver(
            user,
            `<b>Hasanath</b> — Challenge invitation\n\n`
            + `${notify.escapeHtml(label(viewer))} invited you to `
            + `<b>${notify.escapeHtml(cleanName)}</b>.\nOpen Hasanath to accept.`
        ).catch(() => {});
    }

    const doc = await populated(challenge._id);
    return { challenge: present(doc, viewer._id, today) };
}

async function respond(viewer, challengeId, action, today = isoDay()) {
    if (action !== "accept" && action !== "decline") return { error: "invalid-action" };

    const challenge = await FriendChallenge.findOne({
        _id: challengeId,
        participants: { $elemMatch: { user: viewer._id, status: "pending" } }
    });
    if (!challenge) return { error: "not-found" };

    const participant = challenge.participants.find(
        (entry) => String(entry.user) === String(viewer._id)
    );
    participant.status = action === "accept" ? "accepted" : "declined";
    participant.respondedAt = new Date();
    await challenge.save();

    // The invitation row is answered; leaving it would keep dead buttons.
    await appNotifications.removeRelated(viewer._id, {
        type: "challenge_invite",
        "data.challengeId": String(challenge._id)
    });

    if (String(challenge.creator) !== String(viewer._id)) {
        await appNotifications.push({
            userId: challenge.creator,
            type: action === "accept" ? "challenge_accepted" : "challenge_declined",
            actor: viewer,
            title: action === "accept" ? "Challenge accepted" : "Challenge declined",
            body: `${label(viewer)} ${action === "accept" ? "joined" : "declined"} "${challenge.name}".`,
            link: "/challenges",
            data: { challengeId: String(challenge._id), challengeName: challenge.name }
        });
    }

    if (action === "decline") return { ok: true, declined: true };

    const doc = await populated(challenge._id);
    return { ok: true, challenge: present(doc, viewer._id, today) };
}

async function toggleCheckin(viewer, challengeId, { date } = {}, today = isoDay()) {
    const challenge = await FriendChallenge.findOne({
        _id: challengeId,
        participants: { $elemMatch: { user: viewer._id, status: "accepted" } }
    });
    if (!challenge) return { error: "not-found" };

    const key = String(date || today);
    if (!isRealDay(key)) return { error: "invalid-date" };

    const participant = challenge.participants.find(
        (entry) => String(entry.user) === String(viewer._id)
    );
    // A reading challenge can only be completed by reading. A checkbox would
    // let someone claim the streak without opening the Qur'an.
    if (challenge.kind === "quran") return { error: "read-required" };
    // Dates are validated against the reader's day (not the server's), so a
    // client in another timezone can still log its own today. The challenge
    // window narrows the rolling week further: nothing before the start date
    // or after the end.
    const range = challengeWindow(today, challenge.startDate, challenge.endDate);
    if (key < range.start || key > range.end) return { error: "invalid-date" };

    const history = Array.from(participant.history || []).filter(Boolean);
    const checkedIn = !history.includes(key);
    participant.history = checkedIn
        ? Array.from(new Set([key, ...history])).sort((a, b) => b.localeCompare(a)).slice(0, MAX_HISTORY)
        : history.filter((entry) => entry !== key);

    const status = challengeStatus(today, challenge.startDate, challenge.endDate);
    const anchor = status === "ended" && challenge.endDate ? challenge.endDate : today;
    const streak = computeStreak(participant.history, anchor);
    participant.currentStreak = streak;
    const best = bestRunFrom(participant.history);
    participant.maxStreak = best.best;
    participant.bestStart = best.start || "";
    participant.bestEnd = best.end || "";
    await challenge.save();

    const doc = await populated(challenge._id);
    return { ok: true, checkedIn, challenge: present(doc, viewer._id, today) };
}

// A reading challenge is completed by opening verses. The reader posts one
// call per ayah; the server owns the day boundary, dedupes by "surah:ayah" and
// checks the day in the moment the shared target is met. Only accepted members
// count, so a pending invitation cannot build a streak.
async function recordAyah(viewer, challengeId, { surahNo, ayahNo } = {}, today = isoDay()) {
    const s = Number(surahNo);
    const a = Number(ayahNo);
    if (!Number.isInteger(s) || s < 1 || s > 114) return { error: "invalid-surah" };
    if (!Number.isInteger(a) || a < 1 || a > MAX_AYAHS_PER_SURAH) return { error: "invalid-ayah" };

    const challenge = await FriendChallenge.findOne({
        _id: challengeId,
        participants: { $elemMatch: { user: viewer._id, status: "accepted" } }
    });
    if (!challenge) return { error: "not-found" };
    if (challenge.kind !== "quran") return { error: "not-reading" };

    const status = challengeStatus(today, challenge.startDate, challenge.endDate);
    if (status !== "active") return { error: "not-active" };

    const target = clampDailyTarget(challenge.dailyTarget);
    if (!target) return { error: "invalid-target" };

    const participant = challenge.participants.find(
        (entry) => String(entry.user) === String(viewer._id)
    );

    // A new day starts a new count. Yesterday's keys are only a progress bar,
    // so dropping them loses nothing the history does not already record.
    const key = `${s}:${a}`;
    const existing = (participant.progressDate === today ? Array.from(participant.progressAyahs || []) : [])
        .filter(Boolean);
    const ayahs = existing.includes(key)
        ? existing
        : [...existing, key].slice(-MAX_DAILY_AYAHS);
    participant.progressDate = today;
    participant.progressAyahs = ayahs;

    // Re-reading a verse must not add a second unit, and the check-in is
    // written once per day even if the target is crossed on a later visit.
    const alreadyChecked = (participant.history || []).includes(today);
    const reached = ayahs.length >= target;
    if (reached && !alreadyChecked) {
        const history = Array.from(new Set([today, ...(participant.history || [])]))
            .sort((x, y) => y.localeCompare(x))
            .slice(0, MAX_HISTORY);
        participant.history = history;
        participant.currentStreak = computeStreak(history, today);
        const best = bestRunFrom(history);
        participant.maxStreak = best.best;
        participant.bestStart = best.start || "";
        participant.bestEnd = best.end || "";
    }

    await challenge.save();

    const doc = await populated(challenge._id);
    return {
        challenge: present(doc, viewer._id, today),
        todayAyahs: ayahs.length,
        checkedIn: reached,
        justCompleted: reached && !alreadyChecked
    };
}

// Only the creator edits a challenge. Adding a friend who accepted after the
// challenge started is the main reason to edit: participants are copied into
// the document at creation, so a new friendship does not join by itself.
//
// The end date is editable (extend it, or clear it to run with no end) while the
// start date stays fixed: every participant's check-ins already belong to it.
async function updateChallenge(viewer, challengeId, { name, friends, endDate, noEnd, dailyTarget } = {}, today = isoDay()) {
    const challenge = await FriendChallenge.findOne({
        _id: challengeId,
        creator: viewer._id
    });
    if (!challenge) return { error: "not-found" };

    if (name !== undefined) {
        const cleanName = String(name || "").trim().slice(0, 80);
        if (!cleanName) return { error: "invalid-name" };
        challenge.name = cleanName;
    }

    // Only a reading challenge has a target, and only the creator may change
    // it. The change affects today's remaining count, not a streak already
    // earned - the same rule the personal card follows.
    if (dailyTarget !== undefined) {
        if (challenge.kind !== "quran") return { error: "not-reading" };
        const target = Number(dailyTarget);
        if (!Number.isInteger(target) || target < MIN_DAILY_AYAHS || target > MAX_DAILY_AYAHS) {
            return { error: "invalid-target" };
        }
        challenge.dailyTarget = target;
    }

    if (endDate !== undefined || noEnd) {
        const checked = validateChallengeEnd({
            startDate: challenge.startDate,
            endDate,
            noEnd: Boolean(noEnd)
        }, today);
        if (checked.error) return { error: checked.error };
        challenge.endDate = checked.endDate;
    }

    const usernames = Array.from(new Set(
        (Array.isArray(friends) ? friends : [])
            .map((entry) => String(entry || "").trim().toLowerCase())
            .filter(Boolean)
    )).slice(0, MAX_FRIENDS);

    // Only new people can be invited: re-sending an invitation to someone
    // already in the challenge (including a decline) would duplicate the row or
    // reopen an answer they already gave.
    const existing = new Set(challenge.participants.map((entry) => String(entry.user)));
    const remaining = Math.max(0, MAX_FRIENDS - challenge.participants.length);

    const users = usernames.length
        ? await User.find({ username: { $in: usernames } })
            .select("username name telegram telegramChatId")
            .lean()
        : [];
    const keys = users.map((user) => Friendship.keyFor(viewer._id, user._id));
    const acceptedRows = keys.length
        ? await Friendship.find({ status: "accepted", key: { $in: keys } }).select("key").lean()
        : [];
    const friendKeys = new Set(acceptedRows.map((row) => row.key));
    const byUsername = new Map(users.map((user) => [user.username, user]));

    const invited = [];
    for (const username of usernames) {
        if (invited.length >= remaining) break;
        const user = byUsername.get(username);
        if (!user) continue;
        if (String(user._id) === String(viewer._id)) continue;
        if (existing.has(String(user._id))) continue;
        if (!friendKeys.has(Friendship.keyFor(viewer._id, user._id))) continue;
        invited.push(user);
        existing.add(String(user._id));
    }

    for (const user of invited) {
        challenge.participants.push({ user: user._id, status: "pending" });
    }
    await challenge.save();

    for (const user of invited) {
        await appNotifications.push({
            userId: user._id,
            type: "challenge_invite",
            actor: viewer,
            title: "Challenge invitation",
            body: `${label(viewer)} invited you to "${challenge.name}".`,
            link: "/challenges",
            data: { challengeId: String(challenge._id), challengeName: challenge.name }
        });

        notify.safeDeliver(
            user,
            `<b>Hasanath</b> — Challenge invitation\n\n`
            + `${notify.escapeHtml(label(viewer))} invited you to `
            + `<b>${notify.escapeHtml(challenge.name)}</b>.\nOpen Hasanath to accept.`
        ).catch(() => {});
    }

    const doc = await populated(challenge._id);
    return {
        challenge: present(doc, viewer._id, today),
        invited: invited.map((user) => user.username)
    };
}

// The creator removes the whole challenge; anyone else just leaves it. Their
// streak history goes with them, because the card is the record.
async function removeOrLeave(viewer, challengeId) {
    const challenge = await FriendChallenge.findOne({
        _id: challengeId,
        "participants.user": viewer._id
    });
    if (!challenge) return { error: "not-found" };

    await appNotifications.removeRelated(viewer._id, {
        type: "challenge_invite",
        "data.challengeId": String(challenge._id)
    });

    if (String(challenge.creator) === String(viewer._id)) {
        await FriendChallenge.deleteOne({ _id: challenge._id });
        // Everyone still holding an invitation to it would be left with
        // Accept and Decline buttons for a challenge that no longer exists.
        await appNotifications.removeEverywhere({
            type: "challenge_invite",
            "data.challengeId": String(challenge._id)
        });
        return { ok: true, deleted: true };
    }

    challenge.participants = challenge.participants.filter(
        (entry) => String(entry.user) !== String(viewer._id)
    );
    await challenge.save();
    return { ok: true, left: true };
}

// Invitations this account can no longer answer: the challenge was deleted,
// or the account is no longer waiting to answer it (removed from it, or it
// answered on another device). Deleting a challenge removes its invitations
// from now on (removeOrLeave); this clears the ones left from before, and any
// other way one could be stranded, each time the notifications are opened.
// Costs one small query, and nothing at all for an account with no
// invitations.
async function dropDeadInvitations(viewerId) {
    const all = await appNotifications.invitedChallengeIds(viewerId);
    if (!all.length) return 0;
    const ids = all.filter((id) => /^[a-f0-9]{24}$/i.test(id));

    const open = ids.length
        ? await FriendChallenge.find({
            _id: { $in: ids },
            participants: { $elemMatch: { user: viewerId, status: "pending" } }
        }).select("_id").lean()
        : [];
    const alive = new Set(open.map((row) => String(row._id)));
    const dead = all.filter((id) => !alive.has(id));
    if (!dead.length) return 0;

    await appNotifications.removeRelated(viewerId, {
        type: "challenge_invite",
        "data.challengeId": { $in: dead }
    });
    return dead.length;
}

module.exports = {
    dropDeadInvitations,
    isoDay,
    computeStreak,
    bestRunFrom,
    checkinWindow,
    recentDays,
    present,
    listChallenges,
    createChallenge,
    respond,
    updateChallenge,
    toggleCheckin,
    recordAyah,
    removeOrLeave
};
