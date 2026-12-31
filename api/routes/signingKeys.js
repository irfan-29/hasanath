// The Android app's signing key: the report every copy of the app sends, and
// what Admin > Overview reads. Why this exists, and why a report is only ever
// a hint, is written in services/signingKeys.js.

const signingKeys = require("../services/signingKeys.js");

function register(app, deps) {
    const { requireLogin, requireAdmin, signingKeyLimiter } = deps;
    // The keys the site lists (ANDROID_APP_LINKS in app.js).
    const listed = signingKeys.listedKeys(deps.appLinks);

    // Body: { keys: ["87:2A:..."], versionCode, versionName }, as
    // HasanathAndroid.signingKeys() gives it. No sign-in is asked for: a
    // guest's copy of the app is signed with the same key as everyone else's.
    // The answer is empty, so it says nothing about the key either way.
    app.post("/api/app/signing-key", signingKeyLimiter, async function(req, res){
        const report = signingKeys.parseReport(req.body);
        if (!report) return res.status(400).json({ error: "invalid" });
        try {
            await signingKeys.record(report, listed);
            res.status(204).end();
        } catch (err) {
            console.error("api/app/signing-key:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    app.get("/api/admin/app-signing", requireLogin, requireAdmin, async function(req, res){
        try {
            res.json(await signingKeys.describe(listed));
        } catch (err) {
            console.error("api/admin/app-signing GET:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });

    // Body: { key, ignored }. Ignoring a key is for one that is not ours (a
    // changed copy of the app); it can be taken back.
    app.post("/api/admin/app-signing", requireLogin, requireAdmin, async function(req, res){
        const body = req.body || {};
        if (typeof body.ignored !== "boolean") return res.status(400).json({ error: "invalid" });
        try {
            const who = req.user && (req.user.username || req.user.email);
            const found = await signingKeys.setIgnored(body.key, body.ignored, who);
            if (!found) return res.status(404).json({ error: "not-found" });
            console.log("admin: " + who + (body.ignored ? " ignored" : " is watching again") + " signing key " + String(body.key).slice(0, 8) + "...");
            res.json(await signingKeys.describe(listed));
        } catch (err) {
            console.error("api/admin/app-signing POST:", err.message);
            res.status(500).json({ error: "failed" });
        }
    });
}

module.exports = { register };
