// The server caches fetched JSON. The private routes never fetch; this exists
// so prayerTimes.js (needed only for its constants) loads.
module.exports = {
    async cachedJsonOrNull() { return null; },
    async cachedJson() { throw new Error("not available on the phone"); }
};
