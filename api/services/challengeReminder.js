// The evening reminder to check in today's challenges.
//
// At the time the person chose (9 PM unless changed; 8 PM, 10 PM or off), in
// their own timezone, every challenge still open for today is gathered: their
// own challenges and the friend challenges they joined. If any is not yet
// checked in, one notification lists them. It goes to the bell, so the
// Android app's notification check puts it on the phone too, and to Telegram
// when Telegram challenge messages are on. Nothing is sent when everything is
// done, and a reminder already sent is marked read once the last challenge is
// checked in.
//
// Nothing runs on its own at 9 PM on a serverless host, so this is checked
// whenever the app or the phone asks for notifications (the phone does every
// 15 minutes or so) and sent at most once a day.

const User = require("../models/User.js");
const FriendChallenge = require("../models/FriendChallenge.js");
const AppNotification = require("../models/AppNotification.js");
const appNotifications = require("./appNotifications.js");
const notify = require("./notifications.js");

const TIMES = ["20:00", "21:00", "22:00"];
const CHOICES = [...TIMES, "off"];
const DEFAULT_TIME = "21:00";
const TYPE = "challenge_reminder";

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

// Names of the challenges still to check in today.
async function pendingFor(user, today) {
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
    const shared = await FriendChallenge.find({
        participants: { $elemMatch: { user: user._id, status: "accepted" } },
    }).lean();
    for (const fc of shared) {
        if (!inWindow(fc, today)) continue;
        const me = (fc.participants || []).find((p) => String(p.user) === String(user._id));
        if (me && !(me.history || []).includes(today)) names.push(fc.name);
    }
    return names;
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

    // After the last check-in, an unread reminder from today is put away.
    const sentToday = user.challengeReminder && user.challengeReminder.lastSent === today;
    if (sentToday) {
        const open = await AppNotification.findOne({ user: user._id, type: TYPE, readAt: null }).lean();
        if (open && (await pendingFor(user, today)).length === 0) {
            await AppNotification.updateMany({ user: user._id, type: TYPE, readAt: null }, { $set: { readAt: now } });
            return "done";
        }
        return "";
    }
    if (notify.localHhMm(now, tz) < time) return "";

    // Claimed before sending, so two checks at once cannot both send.
    const claim = await User.updateOne(
        { _id: user._id, "challengeReminder.lastSent": { $ne: today } },
        { $set: { "challengeReminder.lastSent": today } },
    );
    if (!claim.modifiedCount) return "";
    if (!user.challengeReminder) user.challengeReminder = {};
    user.challengeReminder.lastSent = today;

    const names = await pendingFor(user, today);
    if (!names.length) return "done";

    // Yesterday's unread reminder is replaced, not stacked.
    await AppNotification.deleteMany({ user: user._id, type: TYPE });
    const title = names.length === 1
        ? "A challenge is waiting for today's check-in"
        : `${names.length} challenges are waiting for today's check-in`;
    await appNotifications.push({
        userId: user._id,
        type: TYPE,
        title,
        body: listText(names),
        link: "/challenges",
        data: { date: today, count: names.length },
    });
    if (notify.wantsEvent && notify.wantsEvent(user, "challenges")) {
        await notify.safeDeliver(user, `<b>${notify.escapeHtml(title)}</b>\n${notify.escapeHtml(listText(names))}\n\nOpen Hasanath to check in.`);
    }
    return "sent";
}

async function safeRunFor(user, now) {
    try {
        return await runFor(user, now);
    } catch (err) {
        console.error("challengeReminder:", err.message);
        return "";
    }
}

module.exports = { CHOICES, TIMES, DEFAULT_TIME, TYPE, choiceOf, timezoneOf, pendingFor, runFor, safeRunFor };
