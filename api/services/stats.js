// Builds one aggregated report for the stats module.
//
// The user document already carries every personal module's raw data; this
// service only groups it into reusable charts / summaries so the frontend can
// stay presentation-only and the API stays stable if a report is copied.

const salah = require("./salah.js");

function isoKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

// Handles the two Salah date formats the app has ever written: an ISO key or
// the long English label from the pre-React page. Anything unparseable is
// ignored so a stray hand-edited row cannot crash the whole report.
function toIsoKey(value) {
    const raw = String(value || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    const parsed = new Date(raw);
    if (isNaN(parsed.getTime())) return null;
    return isoKey(parsed);
}

function clampDayCount(value) {
    const days = Number(value) || 30;
    return Math.min(Math.max(days, 7), 365);
}

// The report is anchored to the reader's calendar day, not the server's.
// Vercel runs in UTC, so between local midnight and the UTC date change an
// entry logged for "today" (say 02:00 in India) sat one day after the range's
// last day and the whole report read as empty. The browser sends its local
// YYYY-MM-DD; a missing or malformed value falls back to the server's date.
// Noon avoids a daylight-saving shift moving the key to the previous day.
function resolveReportDay(value) {
    if (value instanceof Date && !isNaN(value.getTime())) return value;
    const raw = String(value || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        const parsed = new Date(`${raw}T12:00:00`);
        if (!isNaN(parsed.getTime())) return parsed;
    }
    return new Date();
}

// Build the day range oldest-first. It is inclusive on both ends, including
// today, so a report generated at 08:00 still shows what has already been
// logged that day.
function dayRange(days, today = new Date()) {
    const out = [];
    for (let index = 0; index < days; index += 1) {
        out.push(isoKey(new Date(today.getTime() - ((days - 1 - index) * 24 * 60 * 60 * 1000))));
    }
    return out;
}

// `loggedDays` must be a Set of ISO keys. Returns a pair of streaks over all
// history, not just the displayed window, and feels more like an honest
// "did I stop?" answer.
function activeStreak(loggedDays, today = new Date()) {
    const todayKey = isoKey(today);
    // A future date is not history yet. Ignoring it keeps a mistaken forward
    // entry (or an older client) from counting towards "best", while today and
    // every earlier day still count normally.
    const pastDays = new Set(
        [...loggedDays].filter((dateKey) => dateKey <= todayKey)
    );

    let cursor = new Date(today.getTime());
    // A person who opens at 07:59 has not yet lost today's streak, so if today
    // is empty we start counting from yesterday.
    if (!pastDays.has(todayKey)) {
        cursor.setDate(cursor.getDate() - 1);
    }
    let current = 0;
    while (pastDays.has(isoKey(cursor))) {
        current += 1;
        cursor.setDate(cursor.getDate() - 1);
    }

    let best = 0;
    let run = 0;
    let previous = null;
    for (const dateKey of [...pastDays].sort()) {
        if (previous && new Date(dateKey).getTime() - new Date(previous).getTime() === 24 * 60 * 60 * 1000) {
            run += 1;
        } else {
            run = 1;
        }
        best = Math.max(best, run);
        previous = dateKey;
    }

    return { current, best };
}

// --- Salah ---------------------------------------------------------------
//
// A day is one { date, values } row. It is split against the account's current
// prayer list, so a custom prayer (Tahajjud) gets its own bar exactly like a
// fard one.
//
// Each logged value is scored by salah.scoreFor: the graph segment it is drawn
// in (good / late / missed / other) and whether it counts as on time. Every
// value an account added itself is drawn as "other"; whether it is on time is
// the choice made for it in Settings > Salah. So the on-time rate is
//
//   (standard on-time values + custom values that count) / everything logged
//
// and a custom value that does not count lowers the rate, as "Late" does.
//
// A perfect day is about the five fard prayers only: all five logged, none
// missed. Custom prayers (Tahajjud, Witr) are extra; adding one must not undo
// the perfect days already earned, and leaving one unlogged does not spoil a
// day.
function buildSalahStats(user, days, today = new Date()) {
    const range = dayRange(days, today);
    const settings = (user && user.settings) || {};
    const names = salah.prayerNames(settings);
    const fard = new Set(salah.CORE_PRAYERS.map((name) => name.toLowerCase()));
    const allDays = new Set();

    // Keyed by day so a hand-edited duplicate is collapsed onto the same key
    // rather than counted twice.
    const byDay = new Map();
    for (const entry of (user && user.salahLog) || []) {
        const dateKey = toIsoKey(entry?.date);
        if (!dateKey) continue;
        allDays.add(dateKey);
        byDay.set(dateKey, salah.parseValues(entry.values, names.length));
    }

    // Scores are stored per prayer and per day, not just as one total, because
    // each prayer's graph needs its own bar rather than a single rate.
    const perPrayer = Object.fromEntries(names.map((prayer) => [prayer, {
        good: 0, late: 0, missed: 0, other: 0, onTime: 0, entries: 0
    }]));
    const daily = [];
    const totals = { good: 0, late: 0, missed: 0, other: 0 };
    let perfectDays = 0;
    let activeDays = 0;
    let totalOnTime = 0;

    for (const dateKey of range) {
        const values = byDay.get(dateKey) || [];
        const day = { good: 0, late: 0, missed: 0, other: 0 };
        let dayLogged = 0;
        let fardLogged = 0;
        let fardMissed = 0;

        names.forEach((prayer, index) => {
            const status = values[index] || "";
            if (!status) return;

            dayLogged += 1;
            const { segment, onTime } = salah.scoreFor(settings, status);
            perPrayer[prayer][segment] += 1;
            day[segment] += 1;
            totals[segment] += 1;
            if (onTime) {
                perPrayer[prayer].onTime += 1;
                totalOnTime += 1;
            }
            if (fard.has(prayer.toLowerCase())) {
                fardLogged += 1;
                if (segment === "missed") fardMissed += 1;
            }
        });

        if (dayLogged) activeDays += 1;
        if (fardLogged === salah.CORE_PRAYERS.length && fardMissed === 0) perfectDays += 1;

        daily.push({ date: dateKey, logged: dayLogged, ...day });
    }

    const streaks = activeStreak(allDays, today);
    const totalEntries = totals.good + totals.late + totals.missed + totals.other;

    const prayers = names.map((prayer) => {
        const row = perPrayer[prayer];
        const total = row.good + row.late + row.missed + row.other;
        return {
            prayer,
            ...row,
            entries: row.entries || total, // entries is the legacy field name.
            rate: Math.round((row.onTime / Math.max(total, 1)) * 100)
        };
    });

    return {
        days,
        prayers,
        daily,
        summary: {
            perfectDays,
            activeDays,
            onTimeRate: Math.round((totalOnTime / Math.max(totalEntries, 1)) * 100),
            totals,
            streaks
        }
    };
}

// --- Challenges -----------------------------------------------------------
//
// A check-in history is recorded from now on. Older challenges without rows
// still report their streaks, and their graph simply leaves history blank.
function buildChallengeStats(challenges, days = 30, today = new Date()) {
    const list = (challenges || []).map((challenge) => {
        const history = (challenge.history || []).map(toIsoKey).filter(Boolean);
        const unique = [...new Set(history)].sort().reverse();
        const { current, best } = activeStreak(new Set(unique), today);
        const recent = unique.filter((dateKey) => dateKey >= isoKey(new Date(today.getTime() - ((days - 1) * 24 * 60 * 60 * 1000))));

        return {
            id: String(challenge._id || ""),
            name: challenge.challenge,
            currentStreak: Number(challenge.currentStreak) || 0,
            storedStreak: Number(challenge.currentStreak) || 0,
            storedBest: Number(challenge.maxStreak) || 0,
            historyCount: unique.length,
            recentCheckIns: recent,
            // The streak set is the best guess we can make for legacy rows that
            // do not yet carry their own history: the user has told us how many
            // days they are at now.
            streakBreakdown: Object.assign(
                { current, best },
                unique.length === 0
                    ? { fallback: { current: Number(challenge.currentStreak) || 0, best: Number(challenge.maxStreak) || 0 } }
                    : {}
            )
        };
    });

    const active = list.filter((challenge) => challenge.storedStreak > 0);
    return {
        days,
        challenges: list,
        summary: {
            total: list.length,
            active: active.length,
            bestStreak: list.reduce((best, challenge) => Math.max(best, challenge.storedBest), 0),
            checkInTotal: list.reduce((total, challenge) => total + challenge.historyCount, 0),
            recentCheckInTotal: list.reduce((total, challenge) => total + challenge.recentCheckIns.length, 0)
        }
    };
}

// --- Charity ---------------------------------------------------------------
//
// Group each donation into its own month, and expose per-goal progress so a
// user looking for "am I on track this month?" doesn't have to compute it.
function buildCharityStats(charities, months = 6, today = new Date()) {
    const list = (charities || []).map((charity) => {
        const donations = charity.donations || [];
        const donated = donations.reduce((total, donation) => total + (Number(donation.amount) || 0), 0);
        return {
            id: String(charity._id || ""),
            name: charity.name,
            period: charity.period,
            targetAmount: Number(charity.targetAmount) || 0,
            donated,
            donationCount: donations.length
        };
    });

    const labels = [];
    const monthTotals = [];
    for (let index = months - 1; index >= 0; index -= 1) {
        const monthStart = new Date(today.getFullYear(), today.getMonth() - index, 1);
        const monthEnd = new Date(today.getFullYear(), today.getMonth() - index + 1, 0);
        const startKey = isoKey(monthStart);
        const endKey = isoKey(monthEnd);
        labels.push(monthStart.toLocaleDateString("en-GB", { month: "short", year: "numeric" }));

        let total = 0;
        for (const charity of charities || []) {
            for (const donation of charity.donations || []) {
                const date = String(donation.date || "").slice(0, 10);
                if (date < startKey || date > endKey) continue;
                total += Number(donation.amount) || 0;
            }
        }
        monthTotals.push(Math.round(total * 100) / 100);
    }

    // Recent donations bring a single list together across every charity.
    // Sorted newest first; donations sharing a date keep newest-ADDED first,
    // matching the order the charity page shows. `seq` is the insertion
    // position inside its charity and is stripped before serving.
    const recent = [];
    for (const charity of charities || []) {
        const rows = charity.donations || [];
        for (let i = 0; i < rows.length; i += 1) {
            recent.push({
                id: String(charity._id || ""),
                charity: charity.name,
                amount: Number(rows[i].amount) || 0,
                date: rows[i].date,
                note: rows[i].note || "",
                seq: i
            });
        }
    }
    recent.sort((a, b) => {
        const byDate = String(b.date || "").localeCompare(String(a.date || ""));
        return byDate !== 0 ? byDate : b.seq - a.seq;
    });

    const totalDonated = list.reduce((sum, charity) => sum + charity.donated, 0);
    const donationCount = list.reduce((sum, charity) => sum + charity.donationCount, 0);

    // The chart's yardstick is the giving target itself, not the largest
    // month - a full bar should mean "the monthly targets were met", the way
    // the per-charity bars read. Only monthly-period charities count toward
    // it; with none set, the client falls back to scaling by the largest
    // month.
    const monthlyTarget = (charities || [])
        .filter((charity) => (charity.period || "monthly") === "monthly")
        .reduce((sum, charity) => sum + (Number(charity.targetAmount) || 0), 0);

    return {
        months,
        goals: list,
        monthly: {
            labels,
            amounts: monthTotals,
            target: Math.round(monthlyTarget * 100) / 100
        },
        recent: recent.slice(0, 12).map(({ seq, ...entry }) => entry),
        summary: {
            goals: list.length,
            amount: totalDonated,
            donations: donationCount,
            activeGoals: list.filter((charity) => charity.targetAmount > 0).length,
            avgPerGoal: list.length ? Math.round((totalDonated / list.length) * 100) / 100 : 0
        }
    };
}

function buildStats(user, { days = 30, charityMonths = 6, challengeDays, today } = {}) {
    const generatedAt = new Date();
    // Anchor every report to the reader's day. The server's clock only decides
    // the timestamp on the report; it must not decide which day is "today".
    const reportDay = resolveReportDay(today);
    const windowDays = clampDayCount(days);
    // Challenges keep their own window: the module filter on the stats page
    // selects salah and challenges independently, so the challenge report no
    // longer inherits the salah range (fallback stays the old shared range
    // for callers that do not pass challengeDays).
    const challengeWindow = challengeDays === undefined
        ? Math.min(windowDays, 90)
        : Math.min(clampDayCount(challengeDays), 90);
    return {
        generatedAt: generatedAt.toISOString(),
        days: windowDays,
        challengeDays: challengeWindow,
        charityMonths,
        salah: buildSalahStats(user, windowDays, reportDay),
        challenges: buildChallengeStats(user.challenges || [], challengeWindow, reportDay),
        charity: buildCharityStats(user.charities || [], Math.max(3, Math.min(charityMonths, 12)), reportDay)
    };
}

module.exports = {
    buildStats,
    buildSalahStats,
    buildChallengeStats,
    buildCharityStats
};
