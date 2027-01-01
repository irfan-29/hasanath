// The engine the Android app runs when it keeps a person's private data on the
// phone. See README.md in this folder.
//
// Everything that decides an answer is required from api/, unchanged. What is
// written here is only the plumbing: an account held in memory instead of in
// the database, and a router instead of Express.

const mongoose = require("mongoose");
const User = require("../../api/models/User.js");
const userData = require("../../api/services/userData.js");
const salahModel = require("../../api/services/salah.js");
const statsService = require("../../api/services/stats.js");
const challengeDays = require("../../api/utils/challengeDays.js");
const limits = require("../../api/services/limits.js");
const privateData = require("../../api/routes/privateData.js");
const snapshot = require("../../api/services/privateSnapshot.js");
const { createRouter } = require("./router.cjs");

// The parts of an account the private routes read or write. Nothing else is
// ever copied to the phone.
const ACCOUNT_PATHS = ["username", "createdAt", "settings", "challenges", "charities", "salahLog", "bookmarkDuas"];

function accountSchema() {
    const source = User.schema;
    const definition = {};
    for (const path of ACCOUNT_PATHS) {
        if (source.__definition[path] === undefined) {
            throw new Error("device-core: the User schema has no '" + path + "'");
        }
        definition[path] = source.__definition[path];
    }
    const schema = new mongoose.Schema(definition, source.__options);
    return schema;
}

const schema = accountSchema();

const router = createRouter();
const deps = {
    requireLogin: (req, res, next) => next(),
    userData,
    limits,
    salahModel,
    statsService,
    challengeDays,
    // Telegram messages are sent by the server. The phone has no bot.
    async notifyStreakUpdate() {},
    async afterSalahLogged() {}
};
const { salahCustomisation } = privateData.register(router.app, deps);
privateData.registerDuaBookmarks(router.app, deps);

// An account, from the plain object the phone stores. `onSave` receives the
// plain object to store whenever a route saves.
function open(stored, onSave) {
    const doc = new mongoose.Document(stored || {}, schema);
    // The browser build has documents but no models, so the account's own
    // methods (dua bookmarks) are attached here.
    for (const name of Object.keys(User.schema.methods || {})) {
        if (typeof doc[name] !== "function") doc[name] = User.schema.methods[name];
    }
    doc.save = async function save() {
        await this.validate();
        if (onSave) onSave(toStored(this));
        return this;
    };
    return doc;
}

function toStored(doc) {
    return JSON.parse(JSON.stringify(doc.toObject()));
}

function today(localDay) {
    return challengeDays.resolveToday(localDay);
}

// Answer one request from the account given. `saved` tells the caller whether
// the account was written, which is what decides if there is anything to sync.
async function handle(request, user, localDay) {
    return router.handle(request, { user, today: today(localDay) });
}

function handles(method, path) {
    return Boolean(router.match(String(method || "GET").toUpperCase(), String(path || "").split("?")[0]));
}

async function customisation(user) {
    return salahCustomisation({ user, isAuthenticated: () => true });
}

// Give a newly made challenge or charity the id it had the first time. Used
// when the phone re-applies its own changes on top of a newer cloud copy, so
// the changes that follow still find what they were made to.
function restoreId(user, kind, madeId, wantedId) {
    const list = kind === "charity" ? user.charities : user.challenges;
    const item = list && list.id(madeId);
    if (!item || String(madeId) === String(wantedId)) return false;
    if (list.id(wantedId)) return false;
    item._id = wantedId;
    return true;
}

module.exports = {
    open,
    toStored,
    handle,
    handles,
    customisation,
    restoreId,
    snapshot: { read: snapshot.read, apply: snapshot.apply, merge: snapshot.merge, isEmpty: snapshot.isEmpty },
    limits: { set: limits.set, current: limits.current }
};
