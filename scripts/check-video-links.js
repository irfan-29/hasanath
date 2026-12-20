#!/usr/bin/env node
// The browser keeps a copy of the server's video link checker
// (api/utils/videoLinks.js -> frontend/src/services/videoLinks.js). Both must
// accept the same links, or the page would let through a link the server then
// refuses (or the other way round). This fails the build when the two differ
// in anything but their export line and header note.
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const strip = (file) => fs.readFileSync(path.join(root, file), "utf8")
    .split("\n")
    .filter((line) => !/^(module\.exports|export \{)/.test(line))
    .join("\n")
    .replace(/^(\/\/.*\n)+/m, "");
const server = strip("api/utils/videoLinks.js");
const browser = strip("frontend/src/services/videoLinks.js");
if (server !== browser) {
    console.error("check-video-links: api/utils/videoLinks.js and frontend/src/services/videoLinks.js differ. Copy the change to both.");
    process.exit(1);
}
console.log("check-video-links: the two video link checkers match.");
