// Prayer times for any place on earth.
//
// The page used to scrape IslamicFinder's widget, which only knew the five city
// ids hard-coded in api/app.js. Aladhan computes the times itself from
// coordinates and a calculation method, so the same code serves every city,
// every method, and the notification scheduler.
//
// Location search uses Open-Meteo's geocoder (no key, returns coordinates and
// IANA timezone). Both upstreams are cached through `cachedJsonOrNull`, so a
// repeat view for the same place, day and method never leaves the process.

const { cachedJsonOrNull } = require("../utils/quranCache.js");

// Aladhan method ids. Id 6 does not exist upstream; the rest are the standard
// published conventions. Kept in the order Aladhan documents them.
// `label` is the full published name shown in settings and the open menu;
// `short` is what the compact timings row has room for. Both live here so the
// two surfaces can never drift apart.
const METHODS = [
    { id: 0, label: "Shia Ithna-Ashari", short: "Shia Ithna-Ashari" },
    { id: 1, label: "University of Islamic Sciences, Karachi", short: "Karachi" },
    { id: 2, label: "Islamic Society of North America (ISNA)", short: "ISNA" },
    { id: 3, label: "Muslim World League (MWL)", short: "Muslim World League" },
    { id: 4, label: "Umm Al-Qura University, Makkah", short: "Umm Al-Qura" },
    { id: 5, label: "Egyptian General Authority of Survey", short: "Egyptian" },
    { id: 7, label: "Institute of Geophysics, University of Tehran", short: "Tehran" },
    { id: 8, label: "Gulf Region", short: "Gulf Region" },
    { id: 9, label: "Kuwait", short: "Kuwait" },
    { id: 10, label: "Qatar", short: "Qatar" },
    { id: 11, label: "Majlis Ugama Islam Singapura", short: "Singapore" },
    { id: 12, label: "Union des Organisations Islamiques de France", short: "France" },
    { id: 13, label: "Presidency of Religious Affairs, Turkey", short: "Turkey" },
    { id: 14, label: "Spiritual Administration of Muslims of Russia", short: "Russia" },
    { id: 15, label: "Moonsighting Committee", short: "Moonsighting" },
    { id: 16, label: "Dubai", short: "Dubai" },
    { id: 17, label: "Jabatan Kemajuan Islam Malaysia (JAKIM)", short: "Malaysia" },
    { id: 18, label: "Tunisia", short: "Tunisia" },
    { id: 19, label: "Algeria", short: "Algeria" },
    { id: 20, label: "Kementerian Agama Republik Indonesia", short: "Indonesia" },
    { id: 21, label: "Morocco", short: "Morocco" },
    { id: 22, label: "Comunidade Islâmica de Lisboa", short: "Lisbon" },
    { id: 23, label: "Ministry of Awqaf, Jordan", short: "Jordan" }
];
const METHOD_IDS = METHODS.map((entry) => entry.id);
// The Muslim World League convention. It is the most widely followed outside
// the countries that publish their own, so it is the least surprising starting
// point; the reader can still switch it on either settings surface.
const DEFAULT_METHOD = 3;

// 0 is the standard (Shafi, Maliki, Hanbali) shadow calculation; 1 is Hanafi.
const ASR_SCHOOLS = [
    { value: 0, label: "Standard (Shafi, Maliki, Hanbali)", short: "Standard" },
    { value: 1, label: "Hanafi", short: "Hanafi" }
];

// How a clock time is displayed. Stored as an id so the setting names the
// presentation, not a format string. Twelve-hour leads both the default and
// the menu order; 24-hour remains available for readers who prefer it.
const TIME_FORMATS = [
    { value: "12h", label: "12-hour", sample: "6:05 PM" },
    { value: "24h", label: "24-hour", sample: "18:05" }
];
const TIME_FORMAT_IDS = TIME_FORMATS.map((entry) => entry.value);
const DEFAULT_TIME_FORMAT = "12h";

// The five cities the old picker shipped. Their saved names still resolve
// without a geocoding request, so existing accounts do not have to re-pick.
// A new account has no place at all until the reader picks one, so no times
// are ever calculated for a city they never chose.
const LEGACY_LOCATIONS = {
    Coimbatore: { latitude: 11.0018, longitude: 76.9628, timezone: "Asia/Kolkata" },
    Hosur: { latitude: 12.7369, longitude: 77.6837, timezone: "Asia/Kolkata" },
    Salem: { latitude: 11.6643, longitude: 78.1462, timezone: "Asia/Kolkata" },
    Ramanathapuram: { latitude: 9.3639, longitude: 78.8392, timezone: "Asia/Kolkata" },
    Bengaluru: { latitude: 12.9716, longitude: 77.5946, timezone: "Asia/Kolkata" }
};

function methodId(value) {
    const id = Number(value);
    return METHOD_IDS.includes(id) ? id : DEFAULT_METHOD;
}

// The method usually followed where a place is.
//
// A masjid's timetable follows its country's convention, and a reader who has
// never heard of "calculation methods" still expects the app to agree with
// it. The place's time zone says which country it is in (every saved place
// has one; an older browser may give a zone's earlier name, so those are
// listed too). Only countries whose convention is one of the methods above
// are here: by name (Kuwait, Qatar, Singapore, ...) or by long practice
// (Karachi across the subcontinent, ISNA in North America, Umm Al-Qura in
// Saudi Arabia). Anywhere else there is no suggestion, and the default stays.
const REGIONAL_METHODS = {
    1: ["Asia/Kolkata", "Asia/Calcutta", "Asia/Karachi", "Asia/Dhaka", "Asia/Dacca", "Asia/Kabul"],
    2: [
        "America/New_York", "America/Detroit", "America/Chicago", "America/Menominee", "America/Denver",
        "America/Boise", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "America/Juneau",
        "America/Sitka", "America/Metlakatla", "America/Yakutat", "America/Nome", "America/Adak",
        "America/Indianapolis", "America/Louisville", "Pacific/Honolulu",
        "US/Eastern", "US/Central", "US/Mountain", "US/Pacific", "US/Arizona", "US/Alaska", "US/Hawaii",
        "America/St_Johns", "America/Halifax", "America/Glace_Bay", "America/Moncton", "America/Goose_Bay",
        "America/Toronto", "America/Montreal", "America/Iqaluit", "America/Winnipeg", "America/Regina",
        "America/Swift_Current", "America/Edmonton", "America/Cambridge_Bay", "America/Inuvik",
        "America/Yellowknife", "America/Dawson_Creek", "America/Fort_Nelson", "America/Whitehorse",
        "America/Dawson", "America/Vancouver"
    ],
    4: ["Asia/Riyadh"],
    5: ["Africa/Cairo", "Egypt"],
    7: ["Asia/Tehran", "Iran"],
    9: ["Asia/Kuwait"],
    10: ["Asia/Qatar"],
    11: ["Asia/Singapore", "Singapore"],
    12: ["Europe/Paris"],
    13: ["Europe/Istanbul", "Asia/Istanbul", "Turkey"],
    14: [
        "Europe/Moscow", "Europe/Kaliningrad", "Europe/Kirov", "Europe/Volgograd", "Europe/Astrakhan",
        "Europe/Saratov", "Europe/Ulyanovsk", "Europe/Samara", "Asia/Yekaterinburg", "Asia/Omsk",
        "Asia/Novosibirsk", "Asia/Barnaul", "Asia/Tomsk", "Asia/Novokuznetsk", "Asia/Krasnoyarsk",
        "Asia/Irkutsk", "Asia/Chita", "Asia/Yakutsk", "Asia/Khandyga", "Asia/Vladivostok", "Asia/Ust-Nera",
        "Asia/Magadan", "Asia/Sakhalin", "Asia/Srednekolymsk", "Asia/Kamchatka", "Asia/Anadyr"
    ],
    16: ["Asia/Dubai"],
    17: ["Asia/Kuala_Lumpur", "Asia/Kuching"],
    18: ["Africa/Tunis"],
    19: ["Africa/Algiers"],
    20: ["Asia/Jakarta", "Asia/Pontianak", "Asia/Makassar", "Asia/Ujung_Pandang", "Asia/Jayapura"],
    21: ["Africa/Casablanca"],
    22: ["Europe/Lisbon", "Atlantic/Madeira", "Atlantic/Azores", "Portugal"],
    23: ["Asia/Amman"]
};
const METHOD_BY_ZONE = new Map();
for (const [id, zones] of Object.entries(REGIONAL_METHODS)) {
    for (const zone of zones) METHOD_BY_ZONE.set(zone.toLowerCase(), Number(id));
}
// The U.S. states that keep several zones of their own.
const US_ZONE_FAMILIES = ["america/indiana/", "america/kentucky/", "america/north_dakota/"];

// The method's id, or null where there is nothing to suggest.
function regionalMethod(timezone) {
    const zone = String(timezone || "").trim().toLowerCase();
    if (!zone) return null;
    if (METHOD_BY_ZONE.has(zone)) return METHOD_BY_ZONE.get(zone);
    return US_ZONE_FAMILIES.some((family) => zone.startsWith(family)) ? 2 : null;
}

function schoolId(value) {
    return Number(value) === 1 ? 1 : 0;
}

function timeFormatId(value) {
    return TIME_FORMAT_IDS.includes(String(value)) ? String(value) : DEFAULT_TIME_FORMAT;
}

// Aladhan answers with 24-hour "HH:MM" (sometimes with a zone suffix). Keep
// that as the canonical value and only change the presentation here, so the
// same stored time can be shown either way and the cache never holds a
// formatted copy.
function formatClock(value, timeFormat) {
    const match = /^(\d{1,2}):(\d{2})/.exec(String(value || "").trim());
    if (!match) return String(value || "");
    const hours = Number(match[1]) % 24;
    const minutes = match[2];
    if (timeFormatId(timeFormat) !== "12h") {
        return `${String(hours).padStart(2, "0")}:${minutes}`;
    }
    const suffix = hours >= 12 ? "PM" : "AM";
    const display = hours % 12 === 0 ? 12 : hours % 12;
    return `${display}:${minutes} ${suffix}`;
}

function hasCoordinates(location = {}) {
    const rawLat = location.latitude;
    const rawLng = location.longitude;
    // null/"" is "not set", not the coordinate zero: Number(null) is 0, which
    // would otherwise put a reader with no saved place on Null Island.
    if (rawLat === null || rawLat === undefined || rawLat === ""
        || rawLng === null || rawLng === undefined || rawLng === "") {
        return false;
    }
    const lat = Number(rawLat);
    const lng = Number(rawLng);
    return Number.isFinite(lat) && Number.isFinite(lng)
        && lat >= -90 && lat <= 90
        && lng >= -180 && lng <= 180;
}

// YYYY-MM-DD "today" in a place. A reader in Karachi opening the page at
// 00:30 must see that day, not the UTC one the server happens to be on.
function dateKeyInTimeZone(timeZone, date = new Date()) {
    try {
        const parts = new Intl.DateTimeFormat("en", {
            timeZone: timeZone || "UTC",
            year: "numeric",
            month: "2-digit",
            day: "2-digit"
        }).formatToParts(date);
        const get = (type) => (parts.find((part) => part.type === type) || {}).value;
        const year = get("year");
        const month = get("month");
        const day = get("day");
        if (year && month && day) return `${year}-${month}-${day}`;
    } catch (err) {
        // Unknown IANA name - fall through to UTC.
    }
    return new Date().toISOString().slice(0, 10);
}

// Minutes since midnight at a place. A prayer window is compared with the
// clock where the times apply, not the server's, so "now" means the same thing
// to the reader standing there.
function clockMinutesInTimeZone(timeZone, date = new Date()) {
    try {
        const parts = new Intl.DateTimeFormat("en", {
            timeZone: timeZone || "UTC",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23"
        }).formatToParts(date);
        const get = (type) => (parts.find((part) => part.type === type) || {}).value;
        const hours = Number(get("hour"));
        const minutes = Number(get("minute"));
        if (Number.isFinite(hours) && Number.isFinite(minutes)) {
            return hours * 60 + minutes;
        }
    } catch (err) {
        // Unknown IANA name - fall through to "no active prayer".
    }
    return null;
}

// "05:12" as minutes since midnight. Aladhan appends the zone in some
// responses ("05:12 (IST)"), so only the leading clock is read. Null when the
// value is missing or unreadable.
function minuteOf(value) {
    const match = /^(\d{1,2}):(\d{2})/.exec(String(value || "").trim());
    return match ? (Number(match[1]) % 24) * 60 + Number(match[2]) : null;
}

function isIsoDay(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
}

// Aladhan wants DD-MM-YYYY.
function aladhanDay(isoDay) {
    const [year, month, day] = isoDay.split("-");
    return `${day}-${month}-${year}`;
}

// The Hijri date adjustment the Settings page offers: -2 ... +2 days. Stored as
// a whole number, and folded into that range on the way out so a stale record
// or a hand-built request can never move the calendar by a week.
function hijriAdjustmentValue(value) {
    const days = Math.trunc(Number(value));
    if (!Number.isFinite(days)) return 0;
    return Math.max(-2, Math.min(2, days));
}

// The calendar day `days` away from a YYYY-MM-DD key. UTC arithmetic because
// the value is a date, not an instant: adding days across a daylight-saving
// change must not land on the same date again.
function shiftIsoDay(isoDay, days) {
    const [year, month, day] = String(isoDay).split("-").map(Number);
    if (!year || !month || !day) return isoDay;
    const date = new Date(Date.UTC(year, month - 1, day + days));
    return date.toISOString().slice(0, 10);
}

// Aladhan's Hijri date for one Gregorian day. The data comes back in the same
// shape as the `date.hijri` block inside a timings response (day, month.en,
// year), so callers can swap one for the other without reshaping anything.
async function hijriForDay(isoDay, adjustment = 0) {
    const day = shiftIsoDay(isoDay, hijriAdjustmentValue(adjustment));
    const payload = await cachedJsonOrNull(`https://api.aladhan.com/v1/gToH/${aladhanDay(day)}`);
    return (payload && payload.data && payload.data.hijri) || null;
}

async function searchLocations(rawQuery, { limit = 6 } = {}) {
    const query = String(rawQuery || "").trim();
    if (query.length < 2) return [];

    const url = "https://geocoding-api.open-meteo.com/v1/search?name="
        + encodeURIComponent(query)
        + `&count=${limit}&language=en&format=json`;
    const data = await cachedJsonOrNull(url);
    const rows = (data && data.results) || [];

    return rows
        .map((row) => ({
            name: row.name || "",
            admin1: row.admin1 || "",
            country: row.country || "",
            // The one-line label the pickers show: "Salem, Tamil Nadu, India".
            label: [row.name, row.admin1, row.country].filter(Boolean).join(", "),
            latitude: Number(row.latitude),
            longitude: Number(row.longitude),
            timezone: row.timezone || ""
        }))
        .filter((row) => hasCoordinates(row));
}

// Turns stored settings into coordinates. Coordinates win; then the five old
// city names; then a live lookup of whatever text was saved. Returns null when
// nothing has been chosen yet - the caller asks the reader for a place rather
// than inventing one.
async function resolveLocation(settings = {}) {
    const label = String(settings.location || "").trim();

    if (hasCoordinates({ latitude: settings.locationLat, longitude: settings.locationLng })) {
        return {
            label: label || "My location",
            latitude: Number(settings.locationLat),
            longitude: Number(settings.locationLng),
            timezone: settings.locationTimezone || ""
        };
    }

    if (LEGACY_LOCATIONS[label]) {
        return { label, ...LEGACY_LOCATIONS[label] };
    }

    if (label) {
        const found = await searchLocations(label, { limit: 1 });
        if (found.length) {
            return {
                label: found[0].label,
                latitude: found[0].latitude,
                longitude: found[0].longitude,
                timezone: found[0].timezone
            };
        }
    }

    return null;
}

function formatHijri(hijri) {
    if (!hijri) return "";
    const month = (hijri.month && (hijri.month.en || hijri.month.number)) || "";
    const parts = [hijri.day, month, hijri.year].filter(Boolean);
    if (!parts.length) return "";
    return `${parts.join(" ")}${hijri.year ? " AH" : ""}`;
}

// Fetches one day's times for a coordinate. Returns null rather than throwing
// when upstream is unavailable, so callers can show their own message.
async function fetchTimings({
    latitude,
    longitude,
    method,
    school,
    dateKey,
    timezone,
    timeFormat,
    hijriAdjustment
}) {
    if (!hasCoordinates({ latitude, longitude })) return null;

    const day = isIsoDay(dateKey) ? dateKey : dateKeyInTimeZone(timezone);
    const format = timeFormatId(timeFormat);
    const url = "https://api.aladhan.com/v1/timings/"
        + aladhanDay(day)
        + `?latitude=${latitude}`
        + `&longitude=${longitude}`
        + `&method=${methodId(method)}`
        + `&school=${schoolId(school)}`;

    const payload = await cachedJsonOrNull(url);
    const data = payload && payload.data;
    if (!data || !data.timings) return null;

    const timings = data.timings;
    const isFriday = new Date(day + 'T00:00:00Z').getUTCDay() === 5;
    const order = [
        ["Fajr", timings.Fajr],
        ["Sunrise", timings.Sunrise],
        [isFriday ? "Jummah" : "Dhuhr", timings.Dhuhr],
        ["Asr", timings.Asr],
        ["Maghrib", timings.Maghrib],
        ["Isha", timings.Isha]
    ];

    // The Hijri date can be nudged by -2...+2 days to match a local sighting
    // (Settings > Hijri Date Adjustment). The prayer times stay on `day`; only
    // the Hijri label moves, so the times and the date cannot disagree.
    const adjustment = hijriAdjustmentValue(hijriAdjustment);
    let hijri = (data.date && data.date.hijri) || null;
    if (adjustment) {
        const shifted = await hijriForDay(day, adjustment);
        if (shifted) hijri = shifted;
    }

    const zone = (data.meta && data.meta.timezone) || timezone || "";

    // The clock at the place these times belong to, and only while that place
    // is still on `day`: another day has no "now" to compare with.
    const sameDay = Boolean(zone) && dateKeyInTimeZone(zone) === day;
    const now = sameDay ? clockMinutesInTimeZone(zone) : null;

    // When each fard prayer begins, as minutes since midnight. Sunrise is kept
    // apart: it only closes Fajr, it is a boundary rather than a prayer.
    const starts = {
        fajr: minuteOf(timings.Fajr),
        dhuhr: minuteOf(timings.Dhuhr),
        asr: minuteOf(timings.Asr),
        maghrib: minuteOf(timings.Maghrib),
        isha: minuteOf(timings.Isha)
    };

    // The prayer whose window holds this place's clock right now. Another day
    // has no "now", and before Fajr none of today's windows has opened yet.
    const activePrayer = (() => {
        if (now === null) return null;
        const windows = [
            [starts.fajr, minuteOf(timings.Sunrise)],
            [starts.dhuhr, starts.asr],
            [starts.asr, starts.maghrib],
            [starts.maghrib, starts.isha],
            [starts.isha, 24 * 60]
        ];
        const ids = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
        for (let i = 0; i < windows.length; i += 1) {
            const [from, to] = windows[i];
            if (from === null || to === null) continue;
            if (now >= from && now < to) return ids[i];
        }
        return null;
    })();

    // Which of today's fard prayers have begun at that place. Null when the day
    // is not the place's today, or its clock is unknown, so a caller treats it
    // as "not known" rather than "not started".
    const started = now === null
        ? null
        : Object.fromEntries(
            Object.entries(starts)
                .filter(([, minute]) => minute !== null)
                .map(([id, minute]) => [id, now >= minute])
        );

    // How long until the page's picture can next change: the next fard start,
    // or sunrise closing Fajr. The tracker waits this long before asking again,
    // so a row unlocks and the highlight moves on their own time, in one
    // request rather than a poll. Null once Isha has begun.
    const nextChangeInMinutes = (() => {
        if (now === null) return null;
        const boundaries = [minuteOf(timings.Sunrise), ...Object.values(starts)]
            .filter((minute) => minute !== null && minute > now);
        return boundaries.length ? Math.min(...boundaries) - now : null;
    })();

    return {
        // Aladhan appends a zone abbreviation in some responses ("05:08 (IST)");
        // only the clock is ever displayed, in the reader's chosen convention.
        prayerTimes: order
            .filter(([, time]) => time)
            .map(([timeType, time]) => ({
                timeType,
                time: formatClock(time, format)
            })),
        // The ISO day these times belong to, so the client can keep its date
        // control in step with whichever day the server resolved.
        dateKey: day,
        date: (data.date && data.date.readable) || day,
        hijriDate: formatHijri(hijri),
        hijri: hijri
            ? {
                day: hijri.day,
                month: (hijri.month && hijri.month.en) || "",
                year: hijri.year
            }
            : null,
        timezone: zone,
        // Lower-case prayer id ("fajr" ... "isha"), or null when no window is
        // open at this place right now. Each surface labels it in its own words.
        activePrayer,
        // { fajr: true, dhuhr: false, ... } for the day being shown, or null when
        // that day is not the place's today. The tracker uses it to keep a
        // prayer's control closed until its time.
        started,
        // Minutes until the highlight or a row's lock can change (the next fard
        // start, or sunrise), or null once Isha has begun.
        nextChangeInMinutes,
        methodName: (data.meta && data.meta.method && data.meta.method.name) || "",
        methodId: methodId(method),
        school: schoolId(school),
        timeFormat: format
    };
}

// ---- The tracker's timing rule --------------------------------------------
//
// A fard prayer may only be logged once its window has opened at the place the
// account saved. The answer comes from the same times the timings page shows,
// so the two surfaces cannot disagree. Null means "cannot tell" - no saved
// place, the times service unreachable, or a day that is not the place's today
// - and the caller must then allow the log rather than refuse it on a guess.
async function fardStartState(settings, dateKey) {
    try {
        const location = await resolveLocation(settings);
        if (!location) return null;
        const details = await fetchTimings({
            latitude: location.latitude,
            longitude: location.longitude,
            method: methodId(settings.calculationMethod),
            school: schoolId(settings.asrSchool),
            dateKey,
            timezone: location.timezone,
            timeFormat: timeFormatId(settings.timeFormat),
            hijriAdjustment: settings.hijriAdjustment
        });
        return details ? details.started : null;
    } catch (err) {
        console.error("prayerTimes: start state -", err.message);
        return null;
    }
}

module.exports = {
    METHODS,
    METHOD_IDS,
    ASR_SCHOOLS,
    DEFAULT_METHOD,
    LEGACY_LOCATIONS,
    TIME_FORMATS,
    TIME_FORMAT_IDS,
    DEFAULT_TIME_FORMAT,
    methodId,
    regionalMethod,
    schoolId,
    timeFormatId,
    formatClock,
    hasCoordinates,
    dateKeyInTimeZone,
    clockMinutesInTimeZone,
    isIsoDay,
    hijriAdjustmentValue,
    shiftIsoDay,
    hijriForDay,
    searchLocations,
    resolveLocation,
    fetchTimings,
    fardStartState
};
