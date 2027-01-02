// The routes for the modules that belong to one person alone: personal
// challenges, charity, the salah log and its customisation, the stats built
// from them, and dua bookmarks.
//
// They live here, apart from app.js, because two things run them. The server
// registers them on Express. The Android app, when "Keep my data on this
// phone" is on, registers the very same functions on a small router of its own
// and answers these requests from the copy it keeps on the phone (see
// frontend/src/services/device/). One file means the phone and the server
// cannot come to answer differently.
//
// So nothing in this file may reach for the database, the session, or a
// service that needs either. Everything it uses is handed in through `deps`,
// and it reads and writes the account only through `req.user` and userData.

function register(app, deps) {
    const {
        requireLogin, userData, limits, salahModel, statsService, challengeDays,
        notifyStreakUpdate, afterSalahLogged
    } = deps;
    // The server answers whether a fard prayer has begun from the saved place's
    // times. The phone's copy has no timetable of its own, so it leaves this out
    // and the row stays open there.
    const salahStarted = typeof deps.salahStarted === "function" ? deps.salahStarted : null;

    // ---- Challenges ----

    app.get("/api/challenges", async function(req, res){
        try {
            const keyChallenge = await userData.listChallenges(req);
            res.json({ challenges: keyChallenge, canManage: Boolean(req.isAuthenticated() && req.isAuthenticated()) });
        } catch (err) {
            console.error("api/challenges:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    app.post("/api/challenges", requireLogin, async function(req, res){
        const challenge = String(req.body.challenge || "").trim();
        if (!challenge) return res.status(400).json({ error: "invalid" });
        try {
            const result = await userData.addChallenge(req, challenge, {
                oneTime: Boolean(req.body.oneTime),
                // A reading challenge is counted by the Qur'an reader; anything
                // else is the manual habit checkbox that already existed.
                kind: req.body.kind === "quran" ? "quran" : "manual",
                dailyTarget: req.body.dailyTarget,
                startDate: req.body.startDate,
                period: req.body.period,
                endDate: req.body.endDate
            });
            // Date validation answers with { error } instead of the list.
            if (result && result.error) return res.status(400).json({ error: result.error });
            res.status(201).json({ challenges: result });
        } catch (err) {
            console.error("api/challenges POST:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    // The streaks route must run BEFORE the dynamic `:id` route: otherwise Express
    // matches `/api/challenges/streaks` as a rename request and the whole route is
    // silently unreachable.
    app.post("/api/challenges/streaks", requireLogin, async function(req, res){
        const completed = [].concat(req.body.completed || []).map(String);

        const streakDate = new Date(req.body.date);
        if (isNaN(streakDate.getTime())) {
            return res.status(400).json({ error: "invalid-date" });
        }
        const formattedDate = streakDate.toLocaleDateString("en-US", {
            weekday: "long", month: "short", day: "2-digit", year: "numeric"
        });

        try {
            const allChallenges = await userData.applyStreakUpdate(req, {
                completedIds: completed,
                historyDate: userData.normaliseSalahDate(req.body.date),
                reopenId: req.body.reopenId ? String(req.body.reopenId) : undefined
            });
            const updatedChallenges = allChallenges.map((c) => ({
                id: String(c._id),
                name: c.challenge,
                currentStreak: c.currentStreak,
                maxStreak: c.maxStreak
            }));

            // Awaited for the same reason as the EJS route: on Vercel the function
            // can be frozen once the response is sent.
            await notifyStreakUpdate(req, { formattedDate, completed, updatedChallenges });

            res.json({ challenges: updatedChallenges, date: formattedDate });
        } catch (err) {
            console.error("api/challenges streaks:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    // One card, one day. The batch route above resets every unticked challenge,
    // which is exactly what made independent per-card check-ins impossible; this
    // route touches only the challenge it names and enforces the same rolling
    // 7-day window as the shared challenges.
    app.post("/api/challenges/:id/checkin", requireLogin, async function(req, res){
        try {
            const result = await userData.toggleChallengeCheckin(req, req.params.id, {
                date: req.body.date
            });
            if (result.error === "invalid-date") return res.status(400).json({ error: "invalid-date" });
            // A reading challenge cannot be ticked off by hand: the reader is the
            // only thing that counts verses, so this answers 400 rather than 404.
            if (result.error === "read-required") return res.status(400).json({ error: "read-required" });
            if (result.error) return res.status(404).json({ error: result.error });

            const today = req.today;
            const key = String(req.body.date || today);
            const tracked = result.challenges.filter((challenge) => !challenge.oneTime);
            // Only today's action is a streak update worth messaging about: a
            // backfilled day repairs the record, it does not change what was done
            // today. A one-time task has no streak at all.
            if (!result.challenge.oneTime && key === today) {
                await notifyStreakUpdate(req, {
                    formattedDate: challengeDays.displayLabel(today),
                    completed: tracked
                        .filter((challenge) => challenge.checkedInToday)
                        .map((challenge) => String(challenge._id)),
                    updatedChallenges: tracked.map((challenge) => ({
                        id: String(challenge._id),
                        name: challenge.challenge,
                        currentStreak: challenge.currentStreak,
                        maxStreak: challenge.maxStreak
                    }))
                });
            }

            res.json({
                ok: true,
                checkedIn: result.checkedIn,
                challenge: result.challenge,
                challenges: result.challenges
            });
        } catch (err) {
            console.error("api/challenges checkin:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    // One verse of reading progress. The reader posts this as the ayah changes; the
    // server dedupes by "surah:ayah", resets the count on a new day, and writes the
    // day's check-in the moment the challenge's daily target is reached.
    app.post("/api/challenges/:id/ayah", requireLogin, async function(req, res){
        try {
            const result = await userData.recordChallengeAyah(req, req.params.id, {
                surahNo: req.body.surahNo,
                ayahNo: req.body.ayahNo
            });
            if (result.error === "not-found") return res.status(404).json({ error: "not-found" });
            if (result.error) return res.status(400).json({ error: result.error });

            // Same message the manual check-in sends, so a reading streak shows up
            // in Telegram like any other. Only the day it completed is announced.
            if (result.justCompleted) {
                const today = req.today;
                const tracked = result.challenges.filter((challenge) => !challenge.oneTime);
                await notifyStreakUpdate(req, {
                    formattedDate: challengeDays.displayLabel(today),
                    completed: tracked
                        .filter((challenge) => challenge.checkedInToday)
                        .map((challenge) => String(challenge._id)),
                    updatedChallenges: tracked.map((challenge) => ({
                        id: String(challenge._id),
                        name: challenge.challenge,
                        currentStreak: challenge.currentStreak,
                        maxStreak: challenge.maxStreak
                    }))
                });
            }

            res.json({
                challenge: result.challenge,
                challenges: result.challenges,
                todayAyahs: result.todayAyahs,
                checkedIn: result.checkedIn,
                justCompleted: result.justCompleted
            });
        } catch (err) {
            console.error("api/challenges ayah:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    app.post("/api/challenges/:id", requireLogin, async function(req, res){
        const challenge = String(req.body.challenge || "").trim();
        if (!req.params.id || !challenge) return res.status(400).json({ error: "invalid" });
        try {
            // The start date may move inside the same seven-day window a new
            // challenge gets; the end date may be extended or cleared.
            const result = await userData.updateChallenge(req, req.params.id, {
                challenge,
                startDate: req.body.startDate,
                endDate: req.body.endDate,
                noEnd: Boolean(req.body.noEnd),
                // Reading challenges can change their daily target; manual rows
                // ignore it.
                dailyTarget: req.body.dailyTarget
            });
            if (result.error === "not-found") return res.status(404).json({ error: "not-found" });
            if (result.error) return res.status(400).json({ error: result.error });
            res.json({ challenge: result.challenge });
        } catch (err) {
            console.error("api/challenges update:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    app.delete("/api/challenges/:id", requireLogin, async function(req, res){
        try {
            await userData.deleteChallenge(req, req.params.id);
            const all = await userData.listChallenges(req);
            res.json({ ok: true, challenges: all });
        } catch (err) {
            console.error("api/challenges delete:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    // ---- Charity ----
    //
    // The module is account-only: targets and a giving history are personal, and
    // the same reason the salah log requires an account for writes. All routes read
    // req.user, never an id carried in the body.
    app.get("/api/charity", requireLogin, async function(req, res){
        try {
            const charities = await userData.listCharities(req);
            // The page can say "2 of 3 used" and disable Add without guessing at
            // the cap. null means no limit.
            const maxCharities = await limits.get("charitiesPerUser");
            res.json({
                charities,
                canManage: true,
                maxCharities,
                canAdd: maxCharities === null || charities.length < maxCharities,
                periods: userData.CHARITY_PERIODS.map((id) => ({
                    id,
                    label: id.charAt(0).toUpperCase() + id.slice(1)
                }))
            });
        } catch (err) {
            console.error("api/charity:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    app.post("/api/charity", requireLogin, async function(req, res){
        try {
            const result = await userData.addCharity(req, req.body || {});
            if (result && result.duplicate) return res.status(409).json({ error: "duplicate" });
            if (result && result.limitReached) return res.status(409).json({ error: "limit-reached", max: result.max });
            if (result && result.loginRequired) return res.status(401).json({ error: "login-required" });
            if (!result) return res.status(400).json({ error: "invalid" });
            res.status(201).json({ charity: result });
        } catch (err) {
            console.error("api/charity POST:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    // Turn the Zakat calculator's entries into the account's Zakat charity, or
    // update that charity's target after a recalculation. The browser may show a
    // running total, but these figures are worked out again here.
    app.post("/api/charity/zakat", requireLogin, async function(req, res){
        try {
            const result = await userData.saveZakat(req, req.body || {});
            if (result && result.loginRequired) return res.status(401).json({ error: "login-required" });
            if (result && result.invalid) return res.status(400).json({ error: "invalid" });
            if (result && result.noZakat) {
                return res.status(400).json({ error: "no-zakat", belowNisab: Boolean(result.belowNisab) });
            }
            if (result && result.limitReached) return res.status(409).json({ error: "limit-reached", max: result.max });
            if (!result || !result.charity) return res.status(400).json({ error: "invalid" });
            res.status(result.created ? 201 : 200).json({ charity: result.charity, created: Boolean(result.created) });
        } catch (err) {
            console.error("api/charity zakat:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    app.post("/api/charity/zakat/split", requireLogin, async function(req, res){
        try {
            const result = await userData.splitZakat(req, req.body || {});
            if (result && result.loginRequired) return res.status(401).json({ error: "login-required" });
            if (result && result.invalid) return res.status(400).json({ error: "invalid" });
            if (result && result.notFound) return res.status(404).json({ error: "not-found" });
            if (result && result.noZakat) return res.status(400).json({ error: "no-zakat" });
            if (result && result.fullyGiven) {
                return res.status(409).json({
                    error: "fully-given",
                    totalDue: result.totalDue,
                    alreadyGiven: result.alreadyGiven
                });
            }
            if (!result || !result.charity) return res.status(400).json({ error: "invalid" });
            res.json({ charity: result.charity });
        } catch (err) {
            console.error("api/charity zakat split:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    app.delete("/api/charity/zakat/split", requireLogin, async function(req, res){
        try {
            const result = await userData.clearZakatSplit(req);
            if (result && result.loginRequired) return res.status(401).json({ error: "login-required" });
            if (result && result.notFound) return res.status(404).json({ error: "not-found" });
            if (!result || !result.charity) return res.status(400).json({ error: "invalid" });
            res.json({ charity: result.charity });
        } catch (err) {
            console.error("api/charity zakat split clear:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    app.patch("/api/charity/:id", requireLogin, async function(req, res){
        try {
            const result = await userData.updateCharity(req, req.params.id, req.body || {});
            if (!result) return res.status(404).json({ error: "not-found" });
            if (result.invalid) return res.status(400).json({ error: "invalid" });
            res.json({ charity: result });
        } catch (err) {
            console.error("api/charity PATCH:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    app.delete("/api/charity/:id", requireLogin, async function(req, res){
        try {
            const result = await userData.deleteCharity(req, req.params.id, {
                // Optional: move the donation history to another charity first.
                moveToId: req.query.moveTo
            });
            if (!result) return res.status(401).json({ error: "login-required" });
            if (result.invalidTarget) return res.status(400).json({ error: "invalid-target" });
            if (!result.deleted) return res.status(404).json({ error: "not-found" });
            res.json({ ok: true, moved: result.moved, toName: result.toName });
        } catch (err) {
            console.error("api/charity DELETE:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    // Move every donation from one charity to another without deleting either.
    // Used by the charity card's "Move donations" action.
    app.post("/api/charity/:id/donations/move", requireLogin, async function(req, res){
        try {
            const result = await userData.moveDonations(req, req.params.id, req.body || {});
            if (!result) return res.status(401).json({ error: "login-required" });
            if (result.notFound) return res.status(404).json({ error: "not-found" });
            if (result.invalid) return res.status(400).json({ error: "invalid" });
            if (result.invalidTarget) return res.status(400).json({ error: "invalid-target" });
            if (result.sameCharity) return res.status(400).json({ error: "same-charity" });
            if (result.noDonations) return res.status(400).json({ error: "no-donations" });
            res.json({ ok: true, moved: result.moved, toName: result.toName });
        } catch (err) {
            console.error("api/charity donations move:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    app.post("/api/charity/:id/donate", requireLogin, async function(req, res){
        try {
            const result = await userData.addDonation(req, req.params.id, req.body || {});
            if (result && result.notFound) return res.status(404).json({ error: "not-found" });
            if (!result) return res.status(401).json({ error: "login-required" });
            if (result.invalid) return res.status(400).json({ error: "invalid" });
            res.json({ charity: result });
        } catch (err) {
            console.error("api/charity donate:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    // Edit / remove one donation. The index is the row's position in the charity's
    // stored donation list - the order the client received it in.
    app.patch("/api/charity/:id/donation/:index", requireLogin, async function(req, res){
        try {
            const result = await userData.updateDonation(req, req.params.id, req.params.index, req.body || {});
            if (result && result.notFound) return res.status(404).json({ error: "not-found" });
            if (!result) return res.status(401).json({ error: "login-required" });
            if (result.invalid) return res.status(400).json({ error: "invalid" });
            res.json({ charity: result });
        } catch (err) {
            console.error("api/charity donation PATCH:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    app.delete("/api/charity/:id/donation/:index", requireLogin, async function(req, res){
        try {
            const result = await userData.deleteDonation(req, req.params.id, req.params.index);
            if (result && result.notFound) return res.status(404).json({ error: "not-found" });
            if (!result) return res.status(401).json({ error: "login-required" });
            res.json({ charity: result });
        } catch (err) {
            console.error("api/charity donation DELETE:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    // ---- Salah log ----
    //
    // A day is one JSON row (see api/services/salah.js). The page still speaks in
    // one prayer at a time, because that is how it is used: a tap names the prayer
    // and its status, and the server puts it in the day's slot.

    // The day's report plus the account's prayer and value lists. The page needs
    // all of it to draw the rows, and the lists change rarely enough that sending
    // them with every read is simpler than a second request that could go stale.
    function salahDayPayload(req, iso) {
        const settings = userData.salahSettings(req);
        const prayers = salahModel.prayerList(settings);
        const day = userData.resolveSalahDay(iso);
        const log = userData.salahLog(req);
        // A day logged under a value of the account's own that has since
        // become a standard one ("qaza") is sent in the standard spelling, so
        // the page finds it among its choices.
        const values = salahModel.valuesForDay(log, iso, prayers.length).map((value) => {
            const option = value ? salahModel.optionFor(settings, value) : null;
            return option ? option.value : value;
        });
        return {
            date: day.label || iso,
            isoDate: iso,
            prayers,
            options: salahModel.optionList(settings),
            values,
            // Days in a row, this one among them, with all five on time. The
            // page shows it when it celebrates such a day.
            streak: salahModel.onTimeStreak(settings, log, iso),
            canManage: Boolean(req.isAuthenticated && req.isAuthenticated())
        };
    }

    // The account's customisation, as the Settings page needs it. `limits` is what
    // the page uses to stop an Add button before the server has to refuse it.
    async function salahCustomisation(req) {
        const settings = userData.salahSettings(req);
        return {
            prayers: salahModel.prayerList(settings),
            options: salahModel.optionList(settings),
            limits: {
                prayers: await limits.get("salahCustomPrayers"),
                options: await limits.get("salahCustomOptions")
            }
        };
    }

    app.get("/api/salah", async function(req, res){
        try {
            // Optional ?date=YYYY-MM-DD. Without one, the reader's local day (sent
            // by the browser) is used, not the server's: at 02:00 in India the UTC
            // server is still on yesterday, which is exactly how a day's log
            // disappeared. A device with a wrong clock is still bounded by
            // resolveToday() in the API middleware.
            const fallback = userData.resolveSalahDay(req.today);
            const day = userData.resolveSalahDay(req.query.date || req.today);
            res.json(salahDayPayload(req, day.parsed ? day.iso : fallback.iso));
        } catch (err) {
            console.error("api/salah:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    app.post("/api/salah", requireLogin, async function(req, res){
        try {
            // Normalise before storing. Unvalidated input is how "2026-10-17" and
            // "Sunday, Oct 11, 2026" ended up in one collection, which made
            // selection-by-date drop half of every user's history.
            const date = userData.normaliseSalahDate(req.body.date);
            if (!date) return res.status(400).json({ error: "bad-date" });
            // A prayer cannot be recorded before it has happened. req.today is the
            // reader's local day; a forward date would sit outside the stats window
            // now and then count later as if it had been lived.
            if (date > req.today) return res.status(400).json({ error: "future-date" });
            if (!req.body.name || !req.body.value) {
                return res.status(400).json({ error: "bad-request" });
            }
            // A fard prayer cannot be filed before its time has begun where the
            // reader is. `salahStarted` answers false only when it knows the
            // window is still closed; a missing place or an unreachable times
            // service leaves the log open, so nothing outside can lock someone
            // out of recording a prayer they kept.
            if (salahStarted && (await salahStarted(req, date, String(req.body.name))) === false) {
                return res.status(400).json({ error: "not-started" });
            }
            await userData.recordSalah(req, {
                date,
                name: String(req.body.name),
                value: String(req.body.value)
            });

            // Whatever follows a logged prayer on this side: the server sends the
            // Telegram prayer-log message; the phone, keeping its own copy, has
            // nothing to send.
            await afterSalahLogged(req, date);

            res.json(salahDayPayload(req, date));
        } catch (err) {
            if (err instanceof salahModel.SalahInputError) {
                return res.status(400).json({ error: err.code });
            }
            console.error("api/salah POST:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    // "Not logged" in the tracker's status rows. A separate verb rather than a
    // POST with an empty value: an emptied slot would still sit in the day's
    // string, and the POST route (rightly) rejects blank statuses.
    app.delete("/api/salah", requireLogin, async function(req, res){
        try {
            const date = userData.normaliseSalahDate(req.body.date);
            if (!date) return res.status(400).json({ error: "bad-date" });
            const name = String(req.body.name || "").trim();
            if (!name) return res.status(400).json({ error: "bad-request" });

            await userData.clearSalah(req, { date, name });
            res.json(salahDayPayload(req, date));
        } catch (err) {
            if (err instanceof salahModel.SalahInputError) {
                return res.status(400).json({ error: err.code });
            }
            console.error("api/salah DELETE:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    // Several days at once: one value for the chosen prayers, from one day to
    // another. Ordinarily it only fills what has nothing logged (`fill`); see
    // userData.recordSalahBulk. Answers with how many prayers were written and
    // with the day the page is showing, so the page needs no second request.
    app.post("/api/salah/bulk", requireLogin, async function(req, res){
        try {
            const body = req.body || {};
            const from = userData.normaliseSalahDate(body.from);
            const to = userData.normaliseSalahDate(body.to);
            if (!from || !to || from > to || !challengeDays.isRealDay(from) || !challengeDays.isRealDay(to)) {
                return res.status(400).json({ error: "bad-date" });
            }
            // As for one prayer: a day that has not begun cannot be recorded.
            if (to > req.today) return res.status(400).json({ error: "future-date" });
            const names = Array.isArray(body.names) ? body.names.map((name) => String(name || "")).filter(Boolean) : [];
            if (!names.length) return res.status(400).json({ error: "bad-request" });

            // Today's prayers whose time has not begun are left alone, as the
            // single-prayer route refuses them. Nothing is closed when the
            // place or the times are not known.
            const closed = new Set();
            if (salahStarted && to === req.today) {
                for (const name of names) {
                    if ((await salahStarted(req, req.today, name)) === false) closed.add(name.toLowerCase());
                }
            }

            const result = await userData.recordSalahBulk(req, {
                from,
                to,
                names,
                value: String(body.value || ""),
                fill: body.fill !== false,
                today: req.today,
                closed
            });
            const shown = userData.normaliseSalahDate(body.date);
            res.json({ ok: true, ...result, day: salahDayPayload(req, shown && shown <= req.today ? shown : to) });
        } catch (err) {
            if (err instanceof salahModel.SalahInputError) {
                return res.status(400).json({ error: err.code });
            }
            console.error("api/salah/bulk:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    // The prayers still to be made up: each one logged as not prayed, the
    // newest first (statsService.buildSalahOwed). Making one up is an ordinary
    // POST /api/salah for that day with the value "Qaza".
    app.get("/api/salah/owed", async function(req, res){
        try {
            res.json(statsService.buildSalahOwed({
                salahLog: userData.salahLog(req),
                settings: userData.salahSettings(req)
            }, req.today));
        } catch (err) {
            console.error("api/salah/owed:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    // Custom salah (Tahajjud, Witr) and custom logging values. Kept out of
    // /api/settings because a change here also rewrites the stored days: a renamed
    // value or a removed prayer has to reach every day it was used on.
    app.post("/api/salah/prayers", requireLogin, async function(req, res){
        try {
            const action = String(req.body.action || "");
            if (action === "add") {
                await userData.addSalahPrayer(req, req.body.name);
            } else if (action === "update") {
                await userData.updateSalahPrayer(req, {
                    index: req.body.index,
                    name: req.body.name
                });
            } else if (action === "remove") {
                await userData.removeSalahPrayer(req, req.body.index);
            } else if (action === "reorder") {
                await userData.reorderSalahPrayers(req, req.body.order);
            } else {
                return res.status(400).json({ error: "bad-action" });
            }
            res.json({ ok: true, ...(await salahCustomisation(req)) });
        } catch (err) {
            if (err instanceof salahModel.SalahInputError) {
                return res.status(err.code === "not-found" ? 404 : 400).json({ error: err.code });
            }
            console.error("api/salah/prayers:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    app.post("/api/salah/options", requireLogin, async function(req, res){
        try {
            const action = String(req.body.action || "");
            if (action === "add") {
                await userData.addSalahOption(req, {
                    label: req.body.label,
                    counts: req.body.counts !== false && req.body.counts !== "false"
                });
            } else if (action === "update") {
                await userData.updateSalahOption(req, {
                    index: req.body.index,
                    label: req.body.label,
                    counts: req.body.counts !== false && req.body.counts !== "false"
                });
            } else if (action === "remove") {
                await userData.removeSalahOption(req, req.body.index);
            } else if (action === "reorder") {
                await userData.reorderSalahOptions(req, req.body.order);
            } else {
                return res.status(400).json({ error: "bad-action" });
            }
            res.json({ ok: true, ...(await salahCustomisation(req)) });
        } catch (err) {
            if (err instanceof salahModel.SalahInputError) {
                return res.status(err.code === "not-found" ? 404 : 400).json({ error: err.code });
            }
            console.error("api/salah/options:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    // ---- Stats ----
    //
    // One report endpoint rather than one per module: the page wants all three
    // modules side by side, and they already live on the same user document. The
    // range is user-selectable because "last 30 days" and "last 90 days" answer
    // different things without changing the data storage.
    app.get("/api/stats", requireLogin, async function(req, res){
        try {
            const payload = statsService.buildStats(req.user, {
                days: Number(req.query.days) || 30,
                charityMonths: Number(req.query.charityMonths) || 6,
                // The reader's local day, so a report opened at 02:00 in India does
                // not stop at yesterday's UTC date. The browser supplies it (or the
                // X-Local-Day header set for every API call); the service validates
                // it and falls back to the server's date.
                today: req.query.today || req.today,
                // Separate module windows: the stats page gives each report its own
                // filter, so salah and challenges can span different ranges.
                challengeDays: req.query.challengeDays === undefined
                    ? undefined
                    : Number(req.query.challengeDays) || undefined,
                // The Salah report's own views: the month (YYYY-MM) and the year
                // on screen. The service checks both and keeps them inside the
                // account's history.
                month: req.query.month,
                year: req.query.year,
                // One module's page asks for that module alone.
                only: req.query.only
            });
            res.json(payload);
        } catch (err) {
            console.error("api/stats:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    return { salahDayPayload, salahCustomisation };
}

function registerDuaBookmarks(app, deps) {
    const { requireLogin, userData } = deps;

    // Dua bookmarks. The collection is generated per language in the browser, so
    // the server only keeps the ids; the page resolves them against whichever
    // translation is open.
    app.get("/api/duas/bookmarks", requireLogin, function(req, res){
        res.json({ ok: true, ids: userData.listDuaBookmarks(req) });
    });

    app.post("/api/duas/bookmarks/toggle", requireLogin, async function(req, res){
        const id = parseInt(req.body.id, 10);
        if (!Number.isInteger(id) || id < 1 || id > 100000) {
            return res.status(400).json({ error: "invalid-reference" });
        }
        try {
            const result = await userData.toggleDuaBookmark(req, { id });
            res.json({ ok: true, bookmarked: result.bookmarked, id });
        } catch (err) {
            console.error("duas/bookmarks/toggle:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });
}

module.exports = { register, registerDuaBookmarks };
