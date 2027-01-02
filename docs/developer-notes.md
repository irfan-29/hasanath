# Developer notes

A reference for running Hasanath: what it is built from, every outside service
it depends on, the settings each needs, and the things that are easy to forget.
Nothing secret is written here. Keys and passwords live only in Vercel's
environment variables and in your password manager.

Last reviewed: 5 December 2026.

## How the pieces fit

| Piece | What it is | Where it lives |
|---|---|---|
| Website | React + Vite, in `frontend/` | Vercel project **hasanath**, served at `https://hasanath.app` |
| API | Express, `api/app.js` | Vercel project **hasanath-api** (`hasanath-api.vercel.app`) |
| Database | MongoDB | MongoDB Atlas, free cluster in Mumbai |
| Domain and DNS | `hasanath.app` | Cloudflare (registrar and DNS) |
| Android app | A WebView shell around the website | Source in the repo root (`src/`, `res/`, `AndroidManifest.xml`, `build.sh`); the signed APK in `public/android/` |

The website sends every `/api/...` request on to the API project (a rewrite in
`frontend/vercel.json`), so the browser only ever talks to `hasanath.app`.

The older addresses `hasanath.vercel.app`, `salah-tracker-umi-apps.vercel.app`
and `www.hasanath.app` all redirect to `https://hasanath.app`.

## Accounts and what each is for

| Service | Used for | Remember |
|---|---|---|
| **Vercel** | Hosting the website and the API | Free Hobby plan: personal, non-commercial use only. A change to an environment variable applies only after a **redeploy**. |
| **MongoDB Atlas** | The database | Free cluster, 512 MB. A free cluster's region cannot be changed; moving means a new cluster and a copy. |
| **Cloudflare** | Domain registration and DNS | Auto-renew on, DNSSEC on, two-step login on. Renewal is about $14.20 a year plus GST and bank charges. |
| **Resend** | Sending OTP and notification emails from `no-reply@hasanath.app` | The domain is verified there. "Enable receiving" stays **off** (Zoho receives the mail). |
| **Zoho Mail** | The inbox `support@hasanath.app` | Free plan: web and phone app only. DMARC reports arrive here. |
| **Upstash QStash** | The timer that triggers Telegram reminders | Free tier is 1,000 messages a day; see the cost note in `.env.example` before changing the interval. |
| **Telegram (@BotFather)** | The bot that sends reminders and announcements | One shared bot; users supply their own chat id in Settings. |
| **Google Search Console** | Getting the site into Google and seeing search terms | Domain property, verified by a DNS record. Sitemap: `https://hasanath.app/sitemap.xml`. |
| **Google Cloud** | “Sign in with Google” for the website | One OAuth **web** client ID. No billing, no client secret. Add `https://hasanath.app` and `http://localhost:5173` under Authorised JavaScript origins. |
| **GitHub** | The code | The signing key, `.env` files and patch files must never be committed. |

## Outside services the code calls

None of these needs a key unless the table says so.

| Service | What it gives the app | Where in the code | Notes |
|---|---|---|---|
| `quranapi.pages.dev` | Surah text, audio and the list of reciters | `api/app.js`, `api/services/ayahOfDay.js` | Free, no key. |
| `fawazahmed0/quran-api` (through jsDelivr) | The translation editions: 492 editions in 98 languages | `api/app.js`, `api/services/ayahOfDay.js` | Free, no key. Pinned to version `@1`. |
| `fawazahmed0/hadith-api` (through jsDelivr) | The hadith collections | `api/utils/hadithStore.js` | Free, no key. Pinned to version `@1`. |
| AlAdhan (`api.aladhan.com`) | Prayer times, Hijri date and calendar | `api/services/prayerTimes.js`, `api/app.js` | Free, no key. |
| IslamicFinder | The list of special Islamic days | `api/utils/islamic-finder.js`, `api/app.js` | This reads a **web page**, not an API, so it is the most likely to break when that site changes its layout. |
| Open-Meteo geocoding | Searching for a city by name | `api/services/prayerTimes.js` | Free, no key. |
| BigDataCloud | Turning the phone's coordinates into a place name | `frontend/src/components/LocationPicker.jsx` | Called from the browser. Free, no key. |
| **masjidnear.me** | Masjids near a point (Masjids Nearby) | `api/services/masjids.js` | Offers its data to developers: <https://api.masjidnear.me>. See "Masjids Nearby" below. |
| OpenStreetMap Overpass | Masjids near a point, second source | `api/services/masjids.js` | Two servers are tried in turn. A shared, donated service: keep requests few. |
| OpenStreetMap tiles (with Leaflet) | The map on the Masjids Nearby page | `frontend/src/components/MasjidsMap.jsx` | Free for light use, with attribution. If traffic grows a lot, switch to a tile provider. |
| Google Maps links | Directions and place pages | `frontend/src/pages/MasjidsPage.jsx` | Plain links, no key. They open the Maps app on a phone. |
| Telegram Bot API | Sending reminders and announcements | `api/services/` | Needs `TELEGRAM_BOT_TOKEN`. |
| Upstash QStash | Calling the API on a schedule | `api/utils/qstash.js` | Needs the `QSTASH_...` settings. |
| Resend, or Gmail SMTP | Sending email | `api/services/email.js` | Chosen by `EMAIL_PROVIDER`. |
| Google Identity Services | Signing in with a Google account | `api/services/googleAuth.js`, `frontend/src/components/GoogleSignIn.jsx` | Needs `GOOGLE_CLIENT_ID`; no client secret. The browser loads Google's sign-in script only on the sign-in screens. |
| Vercel Blob | Storing profile photos | `api/utils/avatarStore.js` | Needs `BLOB_READ_WRITE_TOKEN`; free tier is 1 GB. |
| Google Fonts, YouTube | Fonts; video posts | `frontend/` | Loaded by the browser. |

## Settings (environment variables)

All of these are set on the **hasanath-api** project in Vercel, for Production.
Names are case-sensitive and must match exactly. `.env.example` explains each
in more detail.

| Name | Needed | What it is |
|---|---|---|
| `MONGO_URI` | Yes | The Atlas connection string. The database name is the part after the last `/`; a wrong or missing name connects to an empty database and the app looks as if all data is gone. |
| `COOKIE_SECRET`, `SESSION_SECRET` | Yes | Long random strings that sign logins. Changing them signs everyone out. |
| `FRONTEND_URL` | Yes | `https://hasanath.app`. Used in share links and redirects. |
| `GOOGLE_CLIENT_ID` | Optional | The public OAuth web client ID for “Sign in with Google”. Leave unset to hide the button. Apply a change with a redeploy. |
| `ADMIN_EMAILS` | Optional | Comma-separated emails that are always administrators. Others can be made admins from Admin > Users. |
| `EMAIL_PROVIDER` | Yes | `resend` (current) or `gmail`. |
| `RESEND_API_KEY` | With Resend | Starts with `re_`. The name must be exactly this. |
| `RESEND_FROM` | With Resend | `Hasanath <no-reply@hasanath.app>`. No quote marks. The address must be on the verified domain. |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `GMAIL_FROM_NAME` | With Gmail | Kept as a fallback. Ignored while `EMAIL_PROVIDER` is `resend`. |
| `TELEGRAM_BOT_TOKEN` | For Telegram | From @BotFather. |
| `QSTASH_TOKEN`, `QSTASH_URL`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY`, `QSTASH_APP_URL`, `QSTASH_SWEEP_CRON` | For reminders | From the Upstash console. `QSTASH_APP_URL` is the **API's** address and must match exactly. |
| `BLOB_READ_WRITE_TOKEN` | For profile photos | Added by Vercel when a Blob store is connected. |
| `MASJIDNEAR_API` | Optional | Leave unset to use the masjid directory. Set to `off` to use OpenStreetMap alone. |
| `OTP_DEV_ECHO` | Never in production | Prints OTP codes to the log for local testing. |

The Vercel **function region** for hasanath-api is Mumbai (`bom1`), set in the
dashboard (Settings > Functions). It must stay in the same place as the
database: an API in one continent and a database in another makes every
request slower, not faster.

## DNS records at Cloudflare

Every record that has a proxy switch is set to **DNS only** (grey cloud).

| Purpose | Records |
|---|---|
| Website on Vercel | `CNAME @` and `CNAME www`, both to the Vercel address; two `TXT _vercel` ownership records |
| Sending email (Resend) | `TXT resend._domainkey` (DKIM); `CNAME send` and `CNAME rsend` |
| Receiving email (Zoho Mail) | Three `MX @` records; `TXT @` for SPF; a DKIM `TXT`; the Zoho verification `TXT` |
| Email policy | `TXT _dmarc`: `v=DMARC1; p=none; rua=mailto:support@hasanath.app` |
| Google Search Console | One `TXT @` verification record |

A domain may have only one SPF record on a given name. Resend's are on the
`send` and `rsend` subdomains, so they do not clash with Zoho's on `@`.

## Rules the app enforces

Most of these can be changed without touching code, at **Admin > Limits**.
Each limit is a switch plus a number: off means no limit, and 0 means zero.
Changes take effect within half a minute. Days and weeks are counted in India
time.

| Rule | Starts at |
|---|---|
| New accounts per day / per week | Off (carried over from the earlier settings) |
| Posts per person per hour | 5 |
| Gap between one person's posts | 60 seconds |
| Posts per day, whole app | Off |
| New account waits before posting | 24 hours |
| Account age before posts go to Telegram | 7 days |

Fixed in code: 3 reports hide a post until an admin reviews it; login, OTP,
contact and masjid-search requests are rate-limited (`api/middleware/rateLimits.js`).
Admins are exempt from the posting limits.

## Security

What is in place, and what each part is for.

| Protection | What it does | Where |
|---|---|---|
| General API ceiling | 300 requests per 5 minutes per signed-in account; 900 per network address for visitors who are not signed in | `api/middleware/rateLimits.js` (`apiLimiter`) |
| Write ceiling | 60 changes per minute per account; 120 per address | same file (`writeLimiter`) |
| Action limits | Login, OTP, posting, contact, masjid search and the Android app's signing-key report each have their own | same file |
| Protective headers | No framing by other sites, no content-type guessing, HTTPS only, a referrer policy | `api/app.js` for the API, `frontend/vercel.json` for the website |
| Sessions | Changing or resetting a password signs the account out everywhere else | `endSessionsFor()` in `api/app.js` |
| Suspension | Admin > Users. Signs the account out, blocks sign-in, hides its posts. Reversible | `PATCH /api/admin/users/:id` |
| Google sign-in | The ID token is verified on the server: signature, issuer, audience, expiry, and a verified email. An account is only linked to Google after that check | `api/services/googleAuth.js` |
| Sign-in redirect | After signing in, only a path inside the site is followed | `safeReturnPath()` in `AuthPage.jsx` |
| Proving it is you | Changing the username or the password, and deleting the account, ask for the password or for a 6-digit code mailed to the account's own address. The code is kept as a hash in the session that asked for it, and is good for 10 minutes, 5 tries and one change | `api/services/ownerProof.js`, `POST /api/account/confirm-code` |

The two general ceilings are kept in the server's memory, not the database,
so they cost nothing per request. Each running server keeps its own count, so
the real ceiling is somewhat higher when several are running. That is
acceptable: their job is to stop floods, not to meter people.

**Accounts made with Google have no password.** "Continue with Google" gives
a new account a random password nobody is told, and marks it `passwordless`.
The account page then says "Set a password" instead of "Change password", and
its three dialogs (username, password, delete) confirm with the emailed code.
Choosing a password, there or through "Forgot password?", removes the mark.
Google accounts made before this mark existed look like ordinary ones: their
dialogs ask for a password and offer "Email me a code instead", which is the
way through for them and for anyone who has forgotten a password. Never make
the password the only proof again, or these accounts cannot be deleted, which
Google Play requires every app to allow.

**Check once after deploying:** sign in as an admin and open
`/api/admin/request-info` from two different networks (for example home
Wi-Fi and mobile data). The `ip` values should differ. If they are the same,
the server is seeing the hosting provider's address instead of the visitor's,
and the per-address limits would be shared by everyone; tell whoever
maintains the code.

**Known and accepted:**

- `npm audit` still reports a high-severity advisory in `zod`, reached only
  through `@vercel/blob`'s own configuration code. It is not exposed to
  anything a visitor sends, and no newer `@vercel/blob` removes it yet.
  Re-run `npm audit` every month or so and update when a fix exists.
- The website's `react-router-dom` (version 6) has a moderate advisory that
  is only fixed in version 7, a larger upgrade. The part of it that matters
  here, following an address taken from a link, is closed by
  `safeReturnPath()`.

**Backups:** Atlas's free tier does not back up by itself. Once a week run
`mongodump --uri "<MONGO_URI>" --archive=hasanath-YYYY-MM-DD.archive` and
keep the file somewhere safe. Without it, a mistake or a bad deploy is
permanent.

## Glass effect (optional look)

- **Settings > Appearance > Glass Effect.** Off unless a person turns it on.
  It is saved on the account (`settings.glass`), sent with the boot data, and
  remembered on the device so a reload does not flash the solid look first.
- **How it works:** one attribute, `<html data-glass="on">`, and one section
  at the end of `public/css/styles.css`. It makes the three shared surface
  variables translucent, swaps the page background for soft washes of colour,
  gives cards a light edge, and blurs what is behind the bars, menus and
  dialogs. With the attribute absent none of it applies.
- **Why it is optional:** blurring what is behind a surface is demanding to
  draw. On older phones it can make scrolling less smooth, and the setting
  says so. The blur is used only where something passes behind (bars, menus,
  dialogs), not on every card, to keep the cost down. It is dropped
  automatically for devices that ask for reduced transparency.
- **To make it the default for everyone:** change `glass` to `true` in the
  defaults in `api/services/userData.js` and the `default` in
  `api/models/User.js`. Think about older phones first.
- **To remove it:** delete the Glass section of the stylesheet,
  `frontend/src/services/glass.js`, the switch in `SettingsPage.jsx`, the two
  lines in `index.html`, and the `glass` setting on the server.
- The landing page has its own design and is not affected by this setting.

## Emails

- Every email is laid out by `compose()` in `api/services/emailTemplate.js`:
  the logo, a heading, "Assalamu alaikum,", the message, and
  "Hasanath · support@hasanath.app" at the foot. The rules for writing one
  are in `AGENTS.md`.
- The logo in an email is `https://hasanath.app/icons/icon-192.png`. Email
  programs download it from the website, so that file must stay at that
  address. Some programs hide pictures until the reader allows them; the
  word "Hasanath" beside it is text and always shows.
- The round picture beside the sender's name in Gmail is **not** part of the
  email and cannot be set from the code. It comes from the sender's own
  account, or from a standard called BIMI, which needs a registered
  trademark. Until then Gmail shows a letter or a blank figure.

## Invitations (letting one person in while signups are limited)

- Signups can be held back with the caps on **Admin > Limits**. A refused
  signup is told that signups are not open, or that the limit for the day or
  the week has been reached, and that it can write to `support@hasanath.app`.
- **Admin > Limits > Invitations**: enter an email address to let it sign up
  whatever the caps say (including when signups are closed). The person is
  emailed an invitation and must register with that same address. The card
  lists everyone invited, whether the email went out, and whether they have
  signed up.
- While the signup limits are off, the list has no effect.
- This began as "early access", before the public launch, and the code keeps
  that name: `api/models/EarlyAccess.js`, `api/services/earlyAccess.js`, the
  `/api/admin/early-access` routes, one line in `checkSignupAllowed()`
  (`api/services/limits.js`), and `EarlyAccessPanel.jsx`. Nothing a visitor,
  a reader or an admin is shown, and no email, says "early access" any more.

To remove the feature from the code: delete the files above, the routes, the
`earlyAccess.isInvited` line in `checkSignupAllowed()` and the panel from
`AdminPage.jsx`, and drop the `earlyaccesses` collection.

## Legal pages

- `/privacy`, `/terms` and `/credits` are in `frontend/src/pages/LegalPage.jsx`.
  They describe what the app actually does. If the app starts collecting
  something new or using a new outside service, update the matching section
  and the "Last updated" date at the top of that file.
- Sign-up requires a tick box agreeing to both documents. The server checks
  it and stores the time on the account as `termsAcceptedAt`. There is no age
  limit on the form; the documents ask anyone under 18 to use the app with a
  parent's or guardian's permission.
- The complaints contact named in the documents is `support@hasanath.app`,
  with a reply promised within 7 days. That promise needs someone reading
  the inbox at least weekly.
- They were drafted with care but not by a lawyer. Have them reviewed.

## Masjids Nearby

- Two sources are asked together and merged: the masjidnear.me directory and
  OpenStreetMap. A masjid known to both appears once.
- The directory's developer page documents `/v1/masjids/search?lat=..&lng=..&rad=..`.
  That address was not answering in November 2026, so the address its own site
  uses is called: `/v1/masjids/{lat}/{lng}/{radius}/12`. If the documented one
  starts working, `fetchDirectory()` in `api/services/masjids.js` is the one
  place to change.
- The directory answers with at most about twenty masjids, the nearest to the
  point asked about, whatever distance is asked for. So a 5 km search asks
  from 5 points spread over the area and a 10 km search from 9, and the
  answers are put together (`samplePoints()` in `api/services/masjids.js`).
- The page uses the **saved location**, like Salah Timings, and does not ask
  the phone for its position. Choosing a place in the picker here **saves**
  it, exactly as choosing one on Salah Timings or in Settings does.
- Every answer is remembered twice: in the server's memory for 12 hours, and
  in the database for a week (collection `masjidcaches`, one entry per source,
  map cell of about 110 m, and distance). The database copy is shared by all
  readers and survives cold starts, so a place that has been looked up before
  is answered in a fraction of a second. Entries expire by themselves. A
  changed location simply reads a different entry, so nothing needs clearing.
- The map service (Overpass) is often the slow one. Once the directory has
  answered, it is given 1.2 seconds more; if it has not answered by then the
  list goes out without it, and its answer is saved for next time.
- To empty the store by hand (for example after the directory fixes wrong
  data), delete the documents in `masjidcaches` in Atlas. It refills as people
  search.
- **To switch the directory off**: set `MASJIDNEAR_API=off` on hasanath-api and
  redeploy. The page then uses OpenStreetMap alone.
- The map uses no key. Putting pins on a Google map inside the page would need
  a Google Cloud account with billing enabled.

## Android app

Full steps are in `docs/android-releases.md`. The essentials:

- Pushing source code does **not** publish an app. A release is a signed
  `.aab` uploaded in the Play Console; Google Play delivers it to phones.
- The signing key (`hasanath-release.jks`) and its password are **not** in the
  repo and must never be. It is the Play upload key, so without it no update
  can be published. Keep a backup outside the repo.
- The current app is **1.2.4** (versionCode 16); 1.1 was the first Google Play build. It
  has no in-app updater (Play does not allow one). 1.0 phones, installed from
  the website, are offered the website APK once through `public/android/version.json`.
- Every release must raise the versionCode (3, 4, ...). The versionName can be
  anything readable (1.2, 1.3, ...).
- Android will not install a lower versionCode over a higher one. Build
  numbers up to 2.1 were only ever on the developer's phone before the reset.
- The app opens `https://hasanath.app`. A login belongs to the address it was
  made on, so changing the address signs everyone out once.

### Android app details worth knowing

- **Edge to edge (Android 15+).** The page draws behind the status bar and
  the gesture bar. The app tells the page how tall they are through two CSS
  variables, `--safe-top` and `--safe-bottom`, and the header and tab bar grow
  by those amounts. New fixed bars at the top or bottom of the screen should
  use `var(--header-height)` / `var(--safe-bottom)` the same way, or they will
  sit under the phone's bars in the app.
- **Google sign-in in the app** goes through the phone's browser
  (`/app-login`), because Google does not allow its sign-in inside an app.
  The browser hands a one-time code back to the app, and the code only works
  together with a secret that never left the app.
- **App links and Play signing.** Google Play re-signs the app with its own
  key, so `assetlinks.json` (in `public/.well-known/` and in `api/app.js`)
  must list Play's "App signing key certificate" SHA-256 as well as the upload
  key's. Without it, hasanath.app links open in the browser instead of the app.
  Play Console > Protected with Play > Play app signing shows it. From 1.2.3
  the app reports the key it is signed with, and Admin > Overview and an email
  to the admins say when that key is missing from the list: see "App Links"
  in `docs/android-releases.md`.

### App languages

English is the default and is written in the code, where it has always
been. Tamil and Urdu are complete for the app's screens (`public/i18n/ta.js`,
`ur.js`); Urdu is also laid out right to left. The translations were drafted
without a native reader's review, so treat wording fixes as expected.

- **Every piece of text a reader sees goes through `t()`**
  (`frontend/src/i18n/index.js`):
  `t('Sign in')`, `t('Synced {time}.', { time })`,
  `tn(count, '{n} day', '{n} days')`, and
  `tx('Read the {link} first.', { link: <a …>privacy policy</a> })` for a
  sentence with an element inside it, and `txn()` for one that also depends
  on a count. **Pass whole sentences**, never pieces
  joined with `+` or split around a `{value}`: another language puts the
  words in a different order.
- **The English text is the key.** `public/i18n/ta.js` maps it to Tamil.
  Text with no entry shows in English, so a new string never leaves a gap,
  and a word the reader typed themselves (a custom salah, a charity's name)
  passes through unchanged. Rewording the English orphans its translation
  until `ta.js` is updated.
- **Words that arrive as data** (the prayer names and salah values the
  server sends) are shown with `t(name)` and listed in
  `frontend/src/i18n/terms.js` so the checker knows them.
- **`npm run i18n`** (in `frontend/`) lists what is not translated yet and
  translations no longer used. The build prints the one-line summary and
  fails only if a language file is broken or a translation dropped a
  `{placeholder}`.
- **Never name a local variable `t`** (or `tn`, `tx`) in a file that imports
  them. Inside such a function `t('Save')` calls the variable, and the screen
  crashes with "t is not a function" when that line runs. This took down
  Salah Timings and the surah reader once. The build now refuses it
  (`frontend/scripts/check-i18n-names.cjs`).
- **How the language is loaded.** The choice is kept on the device
  (`localStorage['hasanath-lang']`). A small script in `index.html` reads it
  and loads `/i18n/<code>.js` before the app, so `t()` has its answer even
  for label lists at the top of a file. Changing the language reloads the
  app. If the file cannot be fetched the app opens in English. The service
  worker keeps `/i18n/` for offline starts.
- **Dates** use `locale('en-GB')` and the like: in English the caller's own
  form, otherwise the language's (`ta-IN`). `dayLabel(key, english)` does the
  same for a day the server has already written out in English.
- **Fonts.** None of the app fonts has Tamil or Urdu letters.
  `html[lang="ta"]` adds Mukta Malar after the reader's chosen font, and
  `html[lang="ur"]` adds Noto Naskh Arabic, the face already used for Urdu
  duas (end of `public/css/styles.css`).
- **Right to left.** `i18n/index.js` marks the page with the language that
  actually loaded (`lang`, and `dir="rtl"` for Urdu), never the one merely
  asked for: an English app laid out right to left would be unreadable.
  Most of the layout follows `dir` by itself. What does not is fixed with
  rules under `html[dir="rtl"]` in the "Right to left" section at the end of
  `styles.css`, which cannot affect a left-to-right reader. **Arrows and
  chevrons** that mean a direction of travel are written
  `{dirIcon('arrow_back')}`, which returns the mirrored icon in Urdu. Text
  that is content rather than interface (a Qur'an translation, a post, a
  name) takes its direction from its own letters (`unicode-bidi: plaintext`
  in that section), clock times and the sky keep left-to-right order.
- **Not translated on purpose:** the name "Hasanath" and its tagline
  "Pray · Track · Grow" (the brand), the landing page, the legal pages, the
  admin screens, and the descriptions meant for search engines.
- **Settings > Language** is listed for everyone (`LANGUAGE_LISTED` in
  `frontend/src/services/settingsSections.js`), and the landing page says the
  app is in English, Tamil and Urdu.
- Still in English whatever the language: text the **server** writes
  (Telegram and in-app notification messages, some error messages), the
  Android app's own notifications, names that are data (surah names,
  calculation methods, places), and content in its own language (a Qur'an
  translation, duas, posts).

### The first sign-in: welcome, tour, and the translation that follows the language

- **Welcome** (`frontend/src/components/Welcome.jsx`). The first time
  someone opens the app they are taken through a short setup, one question a
  page, each saved as it is answered: the language, their name (accounts
  only), where they pray, how Asr is worked out and the calculation method,
  whether they are a brother or a sister (it may be left unanswered; see
  "Salah: the values, Qaza and excused days"), the Arabic script, the
  translations, the text size and theme, what the
  phone may remind them about (Android app only), and a last page of places
  to begin. The language is the first page, with each language in its own
  words, and a tap switches the app at once, so the rest is in a language the
  reader can read. Once per account, on whichever device: the server keeps
  `User.welcomedAt` (`POST /api/account/welcomed`) and sends
  `session.welcome` with the start-up answer. Accounts made before this
  exists have no `welcomedAt`, so they see it once too. A guest gets it once
  per device (`localStorage['hasanath-guest-welcomed']`), without the name;
  signing up on that device afterwards asks only for the name. "Skip" ends it
  for good. Choosing a language reloads the app, so the step reached is kept
  on the device (`localStorage['hasanath-welcome']`) and the setup carries on
  from there. Settings > App tour opens the six cards on what the app has.
- **The calculation method is chosen with the first place.** Most readers
  have never heard of one, and expect the times to agree with their masjid.
  When the setup saves a reader's first place it asks for the method usually
  followed there (`regionalMethod: true` on `POST /api/settings`;
  `regionalMethod()` in `api/services/prayerTimes.js`, by the place's time
  zone: Karachi for India, Pakistan, Bangladesh and Afghanistan, ISNA for the
  United States and Canada, Umm Al-Qura for Saudi Arabia, and the countries
  that have a method of their own). It is never put over a method the reader
  chose, nor over a place they already had; a country that is not listed
  keeps the default. The Asr page names the method, says when it is the
  usual one there (`suggestedMethod` on `GET /api/salah-timings`) and opens
  the list. Only the setup asks for this; the other places a location is
  chosen leave the method alone.
- **The translations page** shows the reader's translations and the other app
  languages' as cards, each with its first ayah as a sample, and a row that
  opens every language (`TranslationSheet.jsx`: the languages, then one
  language's translations; the languages' own names are in
  `services/editionLanguages.js`, shared with Settings > Quran). At least one
  stays ticked, and the one shown first stays first unless it is unticked.
  Once a reader has chosen there, going back to the language page no longer
  puts that language's default over the choice
  (`localStorage['hasanath-welcome-translations']`, cleared when the setup
  ends).
- **When the tour's facts change, change the cards.** They name tabs, icons
  and Settings sections ("the clock at the top", "under More", "Settings >
  Downloads"). Move one of those and the card is wrong.
- **In the Android app** the "keep a backup?" question (`StoragePrompt.jsx`)
  waits until the welcome is over, and so do the app's questions about the
  phone (`PhonePrompts.jsx`; see "Questions about the phone" in
  `docs/android-releases.md`).
- **The translation follows the app language**
  (`api/services/languageEditions.js`, `POST /api/quran/translation-language`,
  `frontend/src/services/readingLanguage.js`): English is Abdullah Yusuf Ali,
  Tamil is Abdulhameed Baqavi, Urdu is Fateh Muhammad Jalandhry. From
  Settings > Language the language's edition is added if missing and made
  primary; nothing is removed. From the welcome, a reader who has never
  changed their editions is left with just that one. A language chosen
  without a connection has its translation matched at the next start with
  one. To offer a different edition for a language, change the one line in
  `languageEditions.js`; the value must be exactly `id:Language:Author` as the
  editions list names it.
- **Admin > Users, "Uses".** Every request says whether it comes from the
  Android app or a browser (`X-Hasanath-Client`, set in `services/api.js` from
  the object the app adds to the page). The start-up request records it as
  `User.lastSeenAndroidAt` / `lastSeenWebAt`, at most every five minutes. It
  is recorded from the day it was added, so an account not opened since shows
  a dash. It is the app's own word, good for a list, not for deciding
  anything.

### Without a connection

Four things together let the app open and be read with no network. Each one
covers a different part, and a screen needs all the parts it uses.

| What | Kept by | Covers |
|---|---|---|
| The app itself (page, script, styles, fonts, language files) | The service worker, `public/sw.js` | The app starting at all |
| Who is signed in, theme, accent, fonts, menus | A copy of the start-up answer in `localStorage` (`App.jsx`) | The app starting as the same reader, looking the same |
| The Qur'an, hadith and recitations | Settings > Downloads (`frontend/src/services/offline/`); the Android app carries the Qur'an | Reading and listening |
| Everything else a screen reads | The last answer the server gave, `frontend/src/services/offline/answers.js` | Salah Timings, the Islamic calendar, Settings, the ayah of the day, "Continue Reading", and any other screen that has been opened |

The last row works like this. Every answer to a read (a `GET`) is kept on the
device as it arrives. When the server cannot be reached, or says nothing for
eight seconds, the kept answer is shown instead, and a line above the page says
so and when it was saved (`OfflineNotice.jsx`). When the connection returns the
line offers a refresh.

- **Whose it is.** The answers are filed under the signed-in account and
  thrown away when a different account signs in or the reader signs out.
- **What is never kept.** Who is signed in, admin screens, the phone's sync,
  searches, the random ayah and polled counts (`NEVER` in `answers.js`).
- **Prayer times stay right through the day.** The server says which prayer is
  on "now" as of the moment it answered. A kept answer has that worked out
  again from its times and the device's clock (`reclock()`), the same way
  `api/services/prayerTimes.js` does it. If the server's rule changes, change
  both.
- **The week ahead.** In the Android app and the installed web app, once a
  day, the Qur'an page, the calendar, the settings and the prayer times for
  today and the next seven days are read quietly so they are there later
  (`offline/ahead.js`). After the first run that is one or two requests a day.
  A browser tab asks for nothing extra.
- **A settings save** drops the kept prayer times and calendar, because the
  place, the method or the Hijri adjustment may have changed, and keeps the
  week again.
- **Changes made without a connection** go one of three ways:

  | The change | Offline |
  |---|---|
  | Where the reader stopped in a surah (and opening one), favourite ayahs, hadith and dua bookmarks, the recitation's position and reciter | Kept on the device, shown at once, and sent in order when the connection returns (`offline/outbox.js`) |
  | Salah, challenges, charity, stats | Work in the Android app, where the phone holds this data and runs the server's own rules (see "Data kept on the phone"), and for a guest anywhere, whose data is on the device (see "Without an account"). For an account in a browser they fail with a message |
  | Posts, friends, settings, account, sign-in, Telegram | Need the server |

  A change may join the first row only if the page does not need anything
  back from the server that the device cannot work out (a streak, a total, a
  new record's id), and sending it late cannot surprise anybody. Each rule in
  `outbox.js` says how the kept answers change meanwhile, so the screens show
  it. A toggle tapped twice while waiting cancels itself. Before a page reads
  from the server, whatever is waiting is sent first, so the answer includes
  it. The waiting list belongs to one account and is dropped, unsent, when a
  different one signs in.
- **A screen never opened** has nothing kept, apart from the four the week
  ahead covers.

When adding an icon, remember the icon font is a reduced set: a name missing
from `scripts/icon-names.txt` is painted as a word.

### Data kept on the phone (Settings > Storage and sync)

In the Android app (1.10 and later) a signed-in reader's **private modules**
live on the phone: the salah log and its customisation, personal challenges,
charity, stats and dua bookmarks. That is what lets them work without a
connection. Everything shared (friends, friends' challenges, posts,
notifications) and every other setting stays on the server.

- **It is not a setting.** The first time an account is used on a phone the
  app takes one copy of the account's private data (one request, so it needs a
  connection once) and from then on answers those requests itself. Until the
  copy is made the server answers, as it always did; a private request made in
  that moment waits for the copy. If it cannot be made it is tried again every
  minute and when the network returns, and Settings > Storage and sync says
  so. It used to be a switch ("Keep my data on this phone", off by default);
  a copy made then keeps the sync choice its owner made, and if that choice
  was off its owner is asked the backup question once, like everybody else.
- **Cloud sync is the one switch, and it starts on.** A copy goes to the
  account two minutes after the last change (five at most after the first), or
  at once when the app goes to the background, and changes made on another
  device or on the website are brought in when the app is opened. It is also
  the backup.
- **The reader is asked once**, after the first copy, whether to keep a
  backup in their account (`components/StoragePrompt.jsx`): "Keep Cloud sync
  on" or "Turn Cloud sync off" for a new copy, "Turn Cloud sync on" or "Keep
  Cloud sync off" for an older copy that has it off. Tapping outside the
  question decides nothing, and it returns at the next start until answered.
  Turning it on needs a connection; if the phone and the account hold
  different data the Storage page then asks which to keep.
- **With Cloud sync off, nothing private is sent to the server and the phone
  holds the only copy.** Uninstalling the app, clearing its data or losing the
  phone loses it; the Storage page says so for as long as it is off.
- A browser, and an app older than 1.10, are unchanged for an account: the
  server answers.

### Without an account

The private modules do not need an account. A guest can log Salah (and add
prayers and values of their own), keep personal challenges including the
daily ayah challenge, track charity and Zakat, save duas and see their stats.
What needs an account is what is between people: friends, challenges with
friends, posts, and anything that must reach another device.

- **A guest's data is a copy like an account's, kept on the device only.** The
  same engine answers the same routes (`services/device/index.js`, the
  "Nobody signed in" part); the copy belongs to no account, is never sent
  anywhere, and has nothing to sync. In the Android app it is the file
  `guest` in the app's own storage (`PrivateStore.java`, so it needs no new
  app). In a browser it is `localStorage['hasanath-guest-data']`, which is
  the one case in which a browser runs the engine. The server still refuses
  private writes from a guest: it is never asked.
- **The guest is told once**, the first time anything is saved, that it is
  kept on this device and that signing in backs it up
  (`components/GuestDataPrompt.jsx`). Challenges, Charity and Stats end with
  a line saying the same (`components/GuestNote.jsx`). Uninstalling the app,
  clearing the browser's data or losing the device loses a guest's data, as
  it does for an account with Cloud sync off.
- **Signing in adds it to the account** and removes it from the device. An
  account that holds nothing takes it without a question (someone who used
  the app first and made an account after). An account that already holds
  something is asked first, because the device may have been somebody
  else's; "Not now" leaves the copy on the device, where it is shown again
  to whoever uses the app signed out, and offered again at the next sign-in.
- **Adding never changes what the account holds** (`merge` in
  `api/services/privateSnapshot.js`, which runs on both sides). Salah is
  merged day by day and prayer by prayer, by the prayer's name: the account's
  status stays, the guest's fills what the account left empty. Challenges and
  charities are added beside the account's own, by id, so a second attempt
  adds nothing; a second Zakat gives its donations to the first. An account
  with prayers or values of its own takes from the guest only the ones the
  guest's log was written with.
- **Where it is added.** Where the phone keeps the account's data, it is
  added to the phone's copy and syncs like any other change (it is listed in
  the journal as `{ merge }`, so it is added again if the cloud copy turns
  out to have moved on). Anywhere else the server adds it:
  `POST /api/device/guest` (`api/routes/privateSync.js`), which answers
  `needsAnswer` instead when the account holds something and the reader has
  not said yes.
- The older cookie store (`api/utils/guestStore.js`) still carries a guest's
  settings and reading position, and still merges at sign-in as it did. Its
  challenge and salah lists are no longer written by anything.

How it works:

- **One set of routes, run in two places.** The private routes live in
  `api/routes/privateData.js`. The server registers them on Express. The app
  bundles that file, with `api/services/userData.js`, `salah.js`, `stats.js`,
  `utils/challengeDays.js` and `models/User.js`, into
  `frontend/device-core/core.gen.js` (`frontend/scripts/build-device-core.cjs`,
  run by `npm run build` and `npm run dev`; not committed). Mongoose's browser
  build holds the account in memory, so ids, defaults and validation are the
  server's. **Change a private route or its logic in `api/` and the phone
  changes with the next deploy; there is no second copy to keep in step.**
- **What that asks of those files:** nothing in them may use the database, the
  session or a server-only package directly. What they need is handed in
  through `deps` (see the top of `privateData.js`), or stood in for by a file
  in `frontend/device-core/shims/`. If one starts to need something the phone
  does not have, **the frontend build fails** with a message naming it, and
  the previous deployment stays live. `npm run device-core` in `frontend/`
  builds the bundle and runs its self-test.
- **Where the data is.** One JSON file per account in the app's own storage
  (`PrivateStore.java`, reached through `HasanathAndroid.privateRead` /
  `privateWrite` / `privateDelete`). Each save is written to a new file,
  forced to the disk, and only then replaces the old one, which is kept as a
  fallback. `frontend/src/services/device/index.js` decides what is in it.
- **Which requests.** `services/api.js` hands `/challenges`, `/charity`,
  `/salah`, `/stats` and `/duas/bookmarks` to the phone once it has its copy.
  `/settings` still comes from the server, except its `salah` part.
- **The cloud copy.** `GET` and `PUT /api/device/snapshot`
  (`api/routes/privateSync.js`, `api/services/privateSnapshot.js`).
  `User.privateRev` counts changes to the private data; the save hook in
  `models/User.js` raises it whichever route made the change. The phone says
  which revision its copy started from. If the cloud has moved on, the upload
  is refused with the newer copy, and the phone re-applies its own unsent
  changes (it keeps a list while sync is on) on top of that and uploads
  again. If sync was off while both sides changed, there is no such list, and
  the reader is asked which copy to keep.
- **The website** always uses the server. A reader who has turned Cloud sync
  off sees, in a browser, the copy the account had when they turned it off.

Known limits:

- **Telegram** messages that the server sends at the moment of a change (the
  prayer-log message, the streak update) are not sent for changes made on the
  phone, because the server does not see them happen. Now that the phone
  always holds the data, that is every change made in the Android app.
  Scheduled messages read the cloud copy, which is current only with Cloud
  sync on.
- Android's own backup is off for this app (`android:allowBackup="false"`),
  so the file is not included in a phone's Google backup.
- A saved settings change raises `privateRev` too (settings are saved as a
  whole). The only cost is one extra download on a phone with sync on.
- Changes to the salah prayer and value lists name an entry by its position.
  If two devices rearrange those lists before either syncs, the later one is
  applied to the positions as the earlier one left them.
- The switch needs the account id in `/api/app/meta` (`session.id`) and the
  1.10 app. On an older app, or in a browser, the section is not shown.

## Salah: the values, Qaza and excused days

- **Six standard values**, fixed in `api/services/salah.js` (`LOCKED_OPTIONS`):
  In Jamath, On Time, Late, Qaza, Not Prayed, Excused. A person's own values
  come after them. `kindFor()` says what a logged value is (good, late, qaza,
  missed, excused, other, none) and everything that counts goes through it:
  the streak (`onTimeStreak`, `standing`), the Salah report
  (`api/services/stats.js`) and the tracker.
- **Qaza** is a prayer made up after its time: prayed, and not on time. It
  ends a run of days on time and keeps a run of days with all five prayed.
- **The prayers to make up** are not a list of their own. They are every
  "Not Prayed" among the five in the log (`buildSalahOwed`,
  `GET /api/salah/owed`, the page `/salah/qaza`). "Made up" writes "Qaza" for
  that prayer on that day with the ordinary `POST /api/salah`.
- **Excused** is a prayer that was not owed (the days a woman does not pray).
  No rate counts it either way. A day with all five excused is passed over
  by a streak: it neither breaks the run nor adds to it. A day with some
  excused and the rest on time is a day on time.
- **Brother or sister** is `settings.gender` ("male", "female" or empty),
  asked once in the setup and changed in Settings > Salah. It decides one
  thing: whether the pages offer "Excused" (a row that already holds it
  still shows it). The value itself is known for every account, because a
  phone's copy of the data is synced without that setting
  (`api/services/privateSnapshot.js`) and must still read such a day.
- **Excused prayers never leave the app.** The Telegram prayer summary sends
  them as prayers with no entry (`buildSalahLogMessage`), because that
  message may go to a chat other people read. The privacy policy names the
  setting and the excused days; keep the two in step.
- **Marking several days at once** is `POST /api/salah/bulk`
  (`userData.recordSalahBulk`): one value for the chosen prayers from one day
  to another, 92 days at most. It only fills prayers with no entry unless
  `fill` is false; with `fill` false and no value it clears them. Today's
  prayers whose time has not begun are skipped, as the single route refuses
  them. It does not send the Telegram summary.

## Things that are easy to get wrong

- **Styles**: edit `public/css/styles.css`. `frontend/src/styles/base.css` is
  generated from it on every build and will be overwritten.
- **Class names**: the build fails if a class used in a component is not in
  the stylesheet. It does not catch a new class that reuses an existing name,
  which silently restyles something else. Search the stylesheet before naming
  a new class.
- **Icons**: the Material Symbols font is a subset. An icon name that is not
  already used somewhere in the app will show as text instead of a picture.
- **Patches**: `git am file.patch` then `git push`. A patch file, a loose APK
  or an extracted source folder left in the repo folder is untracked; delete
  it so a later `git add .` does not commit it.
- **Environment variables**: a wrong name fails silently (the app simply does
  not see the value). After any change, redeploy.
- **Emails not sending**: look in Vercel > hasanath-api > Logs for a line
  starting with `email:`. It states the exact reason.

## Off switches

| To do this | Do this |
|---|---|
| Stop using the masjid directory | `MASJIDNEAR_API=off`, redeploy |
| Send email through Gmail again | `EMAIL_PROVIDER=gmail`, redeploy |
| Close signups | Admin > Limits: set a signup limit to 0 |
| Let one person in while signups are limited | Admin > Limits > Invitations: add their email |
| Stop an abusive account | Admin > Users: Suspend |
| Stop all posting | Admin > Limits: set a post limit to 0 |
| Stop Telegram reminders being triggered | `npm run qstash:schedule -- delete` |

## Open items

- Delete the old Atlas cluster in the US after the safety week, once a final
  backup file has been taken with `mongodump`.
- Tighten DMARC from `p=none` to `p=quarantine` once a few weeks of reports
  show the app's own email passing.
- Campaigns (fundraising) was designed but put on hold; see the discussion of
  how money would flow before starting it.
- Have the Privacy Policy and Terms of Use reviewed by someone qualified.
- After the first deploy with the general limits, do the
  `/api/admin/request-info` check described under Security.
- Start the weekly database backup.
- Vercel's free plan is for non-commercial use. If Hasanath ever earns money,
  move to a paid plan or another host first.
