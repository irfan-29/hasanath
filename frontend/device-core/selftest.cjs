// Runs the built engine in Node: `node frontend/device-core/selftest.cjs`
// (after `npm run build` or `node frontend/scripts/build-device-core.cjs`).
// It is the same bundle the phone loads, so a pass here means the shared
// server code still runs with no database behind it.
const path = require("path");
const { pathToFileURL } = require("url");

(async () => {
    const mod = await import(pathToFileURL(path.join(__dirname, "core.gen.js")).href);
    const engine = mod.default || mod;
    let stored = { _id: "64b000000000000000000001", username: "selftest" };
    let saves = 0;
    let user = engine.open(stored, (next) => { stored = next; saves += 1; });
    let failed = 0;
    const check = (name, ok, detail) => {
        if (!ok) failed += 1;
        console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : "  " + JSON.stringify(detail).slice(0, 400)));
    };
    // Real dates, not fixed ones: the engine refuses days after today, so a
    // date written into this file would start failing the morning after.
    const dayKey = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    const now = new Date();
    const TODAY = dayKey(now);
    const TOMORROW = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
    const call = (method, p, body) => engine.handle({ method, path: p, body }, user, TODAY);

    let r = await call("POST", "/api/salah", { date: TODAY, name: "Fajr", value: "In Jamath" });
    check("salah: a prayer is logged", r.status === 200 && r.body.values[0] === "In Jamath", r);
    r = await call("POST", "/api/salah", { date: TOMORROW, name: "Fajr", value: "In Jamath" });
    check("salah: tomorrow is refused", r.status === 400 && r.body.error === "future-date", r);
    r = await call("POST", "/api/salah/prayers", { action: "add", name: "Tahajjud" });
    check("salah: a custom prayer is added", r.status === 200 && r.body.prayers.length === 6, r);
    r = await call("GET", "/api/salah?date=" + TODAY);
    check("salah: the day reads back", r.status === 200 && r.body.prayers.length === 6 && r.body.values[0] === "In Jamath", r);

    r = await call("POST", "/api/challenges", { challenge: "Read one page" });
    check("challenge: created", r.status === 201 && r.body.challenges.length === 1, r);
    const challengeId = r.body.challenges[0]._id;
    r = await call("POST", "/api/challenges/" + challengeId + "/checkin", { date: TODAY });
    check("challenge: checked in", r.status === 200 && r.body.checkedIn === true && r.body.challenge.currentStreak === 1, r);
    r = await call("GET", "/api/challenges");
    check("challenge: listed with its id as text", r.status === 200 && typeof r.body.challenges[0]._id === "string", r);

    r = await call("POST", "/api/charity", { name: "Masjid fund", targetAmount: 1000, period: "monthly" });
    check("charity: created", r.status === 201 && r.body.charity.name === "Masjid fund", r);
    const charityId = r.body.charity.id;
    r = await call("POST", "/api/charity/" + charityId + "/donate", { amount: 250, date: TODAY, note: "Friday" });
    check("charity: donation recorded", r.status === 200 && r.body.charity.donations.length === 1, r);
    r = await call("GET", "/api/charity");
    check("charity: list carries the limit", r.status === 200 && r.body.maxCharities === 3 && r.body.canAdd === true, r);

    r = await call("POST", "/api/duas/bookmarks/toggle", { id: 12 });
    check("dua: bookmarked", r.status === 200 && r.body.bookmarked === true, r);
    r = await call("GET", "/api/duas/bookmarks");
    check("dua: bookmark listed", r.status === 200 && r.body.ids.length === 1 && Number(r.body.ids[0]) === 12, r);

    r = await call("GET", "/api/stats?days=7&today=" + TODAY);
    check("stats: built from the phone's copy", r.status === 200 && r.body.salah && r.body.challenges && r.body.charity, Object.keys(r.body || {}));
    // One report's page asks for that report alone, with the month and the
    // year it is showing. The query string has to reach the service here too.
    r = await call("GET", "/api/stats?only=salah&month=" + TODAY.slice(0, 7) + "&year=" + TODAY.slice(0, 4) + "&today=" + TODAY);
    const report = r.body && r.body.salah && r.body.salah.report;
    check("stats: the Salah report alone, for the month and year asked for",
        r.status === 200 && !r.body.challenges && !r.body.charity && Boolean(report)
        && report.today === TODAY && report.month.month === TODAY.slice(0, 7) && report.year.year === Number(TODAY.slice(0, 4))
        && report.week.length === 7 && report.tips.length >= 1,
        report ? { today: report.today, month: report.month.month, year: report.year.year } : Object.keys(r.body || {}));

    // Several days in one go, the prayers to make up, and an excused day.
    const ago = (n) => dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
    const FIVE = ["Fajr", "Zuhur", "Asar", "Magrib", "Isha"];
    r = await call("POST", "/api/salah/bulk", { from: ago(3), to: ago(1), names: FIVE, value: "Not Prayed", fill: true, date: TODAY });
    check("salah: three days are marked in one go",
        r.status === 200 && r.body.changed === 15 && r.body.days === 3 && Boolean(r.body.day) && r.body.day.isoDate === TODAY, r);
    r = await call("POST", "/api/salah/bulk", { from: ago(3), to: ago(1), names: FIVE, value: "On Time", fill: true, date: TODAY });
    check("salah: marking again leaves what is logged alone", r.status === 200 && r.body.changed === 0, r);
    r = await call("POST", "/api/salah/bulk", { from: ago(120), to: TODAY, names: FIVE, value: "On Time", fill: true, date: TODAY });
    check("salah: more days than one go allows is refused", r.status === 400 && r.body.error === "too-many-days", r);
    r = await call("GET", "/api/salah/owed");
    check("qaza: the prayers not prayed are listed, the newest first",
        r.status === 200 && r.body.total === 15 && r.body.items.length === 15 && r.body.items[0].date === ago(1), r);
    await call("POST", "/api/salah", { date: ago(1), name: "Fajr", value: "Qaza" });
    r = await call("GET", "/api/salah/owed");
    check("qaza: one made up leaves the list", r.status === 200 && r.body.total === 14 && r.body.made === 1, r);
    r = await call("POST", "/api/salah/bulk", { from: ago(2), to: ago(2), names: FIVE, value: "Excused", fill: false, date: TODAY });
    check("salah: a day is changed to excused", r.status === 200 && r.body.changed === 5, r);
    r = await call("GET", "/api/salah/owed");
    check("qaza: an excused day owes nothing", r.status === 200 && r.body.total === 9, r);
    r = await call("GET", "/api/stats?only=salah&today=" + TODAY);
    const kinds = r.body && r.body.salah && r.body.salah.report && r.body.salah.report.week.find((day) => day.date === ago(2));
    check("stats: the excused day is drawn as excused, the made-up prayer as qaza",
        Boolean(kinds) && kinds.kinds.slice(0, 5).every((kind) => kind === "excused")
        && r.body.salah.report.week.find((day) => day.date === ago(1)).kinds[0] === "qaza"
        && r.body.salah.report.qaza.owed === 9 && r.body.salah.report.qaza.made === 1,
        kinds || Object.keys(r.body || {}));

    // A day logged, before Qaza was a standard value, under one the account
    // had added itself and spelled its own way.
    const old = engine.open({
        _id: "64b000000000000000000003",
        username: "old",
        salahLog: [{ date: ago(1), values: "qaza:On Time" }],
        settings: { salahOptions: [{ label: "qaza", counts: true }, { label: "Alone", counts: true }] }
    }, () => {});
    r = await engine.handle({ method: "GET", path: "/api/salah?date=" + ago(1) }, old, TODAY);
    check("salah: an account's own value named like a standard one is read as the standard one",
        r.status === 200 && r.body.values[0] === "Qaza"
        && r.body.options.filter((option) => option.value.toLowerCase() === "qaza").length === 1
        && r.body.options.some((option) => option.value === "Alone"), r);

    // As after the app is closed and opened again.
    user = engine.open(stored, (next) => { stored = next; saves += 1; });
    r = await call("GET", "/api/salah?date=" + TODAY);
    check("reopened from what was stored", r.body.values[0] === "In Jamath" && user.challenges.length === 1 && user.charities[0].donations.length === 1, r);

    const copy = engine.snapshot.read(user);
    const other = engine.open({ _id: "64b000000000000000000002", username: "other" }, () => {});
    engine.snapshot.apply(other, copy);
    await other.save();
    check("snapshot: a copy applied to another account is the same data",
        JSON.stringify(engine.snapshot.read(other)) === JSON.stringify(copy), { a: engine.snapshot.read(other), b: copy });

    // Nobody signed in: the same routes on a copy that belongs to no account,
    // which is then added to an account when its owner signs in.
    let guestStored = engine.toStored(engine.open({}));
    let guest = engine.open(guestStored, (next) => { guestStored = next; });
    check("guest: a copy that belongs to no account starts empty", engine.snapshot.isEmpty(guest) === true && Boolean(guestStored._id), guestStored);
    r = await engine.handle({ method: "POST", path: "/api/salah", body: { date: TODAY, name: "Isha", value: "On Time" } }, guest, TODAY);
    check("guest: a prayer is logged with no account", r.status === 200 && r.body.values[4] === "On Time" && engine.snapshot.isEmpty(guest) === false, r);
    r = await engine.handle({ method: "POST", path: "/api/challenges", body: { challenge: "Morning adhkar" } }, guest, TODAY);
    check("guest: a challenge is made with no account", r.status === 201 && r.body.canManage !== false, r);
    r = await engine.handle({ method: "GET", path: "/api/stats?days=7&today=" + TODAY }, guest, TODAY);
    check("guest: stats are built from it", r.status === 200 && Boolean(r.body.salah), Object.keys(r.body || {}));
    guest = engine.open(guestStored, (next) => { guestStored = next; });
    const before = JSON.stringify(engine.snapshot.read(user));
    const added = engine.snapshot.merge(user, engine.snapshot.read(guest));
    await user.save();
    r = await call("GET", "/api/salah?date=" + TODAY);
    check("guest: added to an account, the account's own status stays and the rest is filled in",
        added.salah === 1 && added.challenges === 1 && r.body.values[0] === "In Jamath" && r.body.values[4] === "On Time"
        && user.challenges.length === 2 && JSON.stringify(engine.snapshot.read(user)) !== before, { added, values: r.body.values });
    const again = engine.snapshot.merge(user, engine.snapshot.read(guest));
    check("guest: adding it twice changes nothing", Object.values(again).every((n) => n === 0), again);

    check("routes: knows which requests are its own",
        engine.handles("GET", "/api/salah?date=" + TODAY) && engine.handles("DELETE", "/api/charity/abc")
        && !engine.handles("GET", "/api/settings") && !engine.handles("GET", "/api/friend-challenges"), null);

    console.log(failed ? failed + " FAILED" : "all passed (" + saves + " saves, " + JSON.stringify(stored).length + " bytes stored)");
    process.exit(failed ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
