// Stands in for the `mongoose` package on the phone.
//
// The models only need Schema and model() to describe themselves. Schema comes
// from Mongoose's own browser build, so a schema built here behaves as it does
// on the server; model() has no database to talk to and just hands the schema
// back to entry.cjs.
const browser = require("hasanath-mongoose-browser");

// The browser build reports a schema field named like a document method
// ("collection", in hadith bookmarks) through process.emitWarning, which a
// browser does not have, so the warning itself would throw. The server has
// carried that field without trouble; nothing here needs the warning.
if (browser.utils && typeof browser.utils.warn === "function") browser.utils.warn = function warn() {};

const models = {};

function Schema(definition, options) {
    const schema = new browser.Schema(definition, options);
    // entry.cjs builds the phone's account from a part of this definition.
    Object.defineProperty(schema, "__definition", { value: definition, enumerable: false });
    Object.defineProperty(schema, "__options", { value: options, enumerable: false });
    return schema;
}
Schema.Types = browser.Schema.Types;

function model(name, schema) {
    if (schema) {
        models[name] = {
            modelName: name,
            schema,
            // Nothing on the phone goes through the database. A route that
            // reaches for it does not belong among the private routes.
            updateOne() { return Promise.reject(new Error("no database on the phone")); }
        };
    }
    return models[name];
}

module.exports = {
    Schema,
    Types: browser.Types,
    Document: browser.Document,
    model,
    models
};
