#!/usr/bin/env node
// The signing keys that may open Hasanath links in the Android app are listed
// twice: in public/.well-known/assetlinks.json, which hasanath.app serves and
// phones read, and in ANDROID_APP_LINKS in api/app.js, which the API host
// serves for old share links and which the signing-key watch compares the
// app's reports with (api/services/signingKeys.js). A key added to one and
// not the other either leaves links opening in the browser, or leaves the
// watch saying all is well when it is not. This fails the build when the two
// lists differ.
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const KEY = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/;

function fail(message) {
    console.error("check-app-links: " + message);
    process.exit(1);
}

let site = [];
try {
    const statements = JSON.parse(fs.readFileSync(path.join(root, "public/.well-known/assetlinks.json"), "utf8"));
    for (const statement of statements) {
        const keys = statement && statement.target && statement.target.sha256_cert_fingerprints;
        if (Array.isArray(keys)) site = site.concat(keys);
    }
} catch (err) {
    fail("public/.well-known/assetlinks.json cannot be read (" + err.message + ").");
}
if (!site.length) fail("public/.well-known/assetlinks.json lists no signing key.");
const odd = site.filter((key) => typeof key !== "string" || !KEY.test(key));
if (odd.length) {
    fail("public/.well-known/assetlinks.json has a key that is not 32 pairs of capital hex digits:\n  " + odd.join("\n  "));
}

const source = fs.readFileSync(path.join(root, "api/app.js"), "utf8");
const start = source.indexOf("const ANDROID_APP_LINKS = [");
const end = start < 0 ? -1 : source.indexOf("}];", start);
if (start < 0 || end < 0) fail("ANDROID_APP_LINKS was not found in api/app.js.");
const api = source.slice(start, end).match(/(?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}/g) || [];

const onlySite = site.filter((key) => !api.includes(key));
const onlyApi = api.filter((key) => !site.includes(key));
if (onlySite.length || onlyApi.length) {
    fail("the two lists of signing keys differ. Make them the same.\n"
        + onlySite.map((key) => "  only in public/.well-known/assetlinks.json: " + key + "\n").join("")
        + onlyApi.map((key) => "  only in ANDROID_APP_LINKS in api/app.js:    " + key + "\n").join(""));
}
console.log("check-app-links: the site and the API list the same " + new Set(site).size + " signing keys.");
