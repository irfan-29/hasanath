// Builds one aggregated report for the stats module.
//
// The user document already carries every personal module's raw data; this
// service only groups it into reusable charts / summaries so the frontend can
// stay presentation-only and the API stays stable if a report is copied.

const salah = require("./salah.js");
const { shiftDay } = require("../utils/challengeDays.js");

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
function buildSalahStats(user, days, today = new Date(), view = {}) {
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

            const scored = salah.scoreFor(settings, status);
            // These are the first page's figures, which knew four segments. An
            // excused prayer is not an entry at all here, and one made up
            // later is drawn with the late ones, as a prayer that was prayed
            // and was not on time.
            if (scored.segment === "excused") return;
            const segment = scored.segment === "qaza" ? "late" : scored.segment;
            const onTime = scored.onTime;
            dayLogged += 1;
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
        },
        // What the Salah stats page draws. The fields above are the first
        // stats page's, kept as they were for a copy of the app that still
        // has that page.
        report: buildSalahReport(user, today, { days, month: view.month, year: view.year })
    };
}

// --- Salah: the report behind the Salah stats page -------------------------
//
// The page is about the five daily prayers. Each is a slot on a day, and a
// slot is one of (salah.kindFor):
//
//   good     in jamath, on time, or a value of the account's own that counts
//   late     late
//   qaza     made up after its time
//   missed   not prayed
//   other    a value of the account's own that does not count as on time
//   excused  not owed
//   none     nothing logged
//
// A slot is due from the first day the account ever logged, so a person who
// starts today is not shown a month of empty days; and on the report day only
// what is logged is due, because the later prayers have not come yet. An
// excused slot is never due. Every rate is on-time slots out of due slots: a
// prayer left without an entry lowers it exactly as a late one does, and an
// excused one leaves it where it was.
//
// Prayers the account added itself (Tahajjud, Witr) are extra. Each has its
// own line among the prayers, counted over what was logged, and they stay out
// of the streak, the rates, the month and the year.

const SLOT_KINDS = ["good", "late", "qaza", "missed", "other", "excused", "none"];
const JAMATH = "In Jamath";
const FARD = salah.CORE_PRAYERS.length;
// The window the tips and the "last 30 days" figure are worked out over.
const TIP_DAYS = 30;
const MAX_TIPS = 3;
// How far back the history is read: ten years. A row dated before that (a
// mistyped year sent straight to the API) would otherwise make every empty
// day since then a day "not logged", and the streak a walk through centuries.
const HISTORY_DAYS = 3660;

function dayOfWeek(key) {
    const [y, m, d] = key.split("-").map(Number);
    return new Date(y, m - 1, d, 12).getDay();
}

function daysInMonth(year, month) {
    return new Date(year, month, 0).getDate();
}

function pad(value) {
    return String(value).padStart(2, "0");
}

// Everything the account logged, read once: each day's values and what each
// one means. Days after the report day are left out: a date nobody can have
// prayed on yet is not history.
function salahHistory(user, today) {
    const settings = (user && user.settings) || {};
    const list = salah.prayerList(settings);
    const names = list.map((prayer) => prayer.name);
    const lower = names.map((name) => name.toLowerCase());
    // Where each of the five sits in the account's own order, Fajr first.
    const coreIndex = salah.CORE_PRAYERS.map((name) => lower.indexOf(name.toLowerCase()));

    const known = new Map();
    const kindOf = (value) => {
        if (!value) return "none";
        if (!known.has(value)) known.set(value, salah.kindFor(settings, value));
        return known.get(value);
    };

    const todayKey = isoKey(today);
    const oldest = shiftDay(todayKey, -HISTORY_DAYS);
    const days = new Map();
    const seen = new Set();
    let start = null;
    for (const entry of (user && user.salahLog) || []) {
        const dateKey = toIsoKey(entry && entry.date);
        // The first row of a day is the one every other reader uses (dayRow).
        if (!dateKey || dateKey > todayKey || dateKey < oldest || seen.has(dateKey)) continue;
        seen.add(dateKey);
        const values = salah.parseValues(entry.values, names.length);
        if (!values.some(Boolean)) continue;
        days.set(dateKey, { values, kinds: values.map(kindOf) });
        if (!start || dateKey < start) start = dateKey;
    }

    const empty = { values: names.map(() => ""), kinds: names.map(() => "none") };
    const tracked = (dateKey) => Boolean(start) && dateKey >= start && dateKey <= todayKey;
    return {
        list,
        names,
        coreIndex,
        todayKey,
        start,
        // The days that have anything logged, as they were read.
        days,
        dayOf: (dateKey) => days.get(dateKey) || empty,
        tracked,
        isDue: (dateKey, kind) => tracked(dateKey) && kind !== "excused" && (dateKey < todayKey || kind !== "none"),
        // before the first entry, a day gone by, the report day, or one to come
        stateOf: (dateKey) => {
            if (dateKey > todayKey) return "future";
            if (dateKey === todayKey) return "today";
            return start && dateKey >= start ? "past" : "before";
        }
    };
}

function emptyTotals() {
    return { good: 0, late: 0, qaza: 0, missed: 0, other: 0, excused: 0, none: 0, due: 0, jamath: 0 };
}

// A slot that is due is counted under what it was. An excused one is counted
// too, so the page can say how many there were, but it is not due.
function addSlot(totals, kind, value) {
    totals[kind] += 1;
    if (kind === "excused") return;
    totals.due += 1;
    if (value === JAMATH) totals.jamath += 1;
}

function withRate(totals) {
    return { ...totals, rate: totals.due ? Math.round((totals.good / totals.due) * 100) : 0 };
}

// The five daily prayers over a run of days, both ends included: how the due
// slots went, and how many whole days were all on time, all prayed, or logged
// at all.
function spanTotals(history, from, to) {
    const totals = emptyTotals();
    let fullDays = 0;
    let prayedDays = 0;
    let loggedDays = 0;
    if (history.start) {
        const first = from < history.start ? history.start : from;
        const last = to > history.todayKey ? history.todayKey : to;
        for (let day = first; day <= last; day = shiftDay(day, 1)) {
            const { values, kinds } = history.dayOf(day);
            const five = history.coreIndex.map((index) => kinds[index]);
            history.coreIndex.forEach((index) => {
                const kind = kinds[index];
                if (kind === "excused" || history.isDue(day, kind)) addSlot(totals, kind, values[index]);
            });
            if (salah.standing(five, salah.ON_TIME) === "full") fullDays += 1;
            if (salah.standing(five, salah.PRAYED) === "full") prayedDays += 1;
            if (five.some((kind) => kind !== "none")) loggedDays += 1;
        }
    }
    return { ...withRate(totals), fullDays, prayedDays, loggedDays };
}

// The streaks, from one walk over the whole history.
//
//   all     days in a row with all five on time
//   prayed  days in a row with all five prayed, on time or not
//   each    for every prayer in the list, days in a row it was on time
//
// The report day counts once it qualifies. While it is still unfinished and
// nothing logged on it has broken the run, the run up to yesterday stands: a
// person who opens the page before Zuhur has not lost anything. A late or
// missed prayer logged today ends the run today.
//
// How a day stands is salah.standing's to say, the rule the tracker's own
// streak follows: an excused prayer is not owed, and a day with nothing owed
// is passed over, neither added to the run nor the end of it.
function salahStreaks(history) {
    const fresh = () => ({ run: 0, best: 0, current: 0 });
    const all = fresh();
    const prayed = fresh();
    const each = history.names.map(fresh);
    const step = (state, how, last) => {
        if (how === "full") {
            state.run += 1;
            state.best = Math.max(state.best, state.run);
        } else if (how === "break" || (how === "open" && !last)) {
            state.run = 0;
        }
        if (last) state.current = state.run;
    };

    if (history.start) {
        for (let day = history.start; day <= history.todayKey; day = shiftDay(day, 1)) {
            const { kinds } = history.dayOf(day);
            const last = day === history.todayKey;
            const five = history.coreIndex.map((index) => kinds[index]);
            step(all, salah.standing(five, salah.ON_TIME), last);
            step(prayed, salah.standing(five, salah.PRAYED), last);
            kinds.forEach((kind, index) => {
                step(each[index], salah.standing([kind], salah.ON_TIME), last);
            });
        }
    }

    const shown = ({ current, best }) => ({ current, best });
    return { all: shown(all), prayed: shown(prayed), each: each.map(shown) };
}

// One calendar month, a day at a time: what was logged for every prayer in the
// list and what each value means. `weekday` is the day of the week the month
// starts on (0 is Sunday), so the page can lay the days out without doing date
// arithmetic of its own.
function salahMonth(history, wanted) {
    const thisMonth = history.todayKey.slice(0, 7);
    const firstMonth = history.start ? history.start.slice(0, 7) : thisMonth;
    let monthKey = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(wanted || "")) ? String(wanted) : thisMonth;
    if (monthKey > thisMonth) monthKey = thisMonth;
    if (monthKey < firstMonth) monthKey = firstMonth;

    const [year, month] = monthKey.split("-").map(Number);
    const count = daysInMonth(year, month);
    const days = [];
    for (let d = 1; d <= count; d += 1) {
        const date = `${monthKey}-${pad(d)}`;
        const { values, kinds } = history.dayOf(date);
        days.push({ date, state: history.stateOf(date), kinds, values });
    }
    return {
        month: monthKey,
        first: firstMonth,
        last: thisMonth,
        weekday: new Date(year, month - 1, 1, 12).getDay(),
        days,
        totals: spanTotals(history, `${monthKey}-01`, `${monthKey}-${pad(count)}`)
    };
}

// One calendar year. Each month carries its own totals and one character for
// every day: "." for a day that is not counted (before the first entry, or
// still to come), "x" for a day with nothing owed (all five excused),
// otherwise how many of the five were on time, 0 to 5. On a day with some
// excused it is the share of those owed, on the same scale of five.
function salahYear(history, wanted) {
    const thisYear = Number(history.todayKey.slice(0, 4));
    const firstYear = history.start ? Number(history.start.slice(0, 4)) : thisYear;
    // Four digits, as a number or as the text a query string carries. Anything
    // else is "not asked for", and means this year.
    const asked = /^\d{4}$/.test(String(wanted)) ? Number(wanted) : thisYear;
    const year = Math.min(Math.max(asked, firstYear), thisYear);

    const months = [];
    for (let month = 1; month <= 12; month += 1) {
        const count = daysInMonth(year, month);
        let levels = "";
        for (let d = 1; d <= count; d += 1) {
            const date = `${year}-${pad(month)}-${pad(d)}`;
            if (!history.tracked(date)) {
                levels += ".";
                continue;
            }
            const five = history.coreIndex.map((index) => history.dayOf(date).kinds[index]);
            const owed = five.filter((kind) => kind !== "excused").length;
            const good = five.filter((kind) => kind === "good").length;
            levels += owed ? Math.round((good / owed) * FARD) : "x";
        }
        months.push({
            month,
            levels,
            ...spanTotals(history, `${year}-${pad(month)}-01`, `${year}-${pad(month)}-${pad(count)}`)
        });
    }
    return {
        year,
        first: firstYear,
        last: thisYear,
        months,
        totals: spanTotals(history, `${year}-01-01`, `${year}-12-31`)
    };
}

// The last `days` days, the report day among them: the five together, every
// prayer in the list on its own, and each day of the week.
//
// One of the five is counted over its due slots. A prayer the account added
// is counted over what was logged for it: nobody owes a Tahajjud, so a night
// without one is not a gap.
function salahRange(history, days, streaks) {
    const to = history.todayKey;
    const from = shiftDay(to, -(days - 1));
    const totals = spanTotals(history, from, to);
    const before = spanTotals(history, shiftDay(from, -days), shiftDay(from, -1));
    const perPrayer = history.names.map(emptyTotals);
    const weekdays = Array.from({ length: 7 }, () => ({ good: 0, due: 0 }));

    if (history.start) {
        const first = from < history.start ? history.start : from;
        for (let day = first; day <= to; day = shiftDay(day, 1)) {
            const { values, kinds } = history.dayOf(day);
            const weekday = weekdays[dayOfWeek(day)];
            kinds.forEach((kind, index) => {
                if (kind === "excused") {
                    addSlot(perPrayer[index], kind, values[index]);
                } else if (history.list[index].core) {
                    if (!history.isDue(day, kind)) return;
                    addSlot(perPrayer[index], kind, values[index]);
                    weekday.due += 1;
                    if (kind === "good") weekday.good += 1;
                } else if (kind !== "none") {
                    addSlot(perPrayer[index], kind, values[index]);
                }
            });
        }
    }

    return {
        days,
        from,
        to,
        ...totals,
        // Against the same number of days before these. Not given until there
        // are two days' worth of prayers to compare with.
        change: before.due >= 2 * FARD ? totals.rate - before.rate : null,
        prayers: history.list.map((prayer, index) => ({
            name: prayer.name,
            core: prayer.core,
            ...withRate(perPrayer[index]),
            streak: streaks.each[index]
        })),
        weekdays: weekdays.map((weekday, day) => ({
            day,
            ...weekday,
            rate: weekday.due ? Math.round((weekday.good / weekday.due) * 100) : 0
        }))
    };
}

// A few plain observations about the last 30 days, worked out here from the
// log by fixed rules. Nothing is sent anywhere to produce them. Each is a kind
// and its numbers; the page owns the sentences, so they can be translated.
//
//   tone "improve"  something slipping           late, missed, weekday, down
//   tone "good"     something going well         streak-best, streak-near, up, steady
//   tone "note"     about the record itself      unlogged, start, rate
//
// At most three are given: up to two to improve and one that is going well,
// then the note, so the list never reads as a row of complaints.
function salahTips(history, range, streaks) {
    if (!history.start || range.due < 2 * FARD) return [{ kind: "start", tone: "note" }];

    const improve = [];
    const good = [];
    const note = [];
    const core = range.prayers.filter((prayer) => prayer.core);
    const days = range.days;

    // The prayer that is late most often, once it has been late three times
    // and on a tenth of its days.
    const late = [...core].sort((a, b) => b.late - a.late)[0];
    if (late && late.late >= 3 && late.late / late.due >= 0.1) {
        improve.push({ kind: "late", tone: "improve", prayer: late.name, count: late.late, days });
    }

    const missed = [...core].sort((a, b) => b.missed - a.missed)[0];
    if (missed && missed.missed >= 2) {
        improve.push({ kind: "missed", tone: "improve", prayer: missed.name, count: missed.missed, days });
    }

    // A day of the week is only named once it has come round at least twice.
    const weekday = range.weekdays
        .filter((entry) => entry.due >= 2 * FARD)
        .sort((a, b) => a.rate - b.rate)[0];
    if (weekday && range.rate - weekday.rate >= 15) {
        improve.push({ kind: "weekday", tone: "improve", day: weekday.day, rate: weekday.rate, overall: range.rate });
    }

    if (range.change !== null && range.change <= -5) {
        improve.push({ kind: "down", tone: "improve", points: -range.change, days });
    }

    const { current, best } = streaks.all;
    if (current >= 3 && current >= best) {
        good.push({ kind: "streak-best", tone: "good", days: current });
    } else if (current >= 2 && best > current && best - current <= 3) {
        good.push({ kind: "streak-near", tone: "good", left: best - current + 1, best });
    }

    if (range.change !== null && range.change >= 5) {
        good.push({ kind: "up", tone: "good", points: range.change, days });
    }

    const steady = core
        .filter((prayer) => prayer.due >= FARD)
        .sort((a, b) => b.rate - a.rate || b.good - a.good)[0];
    if (steady && steady.rate >= 90) {
        good.push({ kind: "steady", tone: "good", prayer: steady.name, count: steady.good, of: steady.due });
    }

    if (range.none >= FARD) {
        note.push({ kind: "unlogged", tone: "note", count: range.none, days });
    }

    const picked = [...improve.slice(0, 2), ...good.slice(0, 1), ...note.slice(0, 1)];
    for (const spare of [...improve.slice(2), ...good.slice(1)]) {
        if (picked.length >= MAX_TIPS) break;
        picked.push(spare);
    }
    if (!picked.length) picked.push({ kind: "rate", tone: "note", rate: range.rate, days });
    return picked.slice(0, MAX_TIPS);
}

// The prayers still to be made up: every one of the five logged as not
// prayed, the newest first, and how many there are of each. The list stops at
// `limit`; the counts are of all of them.
function buildSalahOwed(user, today = new Date(), limit = 200) {
    // `today` as the route has it, a YYYY-MM-DD key, or as a date.
    const history = salahHistory(user, resolveReportDay(today));
    const counts = salah.CORE_PRAYERS.map(() => 0);
    const items = [];
    let made = 0;
    for (const date of [...history.days.keys()].sort().reverse()) {
        const { kinds } = history.days.get(date);
        history.coreIndex.forEach((index, position) => {
            if (kinds[index] === "qaza") made += 1;
            if (kinds[index] !== "missed") return;
            counts[position] += 1;
            if (items.length < limit) items.push({ date, name: salah.CORE_PRAYERS[position] });
        });
    }
    const total = counts.reduce((sum, count) => sum + count, 0);
    return {
        today: history.todayKey,
        total,
        made,
        prayers: salah.CORE_PRAYERS.map((name, position) => ({ name, count: counts[position] })),
        items,
        more: total - items.length
    };
}

function buildSalahReport(user, today = new Date(), { days = 30, month, year } = {}) {
    const history = salahHistory(user, today);
    const streaks = salahStreaks(history);
    const to = history.todayKey;
    const range = salahRange(history, clampDayCount(days), streaks);
    const month30 = range.days === TIP_DAYS ? range : salahRange(history, TIP_DAYS, streaks);
    const todayKinds = history.coreIndex.map((index) => history.dayOf(to).kinds[index]);
    const ever = spanTotals(history, history.start || to, to);

    return {
        today: to,
        // The first day with anything logged, or null for an empty log.
        start: history.start,
        prayers: history.list,
        core: history.coreIndex,
        kinds: SLOT_KINDS,
        streak: streaks.all,
        prayed: streaks.prayed,
        periods: {
            today: {
                kinds: todayKinds,
                good: todayKinds.filter((kind) => kind === "good").length,
                logged: todayKinds.filter((kind) => kind !== "none").length,
                // Out of how many: the five, less any excused today.
                due: todayKinds.filter((kind) => kind !== "excused").length
            },
            week: spanTotals(history, shiftDay(to, -6), to),
            month: { ...spanTotals(history, shiftDay(to, -(TIP_DAYS - 1)), to), change: month30.change }
        },
        // The last seven days, oldest first, for every prayer in the list.
        week: Array.from({ length: 7 }, (_, index) => {
            const date = shiftDay(to, index - 6);
            return { date, state: history.stateOf(date), kinds: history.dayOf(date).kinds };
        }),
        tips: salahTips(history, month30, streaks),
        // Over everything logged: the prayers not prayed, which are still to
        // be made up, and the ones made up already.
        qaza: { owed: ever.missed, made: ever.qaza },
        month: salahMonth(history, month),
        year: salahYear(history, year),
        range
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

const MODULES = ["salah", "challenges", "charity"];

function buildStats(user, { days = 30, charityMonths = 6, challengeDays, today, month, year, only } = {}) {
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
    // Each module has a page of its own now, and a page asks for its module
    // alone: turning a month over in the Salah report need not add up the
    // charities again. Without `only`, all three are built, as before.
    const wants = (module) => !MODULES.includes(only) || only === module;
    const report = {
        generatedAt: generatedAt.toISOString(),
        days: windowDays,
        challengeDays: challengeWindow,
        charityMonths
    };
    if (wants("salah")) report.salah = buildSalahStats(user, windowDays, reportDay, { month, year });
    if (wants("challenges")) report.challenges = buildChallengeStats(user.challenges || [], challengeWindow, reportDay);
    if (wants("charity")) report.charity = buildCharityStats(user.charities || [], Math.max(3, Math.min(charityMonths, 12)), reportDay);
    return report;
}

module.exports = {
    MODULES,
    buildStats,
    buildSalahStats,
    buildSalahReport,
    buildSalahOwed,
    buildChallengeStats,
    buildCharityStats
};
