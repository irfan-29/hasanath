# Releasing an Android update

From 1.1 (versionCode 2) Hasanath for Android is published on Google Play, and
Play delivers every update. The app has no updater of its own any more: Play
does not allow an app to install its own updates, or to hold the
REQUEST_INSTALL_PACKAGES permission for that.

Phones still on 1.0 (installed from the website) check
`https://hasanath.app/android/version.json` and are offered the website APK from there.
1.1 and later never read that file.

## Build

The project builds without Android Studio. Tools: `aapt2`, `javac` (JDK 17+),
`dalvik-exchange` (or `d8`), `zipalign`, `apksigner`, `jarsigner` and
[bundletool](https://github.com/google/bundletool/releases).

1. Raise `android:versionCode` (at least +1) and `versionName` in
   `AndroidManifest.xml`, and the same two numbers in `build.sh`.
2. Build:

   ```
   ANDROID_JAR=/path/to/android-36/android.jar \
   RES_JAR=/path/to/android-34/android.jar \
   bash build.sh
   ```

   The minimum is Android 7.0 (API 24): Play's automatic protection refuses
   bundles that allow anything older. `RES_JAR` is only needed when your `aapt2` is too old to read the API 36
   resource table (Ubuntu's is). The target SDK comes from
   `--target-sdk-version` in `build.sh`, not from this file. Google Play
   requires new apps and updates to target a recent API level (36 from 2026);
   raise it in both places when Play asks.
3. Sign the APK (for the website):

   ```
   apksigner sign --ks hasanath-release.jks --ks-key-alias hasanath \
     --out build/Hasanath-<version>.apk build/aligned.apk
   ```

4. Build the bundle (for Google Play):

   ```
   aapt2 link --proto-format -o build/proto.apk -I $RES_JAR \
     --manifest AndroidManifest.xml -A assets build/res/res.zip \
     --min-sdk-version 24 --target-sdk-version 36 \
     --version-code <code> --version-name <version>
   mkdir -p build/mod && cd build/mod && unzip -q ../proto.apk
   mkdir manifest dex && mv AndroidManifest.xml manifest/ && cp ../dex/classes.dex dex/
   zip -qr ../base.zip . && cd ../..
   java -jar bundletool.jar build-bundle --modules=build/base.zip \
     --output=build/Hasanath-<version>.aab
   jarsigner -keystore hasanath-release.jks -sigalg SHA256withRSA \
     -digestalg SHA-256 build/Hasanath-<version>.aab hasanath
   ```

   Always sign with the **same** key (`hasanath-release.jks`, certificate
   SHA-256 `07:CF:2A:43:…:6E:53`). It is the upload key for Play, and the key
   website installs were signed with.

## Publish

1. Play Console > Hasanath > Test and release > the track (closed testing
   first, production later) > Create new release > upload the `.aab`, write
   the release notes, roll out.
2. Optional, for people who do not use Play: copy the APK to
   `public/android/Hasanath-<version>.apk`, delete the old one, and update
   `ANDROID_APP` (version, size, href) at the top of
   `frontend/src/pages/LandingPage.jsx`. Point `version.json` at the same APK (versionCode, versionName, apkUrl, sha256):
   only 1.0 phones read it.
3. Commit and push.

Keep APK and AAB files out of the repo except the one in `public/android/`.

## The opening screen

`showSplash()` in `MainActivity.java` builds it: `SplashBackdrop` (pattern,
glow, rings, loading line) and `BismillahView` (the line lit from right to
left). Its timing is three constants beside `SystemClockNow()`:
`SPLASH_READ_START`, `SPLASH_READ_MS` and `SPLASH_MIN_MS`. The page loads
behind it; the screen lifts when the page is ready and `SPLASH_MIN_MS` has
passed, or after 12 s whatever happens.

The Bismillah is calligraphy, not typed text. It comes from the Bismillah
sign (U+FDFD) of Amiri Bold (SIL Open Font License), in which the "s" of
"Bism" is one long sweeping line. That line is about half the width of the
piece, so on a phone the words came out small; the app's copy has the sweep
shortened to a fifth of its length and nothing else changed. The sweep is a
shallow bowl, so it is made a fifth as deep as well as a fifth as long;
squeezed sideways only, it showed as a bend in the line. Because it is no
longer Amiri as published, the file is named "Hasanath Bismillah" inside.

```
python3 scripts/build-bismillah-font.py /path/to/Amiri-Bold.ttf
```

writes `assets/fonts/bismillah.ttf` (6 KB, that one sign). The length of the
sweep is `KEEP` at the top of the script. `BismillahView` turns the sign into
a shape a little over a third of the screen wide, centred, and lights it
from the right. If the
file cannot be read, the line is written out in the phone's own Arabic
lettering.

## Coming back after a long time away

`onPause` notes when the app left the screen. If `onResume` finds it was away
for `IDLE_RESTART_MS` (20 minutes) or more, it shows the opening screen again
and reloads the page, so the reader returns to a fresh app instead of a stale
page refilling itself with loaders. It does not do this while recitation is
playing, or when the app was brought back by a link or a notification.

## Prayer reminders

For each prayer the reader can be reminded before it, at its time and after
it, in any mix; "before" and "after" each have their own number of minutes.
The choices live on the phone (`Notifier.settings`): `before`, `at`, `after`,
`beforeMin`, `afterMin`. Versions before 1.8 kept a single `timing` value
(`at`, `before` or `both`); it is converted the first time the new settings
are read. `PrayerReminders.upcoming` turns the choices into alarms, up to
`MAX_ALARMS` ahead.

## Notifications from the app's list

`NotificationPoller` reads `/api/notifications` as the signed-in reader and
posts what is new and unread: friend requests, challenge invitations and
replies, new posts (on the "Friends & challenges" switch) and announcements.
Android runs it about every 15 minutes, each prayer alarm asks for one more
run, and from 1.2.0 (versionCode 12) every opening of the app runs one too (`checkOnOpen`, at
most once a minute), so what a sleeping phone held back is shown when the app
is opened. A check made while the app is on screen posts like any other; up
to 1.10 it dropped what it found. Which posts a reader is told about
(everyone, friends only, off) is an account choice the server applies when a
post is published, so the app has nothing to decide there.

## Questions about the phone

The app asks three things about the phone: may it send notifications
(Android 13 and later), may it set exact alarms so prayer reminders come on
the minute (Android 12 and later), and should Hasanath links open in the app.
Up to 1.2.3 each was an Android dialog, which cannot be given the app's look
or language, and the first of them came up over the first page of the
first-time setup.

From 1.2.4 (versionCode 16) the app hands the question to the page instead:
`askThroughPage(kind, otherwise)` in `MainActivity.java` calls
`window.__hsAsk(kind)` with `notifications`, `exactAlarms` or `links`. The
page (`frontend/src/services/phonePrompts.js`) answers `true` when it will
ask, and asks in the app's own dialog (`PhonePrompts.jsx`), one question at a
time, after the first-time setup and the backup question. The reader's answer
comes back through `HasanathAndroid.promptAnswer(kind, yes)`, and the app
does what "yes" means: Android's permission prompt, the "Alarms & reminders"
screen, or the "Open by default" screen.

- The first-time setup asks about notifications on a page of its own. When it
  ends, the waiting question is answered without being put again: "yes" if
  notifications were allowed there (so the app goes on to the exact alarms),
  "no" if the reader said not now. A reader who skips the setup before that
  page is asked once it closes.
- A question counts as asked once it is answered. One that was still waiting
  when the app was closed is asked again at the next start.
- A page that cannot ask (an older copy of the site, a browser error page)
  answers nothing, and the app shows Android's dialog as before
  (`showOwnDialog`), with the app's rounded card and accent colour.
- An app before 1.2.4 has no `promptAnswer`, so the page tells it `false` and
  it shows its own dialog.

The wording is in the page, in the three languages. The English is also in
`MainActivity.java` for the fallback: keep the two the same.

## App Links

Only hosts that serve `/.well-known/assetlinks.json` themselves are declared
(`hasanath.app`, and the API host for old share links). A host that merely
redirects cannot be verified and would appear switched off under "Supported
web addresses". `checkLinkHandling()` offers the system screen, once per app
version, if any declared address is still off (asked through the page from
1.2.4; see "Questions about the phone").

The site must also list the key the app is signed with. Google Play signs the
app with its own key, not the upload key, and can come to use a new one (an
"upgrade" in Play Console). The list is kept in two places that must match:
`public/.well-known/assetlinks.json` and `ANDROID_APP_LINKS` in `api/app.js`.
The build fails if they differ (`scripts/check-app-links.js`).

### The signing key, watched

When Play starts to sign with a key the site does not list, links open in the
browser and "Supported web addresses" is left switched off on every phone,
and nothing says why. So from 1.2.3 (versionCode 15) every copy of the app
says which key it is signed with: `HasanathAndroid.signingKeys()`
(`SigningKeys.java`), which the page sends about once a week
(`frontend/src/services/signingKey.js`) to `POST /api/app/signing-key`. Only
the key and the app's version are sent, with no cookie, and nothing about the
phone or the person is kept with them. (The route's rate limit counts by
network address for an hour, like the app's other limits.)

A key the site lists is only counted. A key it does not list is shown at the
top of Admin > Overview and emailed to the admins, once
(`api/services/signingKeys.js`). When that happens:

1. Open Play Console > Protected with Play > Play app signing, and compare
   the key in use there with the key reported.
2. The same key: add it to both lists, keep the older ones, and deploy. The
   warning clears by itself.
3. A different key: a changed copy of the app reported it. Press Ignore on
   the card.

A report is a hint, not proof, because anyone can send one. Never add a key
to the lists because it was reported; add it because Play Console shows it.

## The Qur'an inside the app

From 1.4 the app carries the Arabic Qur'an and the default translation
(Abdullah Yusuf Ali) in `assets/quran/`, about 2.4 MB of JSON that compresses
to roughly 600 KB in the APK. `build.sh` and the bundle step above pack the
folder with `-A assets`. On first launch the web app asks the shell for the
two files (`HasanathAndroid.bundledQuran(name)`) and copies them into its
offline store (`frontend/src/services/offline/auto.js`), so the reader works
at once with no download and no connection. Other translations a reader has
chosen are still downloaded in the background.

The files are committed. Regenerate them only if the default translation
changes or a source is corrected:

```
node scripts/build-android-quran.js
```
