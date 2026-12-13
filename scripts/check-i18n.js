// Reports how complete each language file is.
//
//   node scripts/check-i18n.js            a summary per language
//   node scripts/check-i18n.js --list     also every missing and unused string
//   node scripts/check-i18n.js --todo ta  the missing strings as an empty table to fill in
//   node scripts/check-i18n.js --strict   exit 1 if anything is missing
//
// The English text in the code is the key (see frontend/src/i18n/index.js), so
// "missing" means a screen has text that public/i18n/<code>.js does not
// translate yet (it shows in English), and "unused" means a translation whose
// English no longer appears in the code (it was reworded or removed).

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
const src = path.join(root, "frontend", "src");
const dir = path.join(root, "public", "i18n");

function files(folder, out = []) {
    for (const name of fs.readdirSync(folder)) {
        const full = path.join(folder, name);
        if (fs.statSync(full).isDirectory()) files(full, out);
        else if (/\.(jsx?|mjs)$/.test(name)) out.push(full);
    }
    return out;
}

// A string literal as written in the code, turned into the text it stands for.
function unquote(literal) {
    const body = literal.slice(1, -1);
    return body.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (whole, what) => {
        if (what[0] === "u" || what[0] === "x") return String.fromCharCode(parseInt(what.slice(1), 16));
        return ({ n: "\n", t: "\t", r: "\r" })[what] || what;
    });
}

const STRING = "'(?:[^'\\\\\\n]|\\\\.)*'|\"(?:[^\"\\\\\\n]|\\\\.)*\"|`(?:[^`\\\\$]|\\\\.)*`";
// t('..'), tx('..'), mark('..'): the first argument. tn(count, '..', '..') and
// txn(count, '..', '..'): the second and third.
const CALL = new RegExp("(?<![\\w.$])(t|tx|mark)\\(\\s*(" + STRING + ")", "g");
const COUNTED = new RegExp("(?<![\\w.$])(tn|txn)\\(\\s*(?:[^,()]|\\([^()]*(?:\\([^()]*\\)[^()]*)*\\))+,\\s*(" + STRING + ")\\s*,\\s*(" + STRING + ")", "g");
// Only names a file really imports from the i18n module count: a file may have
// a function of its own called `mark` or `t`.
const IMPORT = /import\s*\{([^}]*)\}\s*from\s*['"][^'"]*\/i18n(?:\/index)?['"]/;

function used() {
    const found = new Map();
    for (const file of files(src)) {
        // index.js is the runtime itself; its comments show t() being used.
        if (file.endsWith(path.join("src", "i18n", "index.js"))) continue;
        const text = fs.readFileSync(file, "utf8");
        const note = (literal) => {
            const key = unquote(literal);
            if (!found.has(key)) found.set(key, path.relative(root, file));
        };
        const imported = IMPORT.exec(text);
        if (!imported) continue;
        const names = new Set(imported[1].split(",").map((n) => n.trim().split(/\s+as\s+/).pop()));
        let m;
        CALL.lastIndex = 0;
        while ((m = CALL.exec(text))) if (names.has(m[1])) note(m[2]);
        COUNTED.lastIndex = 0;
        while ((m = COUNTED.exec(text))) if (names.has(m[1])) { note(m[2]); note(m[3]); }
    }
    return found;
}

function load(file) {
    const sandbox = { window: {} };
    vm.runInNewContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file });
    const data = sandbox.window.HASANATH_I18N;
    if (!data || typeof data.strings !== "object") throw new Error(file + " does not set window.HASANATH_I18N.strings");
    return data;
}

const args = process.argv.slice(2);
const want = used();
let missingTotal = 0;
let broken = false;

for (const name of fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith(".js")).sort() : []) {
    let data;
    try { data = load(path.join(dir, name)); }
    catch (err) { console.error("i18n: " + name + " is broken: " + err.message); broken = true; continue; }
    const code = name.replace(/\.js$/, "");
    if (data.lang !== code) { console.error("i18n: " + name + " says lang '" + data.lang + "'"); broken = true; }

    const missing = [...want.keys()].filter((key) => !data.strings[key]);
    const unused = Object.keys(data.strings).filter((key) => !want.has(key));
    // A translation must keep every {placeholder} of its English.
    const placeholders = (s) => (s.match(/\{\w+\}/g) || []).sort().join(" ");
    const wrong = Object.keys(data.strings).filter((key) => data.strings[key] && placeholders(key) !== placeholders(data.strings[key]));
    missingTotal += missing.length;
    if (wrong.length) broken = true;

    console.log("i18n: " + code + " translates " + (want.size - missing.length) + " of " + want.size
        + (missing.length ? " (" + missing.length + " still in English)" : "")
        + (unused.length ? ", " + unused.length + " unused" : "")
        + (wrong.length ? ", " + wrong.length + " WITH WRONG {placeholders}" : ""));
    for (const key of wrong) console.log("   placeholders differ: " + JSON.stringify(key) + " -> " + JSON.stringify(data.strings[key]));

    if (args.includes("--list")) {
        for (const key of missing) console.log("   missing  " + JSON.stringify(key) + "   (" + want.get(key) + ")");
        for (const key of unused) console.log("   unused   " + JSON.stringify(key));
    }
    if (args.includes("--todo") && args[args.indexOf("--todo") + 1] === code) {
        const byFile = new Map();
        for (const key of missing) {
            const file = want.get(key);
            if (!byFile.has(file)) byFile.set(file, []);
            byFile.get(file).push(key);
        }
        for (const [file, keys] of byFile) {
            console.log("\n    // " + file);
            for (const key of keys) console.log("    " + JSON.stringify(key) + ": \"\",");
        }
    }
}

if (broken) process.exit(1);
if (args.includes("--strict") && missingTotal) process.exit(1);
