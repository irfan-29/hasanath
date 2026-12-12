// The cloud copy of one person's private data, for the Android app.
//
// When "Keep my data on this phone" is on, the phone answers the private
// routes itself (api/routes/privateData.js runs there). These two routes are
// the only way that data then reaches the server:
//
//   GET  /api/device/snapshot   the phone takes a copy
//   PUT  /api/device/snapshot   the phone sends its copy back (Cloud sync, or
//                               going back to keeping the data here)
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
}

module.exports = { register };
