// The admin limits live in the database. The phone keeps the last values the
// server told it (see services/device/index.js); until it has been told, these
// are the server's own defaults from api/services/limits.js.
const values = {
    charitiesPerUser: 3,
    salahCustomPrayers: 5,
    salahCustomOptions: 3
};

module.exports = {
    async get(key) {
        return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null;
    },
    set(next) {
        for (const key of Object.keys(values)) {
            if (!next || !Object.prototype.hasOwnProperty.call(next, key)) continue;
            const value = next[key];
            // null is a real answer: "no limit".
            if (value === null || (Number.isFinite(Number(value)) && Number(value) >= 0)) {
                values[key] = value === null ? null : Number(value);
            }
        }
    },
    current() { return { ...values }; }
};
