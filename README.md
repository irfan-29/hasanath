# Hasanath — Pray · Track · Grow

Hasanath is a personal Islamic companion: a salah tracker that grew into a
quiet place to read Qur'an, follow hadith, keep daily dhikr and duas, build
habits and challenges, give charity, and share reflections with friends.

- **Motto:** Pray · Track · Grow
- **Production web:** <https://hasanath.app>
- **Production API:** <https://hasanath-api.vercel.app>
- **Repo/package name:** `track-my-salah` / `salah-tracker`
- **Android package:** `app.hasanath`

This file is the **product requirements and operating overview**. The
implementation details an AI agent needs live in the project skill at
[`.opencode/skills/salah-tracker/SKILL.md`](.opencode/skills/salah-tracker/SKILL.md).

---

## 1. Where the app came from

1. It started as a small **Salah tracker**: log the five daily prayers, see a
   ring, keep a streak.
2. Qur'an reading, hadith bookmarks, prayer timings, qibla, charity, personal
   challenges, stats, posts and friends were added around that core.
3. The original pages were server-rendered EJS. The app is now a **React 18 +
   Vite SPA** (`frontend/`) on a **Node/Express + MongoDB** API (`api/`).
4. A native **Android WebView wrapper** (`src/app/hasanath`, `res/`,
   `AndroidManifest.xml`) and a **PWA** (`public/manifest.webmanifest`,
   `public/sw.js`) ship the same web app to phones.
5. The name **Hasanath** (good deeds) reflects the wider scope; the motto is now
   **Pray · Track · Grow**.

The golden rule from day one still applies: **consistency over perfection**.
The app should feel calm, private, ad-free, and quick to use one-handed.

### Milestones in the repo history (212 commits)

- **Early:** the first Salah tracker, prayer timings, navbar iterations, special
  days and the Hijri calendar.
- **Qur'an:** surah index/reader, reciter memory, last-read, translations, the
  floating audio dock and its later fixes.
- **Settings:** theme/accent, fonts, translation, location, Telegram and
  notification preferences.
- **Social:** posts and video posts, profiles, friends, challenges,
  notifications, moderation.
- **Admin and security:** admin portal, moderation queue, broadcasts, banners,
  security fixes, password/username compatibility.
- **Current era:** unified responsive design revamp, PWA, Android WebView
  wrapper with in-app updates, Phone Notifications on Android, and the recent
  Salah/banner UX work.
- **Launch preparation (November 2026):** the move to `hasanath.app`, the
  database move to Mumbai, email from the app's own domain, paged posts and
  simpler posting rules, the adjustable Limits page, Dhikr & Dua with
  eyes-closed counting, Masjids Nearby, and the refreshed landing page.

---

## 2. Product requirements

These are the requirements the product is expected to satisfy. Treat them as a
living spec; update this file when a requirement changes.

### 2.1 Identity and principles

- [x] Name the app **Hasanath**; show the motto **Pray · Track · Grow** in the
  sidebar brand and landing footer.
- [x] No ads, no third-party analytics, no selling data.
- [x] Mobile-first: the phone layout is the primary experience; desktop is a
  wider version of it.
- [x] Work for a signed-in account and, where sensible, for a guest.
- [x] Keep the visual language calm: one accent colour, soft glass chrome,
  generous spacing, no noisy badges.
- [x] All dates shown to the user are **local calendar days**, never UTC slices.

### 2.2 Salah tracker (core)

- [x] Show Fajr, Zuhur, Asar, Magrib, Isha for a chosen day.
- [x] Statuses: **In Jamath**, **On Time**, **Late**, **Not Prayed**, **Others**,
  and **Not logged** (clear the entry).
- [x] Status values are chosen from a **plain coloured text row with an inline
  chevron**, not a bordered pill/button; the chevron aligns at the row's right
  edge like the date selector.
- [x] **Others counts as logged.** It is a real status, not a synonym for "Not
  logged"; the ring and `n of 5 logged` badge include it.
- [x] Logging writes immediately; clearing removes the entry.
- [x] Keep legacy rows readable. Older data may store `others` (lowercase) or a
  long English day label; both must keep working.
- [x] Show a progress ring and a per-day logged count.
- [x] Date navigation must not shift the day for users east/west of UTC.

### 2.3 Qur'an

- [x] 114-surah index with search and "Continue reading" that reopens each of
  the five recent surahs at its last verse; a surah read only in list view
  shows its name alone.
- [x] Reader with Arabic, multiple translations, ayah deep links (`?ayah=`),
  list and single-ayah views (previous/next ayah), previous/next surah,
  share/copy, bookmark.
- [x] Audio playback with reciter choice, loop, speed, sleep timer, resume
  position, media-session/lock-screen controls, and an Android bridge.
- [x] Favourites/bookmarks (up to 300).
- [x] **Ayah of the Day** card plus a transient random ayah.
- [x] Never lose the audio element on navigation (provider sits above routes).

### 2.4 Hadith

- [x] Collection grid, section chips, paginated reader, language switch,
  search/jump by number, share/copy, bookmarks (up to 300).
- [x] Sign-in gate for bookmarks; reading remains available.

### 2.5 Prayer timings, qibla, calendar

- [x] City search, saved location, calculation method, Asr school, time format.
- [x] Five daily times and the next prayer, timezone-aware.
- [x] Qibla bearing/distance with GPS or saved coordinates and a compass
  permission gesture on iOS.
- [x] Hijri/Gregorian month calendar plus special Islamic days.

### 2.6 Challenges and charity

- [x] Personal challenges with presets (10/30/90 days), streaks, check-ins,
  rename/delete.
- [x] Daily Qur'an reading challenge counted from distinct ayahs opened in the
  single-ayah reader; progress resets each day and never inflates on re-reads.
- [x] Friend challenges: invite up to 20 friends, shared start/end dates,
  per-participant streaks, leaderboard without exposing private history.
- [x] Charity targets with daily/weekly/monthly/yearly periods, progress, and
  donations that can be added, edited or removed.
- [x] Personal data lives on the signed-in account. Without an account the
  private modules (Salah log and its customisation, personal challenges,
  charity, stats, saved duas) work from a copy kept on the device alone,
  which is added to the account when its owner signs in: straight away if
  the account holds nothing, after asking if it does. Friends, challenges
  with friends and posts need an account. See "Without an account" in
  `docs/developer-notes.md`.

### 2.7 Social

- [x] Feed of reflections, optional YouTube video posts, likes, reports.
- [x] Public profile at `/u/:username`, friend requests/accept/decline/remove,
  people search, suggestions.
- [x] Blocking hides posts, profile and friend graph in both directions locally.
- [x] First posts are held for review; reported posts are hidden after 3 open
  reports; admins can approve/reject. No auto-publish for reported posts.
- [x] Notifications for friend requests, challenge invites, likes and admin
  broadcasts; 60-day retention.

### 2.8 Stats

- [x] Salah report: good/late/missed/other by prayer, active days, perfect days,
  streaks, daily bars.
- [x] Challenge and charity reports with independent time ranges.
- [x] "Others" appears as its own stats bucket, not as missed.
- [x] Ranges: salah 7–365 days, challenges up to 90 days, charity 3–12 months.

### 2.9 Account and settings

- [x] Email + password account. Sign-up creates nothing until a 6-digit email
  code is verified. Login accepts email **or** username.
- [x] Username rules: 3–30 chars, lowercase `[a-z0-9._]`, no leading/trailing
  separator, reserved names blocked, unique.
- [x] Optional **display name** (≤50 chars, not unique) shown first on the
  profile, feed, friend lists, challenge views and account menu, with the unique
  `@username` beside it. Clearing it falls back to the username. It can be
  changed without re-entering the password; changing the username still needs
  the current password.
- [x] Password: at least 8 characters; change requires the current password.
- [x] Avatar upload/crop (JPEG/PNG/WebP, max 4 MB, stored in Vercel Blob) with
  initials fallback.
- [x] Theme, six accents, app font, app/Qur'an text size, default home page,
  Qur'an font/reciter/translation, location, calculation method, Asr school,
  time format, Telegram notifications.
- [x] Password-confirmed account deletion; blocked-account undo.
- [x] **Contact admin** from the Account page: send an in-app message (stored,
  answered by an admin) or open the phone's mail app addressed to the project
  inbox with the user's details in the body. Replies arrive as notifications
  and the message history sits behind a collapsed “Your messages” row.
- [x] Android-only **Phone Notifications**: prayer reminders (at time / 10
  minutes before / both), friend and announcement alerts, notification
  permission and exact-alarm prompts. These settings live on the phone, not the
  server.
- [ ] Account data export (not implemented).

### 2.10 Announcements and admin

- [x] **One-time popup (OTB):** shown once per signed-in account until closed;
  counts as `seenCount/totalUsers closed it` (for example `4/7 closed it`).
- [x] **Sticky bar:** top or bottom, dismissible in the browser; long messages
  can be expanded with "Show the full announcement" and collapsed again.
- [x] **Only one popup and one sticky bar may be live at a time.** Turning on a
  second one asks for confirmation and turns the previous one off.
- [x] **Retrigger** an already-live campaign: popups clear acknowledgements,
  sticky bars bump a revision so dismissed bars reappear.
- [x] Sticky bars must never hide the last content on any page. Reserve their
  measured height on top of the page's normal bottom space, including when the
  audio dock is open, at desktop, tablet and phone widths.
- [x] Admin portal (unlisted at `/admin`): overview, moderation, broadcasts,
  banners, users. `ADMIN_EMAILS` are root admins; portal-granted admins can be
  revoked; you cannot revoke yourself.
- [x] Broadcasts to all users (title 120, body 1200, link 500), recorded even
  after notifications expire.
- [x] `${user}` placeholder in broadcast and banner title/body/CTA: resolved per
  recipient at delivery (broadcast) or per reader on `/api/app/meta` (banner),
  for example `Assalamu Alaikum ${user}, …`. Stored history and the admin editor
  keep the raw template; the admin form shows a sample preview.

### 2.11 Landing, PWA and Android

- [x] Marketing landing page with live preview, Ayah of the Day, theme/accent
  pickers, a nine-module grid in which every module has the same card with a
  small moving picture of what it does, and a Download for Android button. The hero cards sit in the page's
  flow, so an ayah of any length never overlaps the card below it.
- [x] Installable PWA: manifest, offline shell, network-first navigation,
  cache-first assets, never cache `/api/*` or personal data.
- [x] Android app: native WebView, app links, prayer polling, media
  notification, splash themes. Updates come through Google Play.
- [x] Android 1.1 (versionCode 2) is the Google Play build: it targets
  Android 16 (API 36), draws edge to edge on Android 15 and later with the
  page inset by the system bars and the keyboard, and has no self-updater or
  REQUEST_INSTALL_PACKAGES permission (Play does not allow either). "Check for
  updates" opens the Play Store page. The same signed APK is on the website at
  `public/android/Hasanath-1.2.4.apk`, which 1.0 phones are offered through
  `version.json`.
- [x] Android 1.2 (versionCode 3): the header and tab bar run behind the
  system bars (the page gets their heights as `--safe-top` / `--safe-bottom`);
  Google sign-in through the phone's browser with a one-time code; the Ayah of
  the Day is only counted as sent once it was actually shown, and a new time
  later today sends it again; Settings shows the app version with Check for
  updates.
- [x] Android 1.3 (versionCode 4), first fixes from the closed test: the Ayah
  of the Day reads `/api/quran/index` (it asked for `/api/quran`, which does
  not exist, so it never arrived); each prayer reminder also triggers a
  background check for notifications. On the web side: the Android app skips
  the landing page and downloads the Arabic Qur'an and the reader's
  translations by itself (`services/offline/auto.js`, from `quranEditions` in
  `/api/app/meta`); one Arabic size everywhere (`--arabic-size`); compact
  surah rows; the daily ayah challenge form is folded behind a button; a bar
  chart for Stats (`data-icon="bar_chart"`, drawn by CSS because the icon font
  subset has no such glyph); ticks in the notification choices; the admin
  overview no longer scrolls sideways.
- [x] Android 1.4 (versionCode 5): the Arabic Qur'an and the default
  translation ship inside the app (`assets/quran/`, built by
  `scripts/build-android-quran.js`) and are copied into the offline store on
  first launch, so nothing is downloaded to start reading; an animated opening
  screen (`SplashBackdrop.java`). On the web side: forgiving search for surahs
  and duas (`services/searchText.js`), a magnifier in every search box, quick
  links under Continue Reading, book icons for Hadith and Duas, profile
  buttons on one line, and glass menus that no longer show the text behind.
- [x] Salah Timings sky (`components/SkyArc.jsx`): the sun by day and the
  moon by night ride an arc from horizon to horizon, with each prayer marked
  at its time, the sky coloured by the hour, tonight's moon phase taken from
  the Hijri day, and a countdown to the next prayer. Dragging across it
  previews another hour. The sky is an edgeless dome of colour that fades
  into the page (on a phone, out to the screen edges). Web only.
- [x] Android 1.5 to 1.7 (versionCode 8): the opening screen stays about
  3.5 s while the Bismillah, as calligraphy, is lit right to left
  (`BismillahView.java`; from the Bismillah sign of the Amiri typeface with
  its long sweep shortened, `scripts/build-bismillah-font.py`); a failed first load is retried behind the
  opening screen before any error is shown, so the app opens offline; only
  verifiable hosts are declared for App Links, and the app offers the
  settings screen when an address is still switched off.
- [x] Android 1.8 (versionCode 9): prayer reminders at any mix of before,
  at and after the prayer time, with the two gaps adjustable in 5-minute
  steps (`Notifier.java` keeps `before` / `at` / `after` / `beforeMin` /
  `afterMin`; `PhoneNotifications.jsx` shows the new choices when the app
  reports `after`, and the old single choice to older versions). After 20
  minutes in the background the app starts again from the opening screen
  (`IDLE_RESTART_MS`), unless recitation is playing. Qibla names the place it
  is using and can take a new position on request.
- [x] Android 1.10 (versionCode 11): **Settings > Storage and sync**. "Keep
  my data on this phone" saves the private modules (salah log and its
  customisation, personal challenges, charity, stats, dua bookmarks) in a file
  in the app's own storage and answers their requests on the phone, with the
  server's own code (`api/routes/privateData.js` and the services behind it,
  bundled by `frontend/scripts/build-device-core.cjs`). "Cloud sync" sends a
  copy to the account a couple of minutes after a change and brings in
  changes from other devices. Both are off until the reader turns them on;
  with the first on and the second off, nothing private leaves the phone.
  See "Data kept on the phone" in `docs/developer-notes.md`.
- [x] Android 1.2.0 (versionCode 12; it follows 1.10, and is not the 1.2 of
  versionCode 3): notifications that were missed are shown when the app is
  opened. The background check (`NotificationPoller`) can be
  held back for hours by a phone's battery saving, and a check made while the
  app was on screen used to drop what it found; now each opening of the app
  runs a check (`checkOnOpen`, at most once a minute) and nothing unread is
  skipped. New posts arrive through the same list
  (`api/services/postNotifications.js`), with the choice of everyone, friends
  only or off in Settings > Notifications.
- [x] Android 1.2.1 (versionCode 13): the "System" theme can follow the
  phone. The app's window is a light one, so the WebView reports a light
  colour scheme whatever the phone is set to; the page now asks the app
  (`HasanathAndroid.nightMode()`), and the app tells the page when the phone
  switches while it is open (`hasanath:device-theme`). See
  `frontend/src/services/theme.js`.
- [x] Android 1.2.2 (versionCode 14): an ayah can be shared as a picture.
  `HasanathAndroid.shareImage(base64, name, title, text)` writes the PNG to
  the cache and shares it through `SharedFiles` (a read-only content
  provider) with the ayah's link as the message beside it. Older apps lack
  the call, so the share sheet offers them text only. The file picker also
  hands the page every file chosen (`pickedFiles`,
  `HasanathAndroid.canPickMany()`); up to 1.2.1 a several-files field in the
  app takes one at a time (see `canPickMany` in `admin/BannersPanel.jsx`).
- [x] Android 1.2.3 (versionCode 15): the app says which key it is signed
  with (`HasanathAndroid.signingKeys()`, `SigningKeys.java`) and the page
  passes that to the server about once a week. Admin > Overview and an email
  to the admins warn when Google Play signs the app with a key the site's
  `assetlinks.json` does not list, which is when Hasanath links stop opening
  in the app. See "App Links" in `docs/android-releases.md`.
- [x] Android 1.2.4 (versionCode 16): the three things the app asks about
  the phone (notifications, exact alarms, opening Hasanath links) are asked
  by the page in the app's own dialog and language, and wait for the
  first-time setup, which asks about notifications on a page of its own
  (`askThroughPage` in `MainActivity.java`, `HasanathAndroid.promptAnswer`,
  `frontend/src/components/PhonePrompts.jsx`). Android's own dialog is kept
  for a page that cannot ask. See "Questions about the phone" in
  `docs/android-releases.md`.
- [x] Offline shell: the service worker stores Bootstrap (`/vendor/`) and the
  script and styles each page names, and falls back to the stored page when
  the network does not answer within 4.5 s.
- [x] Downloads: the Arabic Qur'an, each chosen translation, chosen hadith
  collections and single recitations can be kept on the phone (IndexedDB) and
  are read from there first, so the reader, hadith and saved recitations work
  offline and without the server. Files come straight from the publishers'
  CDNs, with the app's own `/api/offline/*` routes as a fallback (never for
  audio). Duas are saved automatically. Settings > Downloads lists and removes
  everything.
- [x] Android 1.0 is the release build: versionCode 1 / versionName 1.0, the
  signed APK lives at `public/android/Hasanath-1.0.apk`, and `version.json` and
  the landing button point at it. It opens `https://hasanath.app`. The numbers
  used while the app was being built (1.0 to 2.1, known only to the developer)
  were reset before the first public release. It includes: the website's logo
  as its icon, prayer reminders and other phone notifications, location access
  for "Use my current location", the Ayah of the Day as a notification at a
  chosen time, the in-app updater, and for the dhikr counter haptics, a
  keep-awake screen and counting with the volume keys.

### 2.12 Non-functional requirements

- [x] Responsive at 1024/768/600 px and landing-specific widths; respect
  safe-area insets.
- [x] Keyboard/screen-reader support: semantic tabs, labelled dialogs, Escape
  dismissal, focus return, `aria-live` toasts, reduced-motion rules, RTL for
  Arabic/Urdu.
- [x] No CORS: the frontend proxies `/api` so session and guest cookies stay
  first-party.
- [x] Mongo-backed rate limits so Vercel cold starts cannot reset them.
- [x] Server caches for Quran/hadith and a Mongo cache for slow upstreams.
- [x] Production build gates: CSS sync, hook-import check, class-name check,
  Vite build.
- [ ] Automated unit/integration tests (none yet; build checks only).

### 2.13 Dhikr & Dua

- [x] `/dhikr` page with Dhikr and Duas sections, available to guests and
  signed-in users. Dhikr works fully offline; the dua collection downloads once
  per language and is then served from the service-worker asset cache.
- [x] Dhikr counter: presets (SubhanAllah, Alhamdulillah, Allahu Akbar, tahlil,
  istighfar, salawat) or a free count, a single tap target, target progress, and
  a per-day count persisted in `localStorage` (`hasanath-dhikr`). The day rolls
  over with `localDateKey()`.
- [x] Duas: 743 unique duas from the Masnun Dua (Hisnul Muslim) dataset, with
  English, Tamil, Malayalam and Urdu translations, 44 category chips, search,
  Arabic + transliteration + translation + source, copy, and 30-per-page
  "Show more". The chosen language is remembered in `hasanath-dua-lang`.
  Arabic follows the user's Qur'an Font setting (`favoriteFont`, default
  `QPC-Hafs`).
- [x] The collection is generated by `scripts/build-duas.js` into
  `frontend/src/data/duas/` (source: https://github.com/islamicapi/masnun-dua,
  free for app use) and imported lazily by `services/duaData.js`, one Vite chunk
  per language. Do not edit the generated files by hand.
- [x] No backend route: the module must keep working with no network, so the
  dua data ships with the app rather than being fetched from a third-party API.
- [x] Feedback you can feel: a light vibration on every count, two short pulses
  at 33/66/99 on the way to 100, and a long pattern at the target
  (`services/haptics.js`); an optional click sound for iPhone, which cannot
  vibrate from a web page; optional auto-next for the 33 · 33 · 34 tasbih.
- [x] Eyes-closed mode: a dark counter that fills the space between the header
  and the tab bar, where a tap anywhere counts, the screen stays awake, and in
  the Android app either volume key counts.

### 2.14 Masjids Nearby

- [x] `/masjids`: the masjids around the saved location, nearest first, at 2, 5
  or 10 km, as pins on a map and as a list with distance, address, Directions,
  Show on map, Open in Google Maps and Call.
- [x] The location is the same saved location the prayer times use, and the
  same picker changes (and saves) it. The page never asks for the phone's
  position on opening.
- [x] Two sources, asked together and merged: the masjidnear.me directory and
  OpenStreetMap (Overpass). A masjid known to both appears once. Wider searches
  ask the directory from several points, because it answers with about twenty
  masjids per question.
- [x] Every answer is cached in memory (12 h) and in MongoDB (`masjidcaches`,
  7 days, shared, self-expiring). The slower map service never holds up the
  list. `MASJIDNEAR_API=off` switches the directory off.
- [x] The map is Leaflet on OpenStreetMap tiles (no key), loaded only on this
  page. Directions are Google Maps links.

### 2.16 Security, invitations and legal pages

- [x] A general ceiling on the API and a tighter one on writes, in memory;
  protective headers on the API and the website; sign-out everywhere on a
  password change; account suspension by admins; blocks stop friend requests;
  the sign-in redirect accepts only paths inside the site.
- [x] Invitations: a signup the caps refuse is told where to write, and
  Admin > Limits has a list of invited email addresses that may sign up
  whatever the caps say. Each is emailed an invitation.
- [x] `/privacy`, `/terms` and `/credits`, with an agreement tick box at
  sign-up that the server enforces and records. No age limit on the form.
- [x] Details, checks and removal steps: `docs/developer-notes.md`.

### 2.15 Adjustable limits

- [x] Admin > Limits: every limit is a switch plus a number. Off means no
  limit; a number means that number, and 0 means zero (a signup cap of 0 closes
  signups). Defined once in `api/services/limits.js`, which both draws the page
  and validates a save.
- [x] Signups per day and per week, with a warning to admins before a cap.
- [x] Posts per person per hour, the gap between posts, posts per day across
  the app, the wait before a new account may post, and the account age before
  posts are broadcast to Telegram. Admins are exempt.
- [x] Days and weeks are counted in India time; settings are cached for 30 s.

---

## 3. Feature map

| Route | What it is | Account required |
| --- | --- | --- |
| `/` | Landing page for guests; signed-in users redirect to their home | No |
| `/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password` | Auth cards | No |
| `/salah` | Salah tracker | Yes |
| `/quran`, `/surah/:surahNo` | Qur'an index, list/single-ayah reader, audio, bookmarks | No |
| `/hadith`, `/hadith/:collection` | Hadith collections and reader | No |
| `/dhikr` | Dhikr counter and dua collection (offline after first open) | No |
| `/challenges` | Personal and friend challenges | Yes |
| `/charity` | Charity targets and donations | Yes |
| `/stats` | Salah/challenge/charity report | Yes |
| `/posts`, `/post/:id`, `/u/:username` | Social feed and profiles | Yes for actions |
| `/notifications` | Event feed | Yes |
| `/salah-timings`, `/qibla`, `/calendar` | Prayer tools | No |
| `/masjids` | Masjids nearby: map and list, with directions | No |
| `/settings`, `/account` | Preferences and identity | Yes |
| `/admin` | Admin portal (unlisted) | Admin |

---

## 4. User rules and limits (summary)

Full detail is in the skill reference. The numbers users can hit:

| Area | Rule |
| --- | --- |
| Login | 30 failed attempts/IP and 10 failed/account per 15 min |
| OTP email | 20/IP and 5/address per hour; code valid 10 min, 5 attempts, 30 s resend cooldown |
| Signups | Per-day and per-week caps, off by default; adjustable at Admin > Limits |
| Posts | 5/account per hour and 60 s between posts by default; optional app-wide daily cap; all adjustable at Admin > Limits; report note ≤ 500 chars |
| Post moderation | A new account waits 24 h before its first post; 3 open reports hide a post; Telegram broadcast only from accounts ≥ 7 days old |
| Masjids nearby | 40 searches per 10 min per visitor; 2, 5 or 10 km; up to 120 results |
| Avatar | 4 MB max; JPEG/PNG/WebP |
| Favourites / bookmarks | 300 each; last-read list 5 |
| Guest cookie | ~3.8 KB: a guest's settings and reading position; merges into the account at sign-in. Its challenge and salah lists (25 and 60) are no longer written |
| Guest's private data | Kept on the device, not in the cookie; the same caps as an account's copy (6000 salah days, 400 challenges, 80 charities) |
| Friends | Search ≥ 2 chars; 8 results; 12 suggestions |
| Friend challenge | Name ≤ 80 chars; up to 20 participants; max span 3660 days |
| Banner | Title ≤ 120, body ≤ 600, CTA ≤ 40, URL ≤ 500; one live per kind |
| Broadcast | Title ≤ 120, body ≤ 1200, link ≤ 500; sent in 500-user batches |
| Telegram | Messages truncated at 4000 chars; setup code valid 15 min |
| Stats | Salah 7–365 days; challenges ≤ 90 days; charity 3–12 months |
| Hadith | 5–50 per page (default 25) |
| Retention | Sessions and guest cookies 30 days; app notifications 60 days |

---

## 5. Tech stack

- **API:** Node 24, Express 4, Mongoose 8/MongoDB Atlas, Passport
  (`passport-local-mongoose`), `express-session` + `connect-mongo`,
  `express-rate-limit` with a Mongo store.
- **Frontend:** React 18, Vite 5, React Router 6, `react-easy-crop`, Leaflet
  (the Masjids Nearby map, loaded only there); plain CSS (one canonical
  stylesheet), self-hosted Material Symbols.
- **Jobs/email/storage:** Upstash QStash, Gmail SMTP or Resend, Vercel Blob.
- **Hosting:** Vercel (API as a serverless function, frontend as a Vite static
  site with an `/api` rewrite), MongoDB Atlas.
- **Clients:** PWA + native Android WebView wrapper.

---

## 6. Quick start

```bash
# 1. Install everything
npm run install:all

# 2. Copy the environment template and fill in MongoDB etc.
cp .env.example .env

# 3. Run API (port 3000) and Vite (port 5173) together
npm run dev:all
```

Open <http://localhost:5173>. The Vite dev server proxies `/api` to
`http://localhost:3000`, so cookies stay first-party exactly as in production.

Useful commands:

```bash
npm run frontend:build    # sync CSS, run checks, Vite build
npm run frontend:sync-css # public/css/styles.css -> frontend/src/styles/base.css
npm run check:secrets     # scan tracked files for leaked credentials
npm run check:email -- you@example.com
npm run qstash:schedule -- status   # create | delete
```

Never edit `frontend/src/styles/base.css` by hand; edit
`public/css/styles.css` and run the sync/build.

---

## 7. Deployment

- **API project (repo root):** `vercel.json` builds `api/app.js` with
  `@vercel/node`; `serverless-http` exposes `module.exports.handler`.
- **Frontend project (`frontend/`):** builds with Vite. `frontend/vercel.json`
  rewrites `/api/:path*` to the API host **first**, then `/:path*` to
  `index.html`. The order is load-bearing; see `frontend/vercel.md`.
- Set all variables from `.env.example` in the Vercel projects. `MONGO_URI`,
  `COOKIE_SECRET` and `SESSION_SECRET` are mandatory in production.
- QStash drives `POST /api/qstash/sweep`; register the schedule once after
  deploying (`npm run qstash:schedule -- create`).
- Android updates: follow [`docs/android-releases.md`](docs/android-releases.md).

---

## 8. Documentation map

The skill is registered automatically (`salah-tracker`). Mention `@salah-tracker`
to load it explicitly, or let the agent pick it for repo work. Its references are
split on purpose: only open the backend, frontend or operations file you need so
the context window stays small.

| File | Purpose |
| --- | --- |
| [`README.md`](README.md) | Product requirements, limits, setup, deployment (this file) |
| [`.opencode/skills/salah-tracker/SKILL.md`](.opencode/skills/salah-tracker/SKILL.md) | Agent entry point, invariants, workflows, verification |
| `.opencode/skills/salah-tracker/references/backend.md` | API, auth, routes, models, services, limits |
| `.opencode/skills/salah-tracker/references/frontend.md` | Routes, providers, pages, audio, styling, PWA |
| `.opencode/skills/salah-tracker/references/operations.md` | Env vars, external APIs, deploy, Android, scripts |
| [`AGENTS.md`](AGENTS.md) | Rules for anyone changing the code, person or AI assistant: how emails are written, the words the app uses, design, styles, server conventions |
| [`docs/developer-notes.md`](docs/developer-notes.md) | Every outside service, setting, DNS record and off switch, in plain language |
| [`docs/android-releases.md`](docs/android-releases.md) | APK release checklist |
| [`frontend/vercel.md`](frontend/vercel.md) | Why the API rewrite and its order matter |

Keep these current: change `README.md` when a requirement or limit changes, and
update the matching skill reference when the implementation changes. The code is
always the final source of truth.

---

## 9. Known issues / open items

1. **Font files referenced by CSS are missing.** `styles.css` declares
   `dk-v2.woff2`, `dk-indopak.woff2`, `indopak-pdms.woff2` and `me-quran.woff2`,
   but `public/fonts/` only has QPC Hafs, QPC Nastaleeq and Indopak Nastaleeq
   (plus the Material Symbols subset). Either add the files or remove the
   unused `@font-face` blocks.
2. **Two OTB banners can be active in existing data.** The server now enforces
   one active banner per kind on every new activation, but old rows (Fuu and
   New popup) were both active before that rule and remain so until touched.
3. **No automated tests.** The safety net is `check-react-imports`,
   `check-classnames`, `check-secrets`, `verify:passwords` and the Vite build.
4. **No account export.** Deletion exists and is password-confirmed; export is
   still a requirement.
5. **Historical credential exposure.** A real Mongo password was committed in
   the repo's past. It must stay rotated; removing it from the working tree does
   not remove it from git history.
6. **`OTP_DEV_ECHO` must never be enabled in production.** It prints codes to
   the log when no mail transport is configured.

---

## 10. Conventions that matter

- Use `localDateKey()` (frontend `src/utils/date.js`) for today keys; never
  `toISOString().slice(0, 10)` for a user's day.
- Keep legacy Salah date formats (`YYYY-MM-DD` **and** long English labels)
  readable; write new rows as ISO.
- Missing post `status` means **published**; do not "fix" old posts.
- The Mongoose model name must stay `Posts`.
- Do not enable CORS; the same-origin `/api` rewrite is intentional.
- Do not edit `frontend/src/styles/base.css` directly.
- Banner activation must keep one active row per kind; sticky dismissal keys are
  `id:revision`.
- Android Phone Notification preferences live on the device through the native
  bridge, not in Mongo; `api.js` re-plans reminders after settings/auth writes.
- The guest cookie's data wins on merge into a new account; keep it sanitized
  and size-capped. A guest's private modules are not in the cookie: they are
  on the device, and on merge the account's own entries win
  (`api/services/privateSnapshot.js`).
- `username` is the unique identity and `/u/<handle>` route key. `name` is the
  optional, non-unique display name. Resolve labels with
  `api/utils/displayName.js` (`displayNameFor`, `interpolateUser`) and the
  client's `personName`/`personHandle`; never swap one for the other.
- Admin emails from `ADMIN_EMAILS` are roots and cannot be demoted in the
  portal; nobody can demote themselves.
- Icons come from a **subset font**. Add a new name to `scripts/icon-names.txt`
  and run `node scripts/build-icon-font.js`; bump the version suffix in the
  script, `public/css/styles.css` and `frontend/index.html`, then sync the CSS.
  An unlisted name paints as text (`REPLY`, `SELF_IMPROVEMENT`).
- Contact-admin replies are in-app notifications (`admin_reply` →
  `/account#contact-admin`), never email; the `mailto:` option only prepares a
  message in the user's own mail app.

---

## 11. Recent product decisions

- **Motto:** changed from `Track · Pray · Grow` to **`Pray · Track · Grow`** in
  the sidebar brand and the landing footer. Keep the `·` separators.
- **Salah status rows:** plain coloured text plus an inline down chevron, no
  bordered pill; the chevron aligns with the date selector at the row's right
  edge.
- **“Others”:** restored as a real status (`others`, displayed “Others”). It
  counts as logged in the ring/badge and stays a separate `other` stats bucket.
- **Banner exclusivity:** only one popup and one sticky bar may be live. The
  admin UI warns before switching and names the banner that will be turned off;
  the server enforces the same rule for every activation.
- **Retrigger:** a live campaign can be shown again without duplicating it.
  Popups clear `BannerView` rows; sticky bars bump `revision` (dismissal key
  `id:revision`).
- **Popup counts:** show `seenCount/totalUsers closed it` (e.g. `4/7 closed it`)
  rather than a bare count.
- **Long sticky messages:** an expand/collapse chevron appears only when text is
  actually clipped; expanding wraps the text and grows the bar.
- **Sticky clearance:** the measured bar height is added to the page's normal
  bottom space on every page, at desktop/tablet/phone widths, including when the
  audio dock is open. The bar's `min-height` is a fixed value, not the measured
  variable, so collapsing actually returns the page to its smaller size.
- **Local dates:** Salah, Charity and stats use `localDateKey()` so a user east
  or west of UTC does not lose or gain a day.
- **Display name vs username:** an optional, non-unique display name leads the
  profile, feed, friends and challenge labels; the unique `@username` stays
  beside it. The display name is editable without a password; the username is
  not. `${user}` in admin messages resolves to the same display-name fallback
  chain (`name` → `username` → email local-part → `friend`).
- **Dhikr & Dua:** kept server-free: the counter is localStorage-only and the
  content ships with the app, so the PWA and Android wrapper work offline. The
  dua collection is generated from the free Masnun Dua dataset by
  `scripts/build-duas.js`; each translation is a lazily imported Vite chunk
  cached by the service worker after its first open. The page reuses the
  Qur'an/hadith tab, chip and ayah-block patterns rather than introducing a
  parallel design.

---

## 12. Author

Built by **Mohammed Irfan U**. Personal project; no ads, no tracking.

## Developer notes

Every outside service the app uses, the settings each needs, and the things that are easy to forget are in [docs/developer-notes.md](docs/developer-notes.md).
