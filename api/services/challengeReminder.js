// The evening reminder to check in today's challenges.
//
// At the time the person chose (9 PM unless changed; 8 PM, 10 PM or off), in
// their own timezone, every challenge still open for today is gathered.
//
// Their own challenges: one notification lists the ones not yet checked in.
//
// Friend challenges: one notification each (up to three), about the friends
// in it. If friends have already checked in today it says so ("Aisha has
// checked in for Tahajjud today"); if no one has, it asks the person to be
// first and top the leaderboard; and when a friend's streak is ahead it names
// the lead to catch up with.
//
// They go to the bell, so the Android app's notification check puts them on
// the phone too, and to Telegram when Telegram challenge messages are on.
// Nothing is sent when everything is done, and a reminder already sent is
// marked read once what it was about is checked in.
//
// Nothing runs on its own at 9 PM on a serverless host, so this is checked
// whenever the app or the phone asks for notifications (the phone does every
// 15 minutes or so) and sent at most once a day.

const User = require("../models/User.js");
const FriendChallenge = require("../models/FriendChallenge.js");
const AppNotification = require("../models/AppNotification.js");
const appNotifications = require("./appNotifications.js");
const notify = require("./notifications.js");
const { displayNameFor } = require("../utils/displayName.js");

const TIMES = ["20:00", "21:00", "22:00"];
const CHOICES = [...TIMES, "off"];
const DEFAULT_TIME = "21:00";
const TYPE = "challenge_reminder";
const FRIEND_TYPE = "challenge_friend_reminder";
const FRIEND_LIMIT = 3;

function choiceOf(user) {
    const value = user && user.challengeReminder && user.challengeReminder.time;
    return CHOICES.includes(value) ? value : DEFAULT_TIME;
}

// The person's own timezone: the one their browser gave when they chose the
// time, else their prayer-times place, else their Telegram one. Without any
// there is no evening to speak of, so no reminder.
function timezoneOf(user) {
    const candidates = [
        user && user.challengeReminder && user.challengeReminder.timezone,
        user && user.settings && user.settings.locationTimezone,
        user && user.telegram && user.telegram.timezone !== "UTC" ? user.telegram.timezone : "",
    ];
    for (const tz of candidates) {
        if (!tz) continue;
        try {
            new Intl.DateTimeFormat("en-GB", { timeZone: tz });
            return tz;
        } catch (err) { /* not a timezone */ }
    }
    return "";
}

function inWindow(item, today) {
    if (item.startDate && item.startDate > today) return false;
    if (item.endDate && item.endDate < today) return false;
    return true;
}

// Names of the person's own challenges still to check in today.
function pendingOwn(user, today) {
    const names = [];
    for (const c of user.challenges || []) {
        if (!c || !c.challenge) continue;
        if (c.oneTime) {
            if (!c.completed && inWindow(c, today)) names.push(c.challenge);
            continue;
        }
        if (!inWindow(c, today)) continue;
        if (!(c.history || []).includes(today)) names.push(c.challenge);
    }
    return names;
}

// The friend challenges the person joined and has not checked in today,
// each with the other members who have accepted it.
async function pendingShared(user, today) {
    const shared = await FriendChallenge.find({
        participants: { $elemMatch: { user: user._id, status: "accepted" } },
    }).lean();
    const open = [];
    for (const fc of shared) {
        if (!inWindow(fc, today)) continue;
        const me = (fc.participants || []).find((p) => String(p.user) === String(user._id));
        if (!me || (me.history || []).includes(today)) continue;
        const others = (fc.participants || []).filter((p) => p.status === "accepted" && String(p.user) !== String(user._id));
        open.push({ fc, me, others });
    }
    return open;
}

// Every name still to check in today, own and shared.
async function pendingFor(user, today) {
    return [...pendingOwn(user, today), ...(await pendingShared(user, today)).map((item) => item.fc.name)];
}

function namesText(names) {
    if (names.length === 1) return names[0];
    if (names.length === 2) return `${names[0]} and ${names[1]}`;
    return `${names[0]} and ${names.length - 1} others`;
}

// The words for one friend challenge: who has already checked in today, or,
// when no one has, an invitation to be first; and whose streak leads.
function friendMessage({ fc, me, others }, today, people) {
    const nameOf = (p) => displayNameFor(people.get(String(p.user)));
    const done = others.filter((p) => (p.history || []).includes(today));
    const leader = others
        .filter((p) => (p.currentStreak || 0) > (me.currentStreak || 0))
        .sort((a, b) => (b.currentStreak || 0) - (a.currentStreak || 0))[0];
    let title;
    let body;
    if (done.length) {
        const who = namesText(done.map(nameOf));
        title = `${who} ${done.length === 1 ? "has" : "have"} checked in for ${fc.name} today`;
        body = done.length === others.length
            ? "Everyone else is done. Check in too and keep your streak going."
            : "Check in too and keep your streak going.";
    } else {
        title = `No one has checked in for ${fc.name} yet today`;
        body = "Be the first: complete it and top the leaderboard.";
    }
    if (leader) {
        const days = leader.currentStreak;
        body += ` ${nameOf(leader)} leads with a ${days}-day streak.`;
    }
    return { title, body, actor: done[0] ? people.get(String(done[0].user)) : null };
}

function listText(names) {
    const shown = names.slice(0, 3).join(", ");
    return names.length > 3 ? `${shown} and ${names.length - 3} more` : shown;
}

// Check one signed-in user. Returns "sent", "done" (nothing left), or "".
async function runFor(user, now = new Date()) {
    if (!user || !user._id) return "";
    const time = choiceOf(user);
    if (time === "off") return "";
    const tz = timezoneOf(user);
    if (!tz) return "";
    const today = notify.localDateKey(now, tz);

    // After a check-in, today's unread reminders about it are put away.
    const sentToday = user.challengeReminder && user.challengeReminder.lastSent === today;
    if (sentToday) return putAway(user, today, now);
    if (notify.localHhMm(now, tz) < time) return "";

    // Claimed before sending, so two checks at once cannot both send.
    const claim = await User.updateOne(
        { _id: user._id, "challengeReminder.lastSent": { $ne: today } },
        { $set: { "challengeReminder.lastSent": today } },
    );
    if (!claim.modifiedCount) return "";
    if (!user.challengeReminder) user.challengeReminder = {};
    user.challengeReminder.lastSent = today;

    const own = pendingOwn(user, today);
    const shared = await pendingShared(user, today);
    if (!own.length && !shared.length) return "done";

    // Yesterday's unread reminders are replaced, not stacked.
    await AppNotification.deleteMany({ user: user._id, type: { $in: [TYPE, FRIEND_TYPE] } });
    const telegramLines = [];

    if (own.length) {
        const title = own.length === 1
            ? "A challenge is waiting for today's check-in"
            : `${own.length} challenges are waiting for today's check-in`;
        await appNotifications.push({
            userId: user._id,
            type: TYPE,
            title,
            body: listText(own),
            link: "/challenges?tab=self",
            data: { date: today, count: own.length },
        });
        telegramLines.push(`<b>${notify.escapeHtml(title)}</b>\n${notify.escapeHtml(listText(own))}`);
    }

    if (shared.length) {
        const ids = [...new Set(shared.flatMap((item) => item.others.map((p) => String(p.user))))];
        const found = ids.length ? await User.find({ _id: { $in: ids } }).select("name username email").lean() : [];
        const people = new Map(found.map((p) => [String(p._id), p]));
        for (const item of shared.slice(0, FRIEND_LIMIT)) {
            const { title, body, actor } = friendMessage(item, today, people);
            await appNotifications.push({
                userId: user._id,
                type: FRIEND_TYPE,
                actor: actor || undefined,
                title,
                body,
                link: "/challenges?tab=friends",
                data: { date: today, challengeId: String(item.fc._id) },
            });
            telegramLines.push(`<b>${notify.escapeHtml(title)}</b>\n${notify.escapeHtml(body)}`);
        }
        if (shared.length > FRIEND_LIMIT) {
            const rest = shared.slice(FRIEND_LIMIT).map((item) => item.fc.name);
            telegramLines.push(notify.escapeHtml(`Also waiting: ${listText(rest)}`));
        }
    }

    if (notify.wantsEvent && notify.wantsEvent(user, "challenges")) {
        await notify.safeDeliver(user, `${telegramLines.join("\n\n")}\n\nOpen Hasanath to check in.`);
    }
    return "sent";
}

// Today's reminders already sent: mark each read once what it was about is
// checked in. "done" when nothing is left open at all.
async function putAway(user, today, now) {
    const open = await AppNotification.find({ user: user._id, type: { $in: [TYPE, FRIEND_TYPE] }, readAt: null }).lean();
    if (!open.length) return "";
    const ownLeft = pendingOwn(user, today).length;
    const sharedLeft = new Set((await pendingShared(user, today)).map((item) => String(item.fc._id)));
    const finished = open.filter((n) => (n.type === TYPE
        ? ownLeft === 0
        : !sharedLeft.has(String(n.data && n.data.challengeId))));
    if (!finished.length) return "";
    await AppNotification.updateMany({ _id: { $in: finished.map((n) => n._id) } }, { $set: { readAt: now } });
    return finished.length === open.length ? "done" : "";
}

async function safeRunFor(user, now) {
    try {
        return await runFor(user, now);
    } catch (err) {
        console.error("challengeReminder:", err.message);
        return "";
    }
}

module.exports = { CHOICES, TIMES, DEFAULT_TIME, TYPE, FRIEND_TYPE, choiceOf, timezoneOf, pendingFor, pendingOwn, pendingShared, friendMessage, runFor, safeRunFor };
