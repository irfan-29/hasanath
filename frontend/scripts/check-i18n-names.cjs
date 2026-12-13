// Stops the build if a screen calls t(), tn(), tx(), txn() or dirIcon() in a
// place where a local variable has the same name.
//
// `t` is a tempting name for a loop variable (a translation, a time). Inside
// such a function, t('Save') calls that variable, not the translator, and the
// screen crashes with "t is not a function" - but only when that line runs,
// which a quick look at the page can easily miss. This reads every source
// file and refuses the build instead.

const fs = require("fs");
const path = require("path");
const parser = require("@babel/parser");

const src = path.resolve(__dirname, "..", "src");
const NAMES = new Set(["t", "tn", "tx", "txn", "dirIcon", "locale", "dayLabel"]);

function files(dir, out = []) {
    for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) files(full, out);
        else if (/\.jsx?$/.test(name)) out.push(full);
    }
    return out;
}

function each(node, visit) {
    for (const key of Object.keys(node)) {
        if (key === "loc" || /Comments$/.test(key)) continue;
        const value = node[key];
        if (Array.isArray(value)) value.forEach((child) => child && typeof child.type === "string" && visit(child));
        else if (value && typeof value.type === "string") visit(value);
    }
}

// The names a function declares for itself: its parameters and its variables.
function declared(fn) {
    const names = new Set();
    const pattern = (p) => {
        if (!p) return;
        if (p.type === "Identifier") names.add(p.name);
        else if (p.type === "ObjectPattern") p.properties.forEach((x) => pattern(x.value || x.argument));
        else if (p.type === "ArrayPattern") p.elements.forEach(pattern);
        else if (p.type === "AssignmentPattern") pattern(p.left);
        else if (p.type === "RestElement") pattern(p.argument);
    };
    (fn.params || []).forEach(pattern);
    (function walk(node, top) {
        if (!top && /Function/.test(node.type)) return;
        if (node.type === "VariableDeclarator") pattern(node.id);
        if (node.type === "CatchClause") pattern(node.param);
        each(node, (child) => walk(child, false));
    })(fn.body, true);
    return names;
}

const IMPORT = /import\s*\{([^}]*)\}\s*from\s*['"][^'"]*\/i18n(?:\/index)?['"]/;
const problems = [];

for (const file of files(src)) {
    const text = fs.readFileSync(file, "utf8");
    const imported = IMPORT.exec(text);
    if (!imported) continue;
    const mine = new Set(imported[1].split(",").map((n) => n.trim()).filter((n) => NAMES.has(n)));
    let ast;
    try { ast = parser.parse(text, { sourceType: "module", plugins: ["jsx"] }); }
    catch (err) { continue; } // the real build reports syntax errors better
    (function walk(node, scopes) {
        const inner = /Function/.test(node.type) ? scopes.concat([declared(node)]) : scopes;
        if (node.type === "CallExpression" && node.callee.type === "Identifier"
            && mine.has(node.callee.name) && inner.some((scope) => scope.has(node.callee.name))) {
            problems.push(path.relative(path.resolve(src, ".."), file) + ":" + node.loc.start.line
                + "  " + node.callee.name + "() here calls a local variable named '" + node.callee.name
                + "', not the one from i18n. Rename the local variable.");
        }
        each(node, (child) => walk(child, inner));
    })(ast.program, []);
}

if (problems.length) {
    console.error("\ni18n: a local variable hides the translator in " + problems.length + " place(s):\n  "
        + problems.join("\n  ") + "\n");
    process.exit(1);
}
