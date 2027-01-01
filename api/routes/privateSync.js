// The cloud copy of one person's private data, for the Android app.
//
// The app keeps that data on the phone and answers the private routes itself
// (api/routes/privateData.js runs there). These two routes are the only way
// the data then reaches the server:
//
//   GET  /api/device/snapshot   the phone takes a copy
//   PUT  /api/device/snapshot   the phone sends its copy back (Cloud sync, or
//                               going back to keeping the data here)
//   POST /api/device/guest      what was kept on a device before signing in
//                               is added to the account (see below)
//
// `rev` counts changes to the private data (models/User.js raises it on every
// save that touches them, whichever route made the change). The phone says
// which revision its copy started from; if the cloud has moved on since - the
// website was used, or another phone synced - the upload is refused with the
// newer copy, and the phone re-applies its own changes on top of that before
// trying again. Nothing is overwritten unseen.

const snapshot = require("../services/privateSnapshot.js");

function register(app, { requireLogin, limits }) {
    // The admin limits the private routes enforce. The phone enforces them
    // too, and this is where it learns the current numbers.
    async function currentLimits() {
        return {
            charitiesPerUser: await limits.get("charitiesPerUser"),
            salahCustomPrayers: await limits.get("salahCustomPrayers"),
            salahCustomOptions: await limits.get("salahCustomOptions")
        };
    }

    app.get("/api/device/snapshot", requireLogin, async function(req, res){
        try {
            const rev = Number(req.user.privateRev) || 0;
            const answer = { rev, limits: await currentLimits() };
            res.set("Cache-Control", "no-store");
            // A phone that is already up to date asks with ?rev= and gets a
            // short answer instead of the whole copy.
            if (req.query.rev !== undefined && Number(req.query.rev) === rev) {
                return res.json({ ...answer, unchanged: true });
            }
            res.json({ ...answer, data: snapshot.read(req.user) });
        } catch (err) {
            console.error("api/device/snapshot:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    app.put("/api/device/snapshot", requireLogin, async function(req, res){
        try {
            const body = req.body || {};
            const rev = Number(req.user.privateRev) || 0;
            // `force` is the reader's own answer to "this phone or the cloud?",
            // asked when sync is turned on after both sides have changed.
            if (body.force !== true && Number(body.baseRev) !== rev) {
                return res.status(409).json({ error: "conflict", rev, data: snapshot.read(req.user) });
            }
            snapshot.apply(req.user, body.data);
            await req.user.save();
            res.json({ ok: true, rev: Number(req.user.privateRev) || 0 });
        } catch (err) {
            if (err instanceof snapshot.SnapshotError) {
                return res.status(400).json({ error: err.code });
            }
            if (err && err.name === "ValidationError") {
                return res.status(400).json({ error: "invalid" });
            }
            console.error("api/device/snapshot PUT:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    // The private modules work without an account, from a copy kept on the
    // device alone (frontend/src/services/device). When that person signs in,
    // the copy is added to the account here - for a browser, and for an app
    // that does not keep the account's data on the phone. (An app that does
    // adds it to the phone's copy itself and syncs as usual.)
    //
    // An account that holds nothing takes it as it is. One that already holds
    // something is only added to when the reader has said so (`merge: true`),
    // because the device may have been somebody else's; until then the answer
    // is `needsAnswer`. Nothing the account holds is changed: see merge() in
    // services/privateSnapshot.js.
    app.post("/api/device/guest", requireLogin, async function(req, res){
        try {
            const body = req.body || {};
            if (!snapshot.isEmpty(req.user) && body.merge !== true) {
                return res.json({ ok: false, needsAnswer: true });
            }
            const added = snapshot.merge(req.user, body.data);
            await req.user.save();
            res.set("Cache-Control", "no-store");
            res.json({ ok: true, added, rev: Number(req.user.privateRev) || 0 });
        } catch (err) {
            if (err instanceof snapshot.SnapshotError) {
                return res.status(400).json({ error: err.code });
            }
            if (err && err.name === "ValidationError") {
                return res.status(400).json({ error: "invalid" });
            }
            console.error("api/device/guest:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });
}

module.exports = { register };
