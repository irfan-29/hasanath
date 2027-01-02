// Notification preferences, message building and due-detection.
//
// Two delivery paths, because they have very different characteristics on a
// serverless host:
//
//   * Event-driven (challenges, salah log, new post) - fired inline from the
//     route that caused them. Deterministic, no scheduler.
//
//   * Time-based (ayah of the day, daily digest) - nothing is running at 05:30,
//     so a due-check endpoint decides who is owed a message. It is called when
//     the user next opens the app (works on any Vercel plan) and optionally from
//     a cron job for exact delivery.

const { sendTelegramMessage, buildStreakSummary } = require("../utils/telegram.js");
const prayerTimes = require("./prayerTimes.js");
const salah = require("./salah.js");
const mongoose = require("mongoose");

const EVENT_KEYS = ["challenges", "salahTracker", "newPost", "salahTimings", "ayahOfTheDay"];
// Only these two are time-based. The rest fire from the request that caused
// them, so a clock time would be meaningless for them.
const SCHEDULED_KEYS = ["ayahOfTheDay", "salahTimings"];
const DEFAULT_TZ = "UTC";

// --- Time helpers -----------------------------------------------------------

// Wall-clock in the user's own timezone. `Intl` is the only reliable way to do
// this without shipping a tz database, and it handles DST for us.
function localParts(date, timeZone) {
    let safeTz = timeZone;
    try {
        new Intl.DateTimeFormat("en-GB", { timeZone: safeTz });
    } catch (err) {
        safeTz = DEFAULT_TZ;
    }
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: safeTz,
        hour12: false,
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit"
    }).formatToParts(date);

    const out = {};
    for (const p of parts) out[p.type] = p.value;
    // Intl renders midnight as "24" in some Node versions.
    if (out.hour === "24") out.hour = "00";
    return out;
}

function localDateKey(date, timeZone) {
    const p = localParts(date, timeZone);
    return `${p.year}-${p.month}-${p.day}`;
}

function localHhMm(date, timeZone) {
    const p = localParts(date, timeZone);
    return `${p.hour}:${p.minute}`;
}

function normaliseHhMm(value, fallback) {
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value || "").trim());
    return m ? `${String(m[1]).padStart(2, "0")}:${m[2]}` : fallback;
}

// --- Preferences ------------------------------------------------------------

function telegramPrefs(user) {
    const tg = (user && user.telegram) || {};
    const events = tg.events || {};
    return {
        enabled: Boolean(tg.enabled),
        chatId: (user && user.telegramChatId) || "",
        timezone: tg.timezone || DEFAULT_TZ,
        events: Object.fromEntries(EVENT_KEYS.map((k) => [k, Boolean(events[k])])),
        times: {
            ayahOfTheDay: normaliseHhMm(tg.times && tg.times.ayahOfTheDay, "05:30"),
            salahTimings: normaliseHhMm(tg.times && tg.times.salahTimings, "05:00")
        },
        lastSent: tg.lastSent || {}
    };
}

function wantsEvent(user, key) {
    const prefs = telegramPrefs(user);
    return prefs.enabled && Boolean(prefs.chatId) && prefs.events[key];
}

// --- Message builders -------------------------------------------------------

// Telegram HTML parse mode only understands a small tag set, so any user-supplied
// text (challenge names, post bodies, location) must be escaped or it can break
// the parse and silently drop the whole message.
function escapeHtml(str) {
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

async function buildSalahTimingsMessage(user) {
    const settings = (user && user.settings) || {};
    const location = settings.location || "";
    try {
        // Coordinates travel with the saved place, so the message is computed
        // for exactly the spot the page shows - not an address lookup that may
        // pick a same-named town. Legacy accounts without coordinates still
        // resolve through the five old city names or a lookup.
        const place = await prayerTimes.resolveLocation(settings);
        // No place saved yet: there is nothing to send until one is picked.
        if (!place) return null;
        const details = await prayerTimes.fetchTimings({
            latitude: place.latitude,
            longitude: place.longitude,
            method: settings.calculationMethod,
            school: settings.asrSchool,
            timezone: place.timezone,
            // The digest follows the same clock convention as the page.
            timeFormat: settings.timeFormat,
            // ...and the same Hijri date the reader sees there.
            hijriAdjustment: settings.hijriAdjustment
        });
        if (!details) return null;

        const hijriLabel = details.hijri
            ? [details.hijri.day, details.hijri.month, details.hijri.year]
                .filter(Boolean).join(" ")
            : "";

        const lines = [
            `<b>Hasanath</b> — ${escapeHtml(place.label || location)}`,
            `Today, ${escapeHtml(hijriLabel)}`,
            ""
        ];
        for (const entry of details.prayerTimes) {
            if (/^\d{1,2}:\d{2}(\s?[AP]M)?$/i.test(entry.time)) {
                lines.push(`${entry.timeType}: ${escapeHtml(entry.time)}`);
            }
        }
        return lines.join("\n");
    } catch (err) {
        return null;
    }
}

// The salah log stores an ISO day key. The logging route sends one; the manual
// preview sends the reader's long label. Accept both, and give up on anything
// else rather than inventing a date.
function toIsoDay(value) {
    const raw = String(value || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    const parsed = new Date(raw);
    if (isNaN(parsed.getTime())) return null;
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, "0");
    const d = String(parsed.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

function buildSalahLogMessage(user, dateLabel) {
    const settings = (user && user.settings) || {};
    const names = salah.prayerNames(settings);
    // The route passes the stored ISO key. The Telegram preview passes the
    // reader's label, so normalise both rather than requiring one shape.
    const iso = toIsoDay(dateLabel);
    const row = iso ? salah.dayRow(user.salahLog || [], iso) : null;
    // An excused prayer is sent as one with no entry: this message may go to
    // a chat that other people read, and the excuse is the sister's own.
    const values = (row ? salah.parseValues(row.values, names.length) : [])
        .map((status) => (salah.kindFor(settings, status) === "excused" ? "" : status));

    const done = [];
    const missed = [];
    names.forEach((name, index) => {
        const status = values[index] || "";
        if (!status) return;
        if (salah.bucketFor(settings, status) === "missed") missed.push(name);
        else done.push(name);
    });

    const lines = [`<b>Hasanath</b> — ${escapeHtml(dateLabel || iso || "")}`, ""];
    if (!row) {
        lines.push("Nothing logged yet today.");
        return lines.join("\n");
    }
    lines.push(`Logged: ${done.length}/${names.length}`);
    lines.push("");
    names.forEach((name, index) => {
        const status = values[index] || "";
        const mark = !status ? "\u25cb" : salah.bucketFor(settings, status) === "missed" ? "\u2715" : "\u2713";
        lines.push(`${mark} ${name}${status ? ` — ${escapeHtml(status)}` : ""}`);
    });
    if (missed.length) lines.push("", `Missed: ${missed.join(", ")}`);
    return lines.join("\n");
}

function buildNewPostMessage(post) {
    const kind = post.isVideo ? "New video" : "New post";
    const lines = [`<b>Hasanath</b> — ${kind}`, ""];
    if (post.isVideo && post.video && post.video.url) {
        if (post.content) lines.push(escapeHtml(post.content), "");
        lines.push(`Watch: ${escapeHtml(post.video.url)}`);
    } else if (post.isVideo) {
        lines.push(`Watch: https://youtu.be/${escapeHtml(post.content)}`);
    } else {
        lines.push(escapeHtml(post.content || ""));
        if (post.images && post.images.length) lines.push("", post.images.length === 1 ? "With a photo." : `With ${post.images.length} photos.`);
    }
    if (post.reference) lines.push("", `<i>${escapeHtml(post.reference)}</i>`);
    if (post.authorName) lines.push("", `— ${escapeHtml(post.authorName)}`);
    return lines.join("\n");
}

// Preview for one module, used by the per-module "Send now" buttons so a user
// can check exactly what that notification will look like before relying on it.
async function buildModulePreview(user, module, { dateLabel } = {}) {
    switch (module) {
        case "challenges": {
            const challenges = (user.challenges || []).map((c) => ({
                id: String(c._id),
                name: c.challenge,
                currentStreak: c.currentStreak || 0,
                maxStreak: c.maxStreak || 0
            }));
            if (!challenges.length) {
                return "<b>Hasanath</b> — Challenges\n\nYou haven't added any challenges yet.";
            }
            // Nothing ticked: this is a preview of the current standings.
            return buildStreakSummary({ date: dateLabel || "", completed: [], challenges });
        }
        case "salahTracker":
            return buildSalahLogMessage(user, dateLabel || "");
        case "salahTimings":
            return await buildSalahTimingsMessage(user);
        case "ayahOfTheDay": {
            const AyahOfTheDay = require("../models/AyahOfTheDay.js");
            const now = new Date();
            const key = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(now.getUTCDate()).padStart(2, "0")}`;
            const ayah = await AyahOfTheDay.findOne({ date: key }).lean();
            if (!ayah) {
                return "<b>Ayah of the day</b>\n\nNot available yet — open the Quran page once to generate today's ayah.";
            }
            const lines = ["<b>Ayah of the day</b>", ""];
            if (ayah.arabicText) lines.push(escapeHtml(ayah.arabicText));
            if (ayah.translationText) {
                lines.push("");
                lines.push(`<i>${escapeHtml(ayah.translationText)}</i>`);
            }
            const label = ayah.surahName
                ? `${ayah.surahName} ${ayah.ayahNo}`
                : `Surah ${ayah.surahNo} ${ayah.ayahNo}`;
            lines.push("", escapeHtml(ayah.translationLabel || ""), escapeHtml(label));
            return lines.join("\n");
        }
        case "newPost": {
            const Posts = mongoose.models.Posts;
            if (Posts) {
                // Only a post that is actually in the feed can be the sample.
                // A held or rejected post has not been announced, so showing it
                // here would leak content the feed is deliberately hiding.
                const latest = await Posts.find({ status: { $nin: ["pending", "rejected"] } })
                    .sort({ _id: -1 })
                    .limit(1)
                    .lean();
                if (latest.length) return buildNewPostMessage(latest[0]);
            }
            return "<b>Hasanath</b> — New post\n\nNo posts yet. This is what subscribers will be sent when you add one.";
        }
        default:
            return null;
    }
}

function summariseChallenges(challenges, completedIds) {
    if (!challenges.length) return "No challenges yet.";
    const done = challenges.filter((c) => completedIds.includes(String(c._id)));
    return `Done today: ${done.length}/${challenges.length}\n` + challenges
        .map((c) => `${completedIds.includes(String(c._id)) ? "\u2713" : "\u25CB"} ${c.challenge} — ${c.currentStreak || 0} day streak (best ${c.maxStreak || 0})`)
        .join("\n");
}

// --- Sending ----------------------------------------------------------------

// Returns true when a message was actually delivered.
async function deliver(user, text) {
    const prefs = telegramPrefs(user);
    if (!prefs.enabled || !prefs.chatId || !text) return false;
    const result = await sendTelegramMessage({ chatId: prefs.chatId, text });
    return Boolean(result.sent);
}

// Fire-and-observe for route handlers: never let a notification break the
// action the user actually took.
async function safeDeliver(user, text) {
    try {
        return await deliver(user, text);
    } catch (err) {
        console.error("notify: deliver failed -", err.message);
        return false;
    }
}

function markSent(user, key, dateKey) {
    if (!user.telegram) user.telegram = {};
    if (!user.telegram.lastSent) user.telegram.lastSent = {};
    user.telegram.lastSent[key] = dateKey;
}

module.exports = {
    EVENT_KEYS,
    SCHEDULED_KEYS,
    escapeHtml,
    localParts,
    localDateKey,
    localHhMm,
    normaliseHhMm,
    telegramPrefs,
    wantsEvent,
    buildSalahTimingsMessage,
    buildSalahLogMessage,
    buildNewPostMessage,
    buildModulePreview,
    summariseChallenges,
    deliver,
    safeDeliver,
    markSent,
    buildStreakSummary
};
