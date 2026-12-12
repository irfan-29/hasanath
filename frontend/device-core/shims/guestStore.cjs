// The guest cookie belongs to signed-out visitors on the server. Keeping data
// on the phone is for a signed-in account, so these are never reached; they
// exist so the shared code loads.
module.exports = {
    readGuest() { return {}; },
    writeGuest() {},
    clearGuest() {},
    mergeGuestIntoUser() {}
};
