# device-core

The part of the server that the Android app runs on the phone.

When "Keep my data on this phone" is on (Settings > Storage and sync), the app
answers the private routes itself: personal challenges, charity, the salah log
and its customisation, stats, and dua bookmarks. It does that with the server's
own code, not a second copy of it:

- `api/routes/privateData.js` - the routes
- `api/services/userData.js`, `salah.js`, `stats.js`, `utils/challengeDays.js` - the logic
- `api/models/User.js` - the shape of an account
- `api/services/privateSnapshot.js` - the copy that travels to and from the cloud

`entry.cjs` puts those behind a small router. `shims/` stands in for the few
things only the server has (the database driver, the guest cookie, the admin
limits). `frontend/scripts/build-device-core.cjs` bundles the lot into
`frontend/device-core/core.gen.js`, which is not committed: it is built
by `npm run build` and `npm run dev`.

Mongoose's browser build holds the account in memory, so defaults, ids and
validation behave exactly as they do on the server.

If the build fails here after a change under `api/`, one of the files above has
started to need something the phone does not have. Hand it in through `deps`
(see `api/routes/privateData.js`) or add a shim.

`node frontend/device-core/selftest.cjs` runs the engine in Node.
