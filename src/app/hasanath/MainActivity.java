package app.hasanath;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.SharedPreferences;
import android.app.AlertDialog;
import android.content.pm.verify.domain.DomainVerificationManager;
import android.content.pm.verify.domain.DomainVerificationUserState;
import android.provider.Settings;
import java.util.Map;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.content.Context;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.graphics.Typeface;
import android.content.res.ColorStateList;
import android.util.TypedValue;
import android.view.Gravity;
import android.widget.Toast;

/**
 * Hasanath for Android: a full-screen shell around the Hasanath web app.
 * Pages from the app's own hosts open inside; every other link (YouTube,
 * Telegram, mail...) opens in the app that normally handles it.
 */
public class MainActivity extends Activity {

    static final String START_URL = "https://hasanath.app/";
    static final String[] APP_HOSTS = {
        "hasanath.app", "www.hasanath.app",
        "hasanath.vercel.app", "salah-tracker-umi-apps.vercel.app", "hasanath-api.vercel.app"
    };
    // Earlier addresses of the site. They all redirect to hasanath.app now;
    // links to them are opened on the new address directly, so the app never
    // waits on a redirect and always uses the one set of cookies.
    static final String[] OLD_HOSTS = {
        "www.hasanath.app", "hasanath.vercel.app", "salah-tracker-umi-apps.vercel.app"
    };
    static final String API_HOST = "hasanath-api.vercel.app";
    static final String DEFAULT_BAR_COLOR = "#0f302c";
    // Accent ids and colours from Settings -> Theme. Must match the
    // --accent-fill-1 values in frontend/src/styles/base.css and the launch
    // themes in res/values*/styles.xml.
    static final String[] ACCENT_IDS =    {"green",   "blue",    "violet",  "gold",    "rose",    "ocean"};
    static final String[] ACCENT_COLORS = {"#0d9488", "#2563eb", "#7c3aed", "#b45309", "#be123c", "#0e7490"};
    static final int[] ACCENT_THEMES = {
        R.style.Theme_Hasanath, R.style.Theme_Hasanath_Blue, R.style.Theme_Hasanath_Violet,
        R.style.Theme_Hasanath_Gold, R.style.Theme_Hasanath_Rose, R.style.Theme_Hasanath_Ocean
    };
    /** True while the app is on screen; background alerts skip what the bell already shows. */
    static volatile boolean visible;

    static String savedAccentColor(android.content.Context c) {
        String id = c.getSharedPreferences("hasanath", MODE_PRIVATE).getString("accent", "green");
        return ACCENT_COLORS[accentIndex(id)];
    }

    /** The user's accent colour, remembered from their last session. */
    String SPLASH_COLOR = "#0d9488";

    static int accentIndex(String id) {
        for (int i = 0; i < ACCENT_IDS.length; i++) if (ACCENT_IDS[i].equals(id)) return i;
        return 0;
    }

    /**
     * Called by the page whenever the accent changes. Remembered so the next
     * launch opens straight in this colour; on Android 13+ the system splash
     * is switched too, so even the first frame matches.
     */
    void rememberAccent(String id) {
        int i = accentIndex(id);
        if (!ACCENT_IDS[i].equals(id)) return;   // unknown id: ignore
        SharedPreferences prefs = getSharedPreferences("hasanath", MODE_PRIVATE);
        if (id.equals(prefs.getString("accent", "green"))) return;
        prefs.edit().putString("accent", id).apply();
        if (Build.VERSION.SDK_INT >= 33) {
            try { getSplashScreen().setSplashScreenTheme(ACCENT_THEMES[i]); } catch (Exception e) { /* older OEM builds */ }
        }
    }
    static final int FILE_CHOOSER_REQUEST = 41;

    private WebView webView;
    private volatile boolean dhikrKeys;
    private String geoOrigin;
    private android.webkit.GeolocationPermissions.Callback geoCallback;
    private View splash;
    private long splashShownAt;
    private boolean splashHiding;
    private String pendingTop, pendingBottom;
    private FrameLayout root;
    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private ValueCallback<Uri[]> fileCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Start in the user's accent theme (window background and bars) before
        // anything is drawn.
        int accent = accentIndex(getSharedPreferences("hasanath", MODE_PRIVATE).getString("accent", "green"));
        SPLASH_COLOR = ACCENT_COLORS[accent];
        setTheme(ACCENT_THEMES[accent]);
        super.onCreate(savedInstanceState);
        Window w = getWindow();
        w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        // Until the page reports its own header/footer colours (see BAR_SYNC_JS).
        applyBarColors(SPLASH_COLOR, SPLASH_COLOR);

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#f8fafc"));
        webView = new WebView(this);
        root.addView(webView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
        setUpEdgeToEdge();
        showSplash();

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportMultipleWindows(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setGeolocationEnabled(true);
        s.setUserAgentString(s.getUserAgentString() + " HasanathAndroid/1.0");

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new Bridge(), "HasanathAndroid");
        webView.setWebViewClient(new AppClient());
        webView.setWebChromeClient(new AppChrome());

        // Lock-screen / notification controls -> the web player.
        MediaService.listener = new MediaService.Listener() {
            @Override public void onMediaAction(final String action, final long valueMs) {
                runOnUiThread(new Runnable() { public void run() {
                    if (webView == null) return;
                    webView.evaluateJavascript("(window.__hsMediaAction||window.__hasanathMedia||function(){})('"
                        + action + "'," + valueMs + ")", null);
                }});
            }
        };

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            String openPath = getIntent() != null ? getIntent().getStringExtra(Notifier.EXTRA_OPEN) : null;
            Uri data = getIntent() != null ? toAppUri(getIntent().getData()) : null;
            if (openPath != null && openPath.startsWith("/")) webView.loadUrl(Net.origin() + openPath);
            else webView.loadUrl(data != null && isAppHost(data) ? data.toString() : START_URL);
        }
    }

    /**
     * Links on the site's earlier addresses, and older share links on the API
     * host, only redirect to the app. Rewrite them straight to the app's own
     * address (skipping the redirect); genuine /api calls are left alone.
     */
    static Uri toAppUri(Uri uri) {
        if (uri == null || uri.getHost() == null) return uri;
        boolean old = false;
        for (String h : OLD_HOSTS) if (h.equalsIgnoreCase(uri.getHost())) old = true;
        if (!old) {
            if (!API_HOST.equalsIgnoreCase(uri.getHost())) return uri;
            String path = uri.getPath() == null ? "" : uri.getPath();
            if (path.startsWith("/api")) return uri;
        }
        Uri start = Uri.parse(START_URL);
        return uri.buildUpon().authority(start.getAuthority()).build();
    }

    static boolean isAppHost(Uri uri) {
        if (uri == null || uri.getHost() == null) return false;
        if (!"https".equals(uri.getScheme())) return false;
        for (String h : APP_HOSTS) if (h.equalsIgnoreCase(uri.getHost())) return true;
        return false;
    }

    void openExternally(Uri uri) {
        try {
            Intent i;
            if ("intent".equals(uri.getScheme())) {
                i = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME);
                i.addCategory(Intent.CATEGORY_BROWSABLE);
                i.setComponent(null);
                i.setSelector(null);
            } else {
                i = new Intent(Intent.ACTION_VIEW, uri);
            }
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No app found to open this link", Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Toast.makeText(this, "Could not open this link", Toast.LENGTH_SHORT).show();
        }
    }

    class AppClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            Uri uri = Uri.parse(url);
            Uri app = toAppUri(uri);
            if (app != uri) { view.loadUrl(app.toString()); return true; }
            if (isAppHost(uri)) return false;
            openExternally(uri);
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
            // A fresh page never inherits eyes-closed mode from the one before it.
            dhikrKeys = false;
            loadFailed = false;
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            pollReady();
        }

        @Override
        public void onPageCommitVisible(WebView view, String url) {
            // The new page's first frame: give it the bar heights before it is
            // seen, so the header never starts under the status bar.
            pushPageInsets();
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            // This also runs after a failed load, so only a load that did not
            // fail clears the count; otherwise an offline phone with nothing
            // stored would retry for ever.
            if (!loadFailed && url != null && url.startsWith("http")) loadRetries = 0;
            // The web app prefers navigator.share; WebView has none, so route it
            // to Android's share sheet.
            view.evaluateJavascript(
                "if(window.HasanathAndroid&&!navigator.share){navigator.share=function(d){d=d||{};"
              + "HasanathAndroid.share(d.title||'',d.url||d.text||location.href);return Promise.resolve();};}",
                null);
            pushPageInsets();
            view.evaluateJavascript(BAR_SYNC_JS, null);
            view.evaluateJavascript(MEDIA_JS, null);
            view.evaluateJavascript(pullRefreshJs(), null);
            CookieManager.getInstance().flush();
            saveSessionCookie();
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
            if (req.isForMainFrame()) {
                // The first load after a cold start can fail where an
                // immediate second one succeeds (the stored copy of the app is
                // served by a worker that may not have woken yet). So the app
                // tries again by itself, behind the opening screen, before it
                // ever shows this message.
                final String failed = req.getUrl() == null ? START_URL : req.getUrl().toString();
                loadFailed = true;
                // Only while the opening screen is still up: later in a
                // session the message is shown at once.
                if (splash != null && !splashHiding && loadRetries < 2 && failed.startsWith("http")) {
                    loadRetries++;
                    view.postDelayed(new Runnable() { public void run() {
                        if (webView != null) webView.loadUrl(failed);
                    }}, 450L * loadRetries);
                    return;
                }
                hideSplash();
                view.loadDataWithBaseURL(null,
                    "<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'>"
                  + "<body style='font-family:sans-serif;display:flex;align-items:center;justify-content:center;"
                  + "min-height:100vh;margin:0;background:#f8fafc;color:#334155;text-align:center'><div>"
                  + "<h2 style='color:#0d9488'>Can't reach Hasanath</h2>"
                  + "<p>Check your internet connection, then try again.</p>"
                  + "<button onclick='HasanathAndroid.retry()' style='background:#0d9488;color:#fff;border:0;"
                  + "border-radius:8px;padding:12px 24px;font-size:16px'>Try again</button></div></body>",
                    "text/html", "utf-8", null);
            }
        }
    }

    class AppChrome extends WebChromeClient {
        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            if (customView != null) { callback.onCustomViewHidden(); return; }
            customView = view;
            customViewCallback = callback;
            root.addView(view, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            webView.setVisibility(View.GONE);
            getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
              | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
            if (EDGE_TO_EDGE) root.requestApplyInsets();
        }

        @Override
        public void onHideCustomView() {
            if (customView == null) return;
            root.removeView(customView);
            customView = null;
            webView.setVisibility(View.VISIBLE);
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
            if (EDGE_TO_EDGE) root.requestApplyInsets();
            webView.evaluateJavascript("window.__hsSync&&window.__hsSync()", null);
            if (customViewCallback != null) customViewCallback.onCustomViewHidden();
            customViewCallback = null;
        }

        // "Use my current location": the page asks the WebView, the WebView asks
        // here, and Android's own permission prompt is shown the first time.
        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, android.webkit.GeolocationPermissions.Callback callback) {
            if (!isAppHost(Uri.parse(origin))) { callback.invoke(origin, false, false); return; }
            if (checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                    || checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                callback.invoke(origin, true, false);
                return;
            }
            geoOrigin = origin;
            geoCallback = callback;
            requestPermissions(new String[] { android.Manifest.permission.ACCESS_FINE_LOCATION,
                android.Manifest.permission.ACCESS_COARSE_LOCATION }, 21);
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                         FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            try {
                startActivityForResult(params.createIntent(), FILE_CHOOSER_REQUEST);
                return true;
            } catch (ActivityNotFoundException e) {
                fileCallback = null;
                return false;
            }
        }
    }

    class Bridge {
        @JavascriptInterface
        public void share(final String title, final String url) {
            runOnUiThread(new Runnable() { public void run() {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_SUBJECT, title);
                send.putExtra(Intent.EXTRA_TEXT, url);
                startActivity(Intent.createChooser(send, "Share"));
            }});
        }

        /**
         * Share a picture made in the page (an ayah), with a message beside it
         * (its title and link). `base64` is the PNG's bytes.
         */
        @JavascriptInterface
        public void shareImage(final String base64, final String name, final String title, final String text) {
            final byte[] bytes;
            try {
                bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
            } catch (IllegalArgumentException e) {
                return;
            }
            runOnUiThread(new Runnable() { public void run() {
                try {
                    Uri uri = SharedFiles.save(MainActivity.this, name, bytes);
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType("image/png");
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    send.putExtra(Intent.EXTRA_SUBJECT, title);
                    send.putExtra(Intent.EXTRA_TEXT, text);
                    send.setClipData(android.content.ClipData.newRawUri(name, uri));
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    Intent chooser = Intent.createChooser(send, "Share");
                    chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(chooser);
                } catch (Exception e) {
                    // Nothing to share with, or no room to write: the page's
                    // button simply does nothing more.
                }
            }});
        }

        @JavascriptInterface
        public void media(final String json) {
            runOnUiThread(new Runnable() { public void run() {
                if (json != null && json.contains("\"playing\"")) askNotificationPermissionOnce();
                MediaService.update(MainActivity.this, json);
            }});
        }

        @JavascriptInterface
        public void bars(final String top, final String bottom) {
            runOnUiThread(new Runnable() { public void run() {
                if (splash != null) { pendingTop = top; pendingBottom = bottom; return; }
                if (customView == null) applyBarColors(top, bottom);
            }});
        }

        /**
         * Opens an https address in the phone's browser, never in this app.
         * For Google sign-in, which Google does not allow inside a WebView;
         * hasanath.app links would otherwise come straight back here.
         */
        @JavascriptInterface
        public void openInBrowser(final String url) {
            runOnUiThread(new Runnable() { public void run() {
                Uri uri = Uri.parse(url == null ? "" : url);
                if (!"https".equals(uri.getScheme()) || !isAppHost(uri)) return;
                Intent i = new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE);
                // Resolve through an address no app claims, so the phone picks
                // its browser; the browser then opens the real address.
                i.setSelector(new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com/"))
                    .addCategory(Intent.CATEGORY_BROWSABLE));
                try {
                    startActivity(i);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "No browser found to sign in with Google", Toast.LENGTH_LONG).show();
                }
            }});
        }

        /** HasanathAndroid.checkForUpdates(): Google Play delivers updates, so
         *  this opens the app's page in the Play Store. */
        @JavascriptInterface
        public void checkForUpdates() {
            runOnUiThread(new Runnable() { public void run() { openStorePage(); }});
        }

        /**
         * The Qur'an that ships inside the app (assets/quran/): "quran" for
         * the surah list and Arabic text, or a translation id. Returns the
         * file's JSON, or "" if this build does not carry it. The web app
         * copies it into its offline store on first launch, so the reader
         * works at once and without a connection.
         */
        @JavascriptInterface
        public String bundledQuran(String name) {
            if (name == null || !name.matches("[a-z0-9-]{1,40}")) return "";
            try {
                java.io.InputStream in = getAssets().open("quran/" + name + ".json");
                try {
                    java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream(1 << 20);
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    return out.toString("UTF-8");
                } finally {
                    in.close();
                }
            } catch (Throwable t) {
                return "";
            }
        }

        /** e.g. to show "App version 2.0" in Settings */
        @JavascriptInterface
        public String appVersion() { return versionName(MainActivity.this); }

        /**
         * Which key this copy of the app is signed with, and the app's
         * version, as JSON (see SigningKeys); "" if the phone does not say.
         * The page passes it to the server, so the admin page can warn when
         * Google Play signs with a key the site does not list, which is when
         * Hasanath links stop opening here.
         */
        @JavascriptInterface
        public String signingKeys() { return SigningKeys.describe(MainActivity.this); }

        /**
         * This build can hand the page several files from one visit to the
         * picker (see pickedFiles). Earlier builds could not, so the page
         * asks before offering a field that takes several.
         */
        @JavascriptInterface
        public String canPickMany() { return "true"; }

        /**
         * Whether the phone itself is in dark mode: "true" or "false". For the
         * "System" theme. The page cannot see this for itself: this window is
         * a light one, and that is what the WebView reports as the colour
         * scheme whatever the phone is set to.
         */
        @JavascriptInterface
        public String nightMode() {
            int mode = getResources().getConfiguration().uiMode
                    & android.content.res.Configuration.UI_MODE_NIGHT_MASK;
            return mode == android.content.res.Configuration.UI_MODE_NIGHT_YES ? "true" : "false";
        }

        // ---- Phone notifications (Settings -> Phone Notifications) ----

        @JavascriptInterface
        public String getNotificationSettings() {
            try {
                org.json.JSONObject out = new org.json.JSONObject();
                out.put("settings", Notifier.settings(MainActivity.this));
                out.put("permission", Notifier.permissionGranted(MainActivity.this));
                out.put("exactAlarms", PrayerReminders.exactAllowed(MainActivity.this));
                SharedPreferences p = getSharedPreferences("hasanath", MODE_PRIVATE);
                out.put("nextReminder", p.getString(PrayerReminders.PREF_NEXT, ""));
                out.put("needsLocation", p.getBoolean(PrayerReminders.PREF_NEEDS_LOCATION, false));
                return out.toString();
            } catch (Exception e) { return "{}"; }
        }

        @JavascriptInterface
        public void setNotificationSettings(String json) {
            try { Notifier.saveSettings(MainActivity.this, json); } catch (Exception ignored) { }
            final android.content.Context app = getApplicationContext();
            new Thread(new Runnable() { public void run() { PrayerReminders.schedule(app); }}).start();
        }

        @JavascriptInterface
        public void refreshPrayerReminders() {
            runOnUiThread(new Runnable() { public void run() {
                saveSessionCookie();
                // Give the save a moment to land before re-reading the timings.
                root.postDelayed(new Runnable() { public void run() {
                    PrayerReminders.refreshAsync(MainActivity.this);
                }}, 800);
            }});
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            runOnUiThread(new Runnable() { public void run() {
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                        != PackageManager.PERMISSION_GRANTED && !getSharedPreferences("hasanath", MODE_PRIVATE)
                        .getBoolean("notifyPermDeniedTwice", false)) {
                    requestPermissions(new String[] {"android.permission.POST_NOTIFICATIONS"}, 9);
                } else {
                    openNotificationSettings();
                }
            }});
        }

        @JavascriptInterface
        public void requestExactAlarms() {
            runOnUiThread(new Runnable() { public void run() { openExactAlarmSettings(); }});
        }

        @JavascriptInterface
        public void openSystemNotificationSettings() {
            runOnUiThread(new Runnable() { public void run() { openNotificationSettings(); }});
        }

        /**
         * The reader's answer to a question the app handed to the page
         * (askThroughPage): "notifications", "exactAlarms" or "links".
         */
        @JavascriptInterface
        public void promptAnswer(final String kind, final boolean yes) {
            runOnUiThread(new Runnable() { public void run() {
                if (!isFinishing()) promptAnswered(String.valueOf(kind), yes);
            }});
        }

        @JavascriptInterface
        public void testNotification() {
            runOnUiThread(new Runnable() { public void run() {
                if (!Notifier.permissionGranted(MainActivity.this)) {
                    Toast.makeText(MainActivity.this, "Turn on notifications for Hasanath first", Toast.LENGTH_LONG).show();
                    requestNotificationPermission();
                    return;
                }
                Notifier.post(MainActivity.this, 4999, Notifier.CH_PRAYER, "It's time for Asr",
                    "This is a test. Your prayer reminders will look like this.", "/salah", "Log prayer", "/salah");
            }});
        }

        // ---- Dhikr counter ----

        @JavascriptInterface
        public void vibrate(final String kind) { buzz(String.valueOf(kind)); }

        @JavascriptInterface
        public void dhikrKeys(final boolean on) { dhikrKeys = on; }

        @JavascriptInterface
        public void keepAwake(final boolean on) {
            runOnUiThread(new Runnable() { public void run() {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }});
        }

        @JavascriptInterface
        public void accent(final String id) {
            runOnUiThread(new Runnable() { public void run() { rememberAccent(String.valueOf(id)); }});
        }

        /**
         * The file behind "Keep my data on this phone" (see PrivateStore).
         * `name` is chosen by the web app, one per account. These answer at
         * once, on the calling thread: the web app must know a change is on
         * the disk before it tells the reader it is saved.
         */
        @JavascriptInterface
        public String privateRead(String name) {
            return PrivateStore.read(getApplicationContext(), name);
        }

        @JavascriptInterface
        public boolean privateWrite(String name, String text) {
            return PrivateStore.write(getApplicationContext(), name, text);
        }

        @JavascriptInterface
        public boolean privateDelete(String name) {
            return PrivateStore.delete(getApplicationContext(), name);
        }

        @JavascriptInterface
        public void retry() {
            runOnUiThread(new Runnable() { public void run() { loadRetries = 0; webView.loadUrl(START_URL); }});
        }
    }

    /**
     * Lock-screen / notification player, without help from the website.
     *
     * Android WebView has no Media Session API, so the page's audio is invisible
     * to the system. This finds the recitation's audio element the moment it
     * starts playing (by wrapping HTMLMediaElement.play), reads the surah and
     * reciter from the player bar, and reports every change to MediaService.
     * Notification buttons come back through __hsMediaAction: play/pause/seek
     * act on the element, previous/next press the player bar's own buttons.
     * If the web app ships its own bridge (window.__hasanathMedia), this steps
     * aside and forwards to it instead.
     */
    static final String MEDIA_JS =
        "(function(){if(window.__hsMedia)return;window.__hsMedia=1;var A=null,last='';"
      + "function q(s){return document.querySelector(s);}"
      + "function txt(s){var e=q(s);return e?e.textContent.replace(/\\s+/g,' ').trim():'';}"
      + "function btn(l){return q('[aria-label=\"'+l+'\"]');}"
      + "function st(){if(!A||!(A.currentSrc||A.getAttribute('src')))return{state:'none'};"
      + "var p=btn('Previous surah'),n=btn('Next surah'),d=isFinite(A.duration)?A.duration:0;"
      + "return{state:A.paused?'paused':'playing',"
      + "title:txt('.global-audio-bar .surah-title')||txt('.surah-title')||\"Qur'an recitation\","
      + "artist:txt('.global-audio-bar .reciter-name')||txt('.reciter-name'),"
      + "positionMs:Math.round(A.currentTime*1000),durationMs:Math.round(d*1000),"
      + "canPrev:!!p&&!p.disabled,canNext:!!n&&!n.disabled};}"
      + "function send(force){if(window.__hasanathMedia)return;var s=st();"
      + "var k=[s.state,s.title,s.artist,s.canPrev,s.canNext,s.durationMs].join('|');"
      + "if(force||k!==last){last=k;try{HasanathAndroid.media(JSON.stringify(s));}catch(e){}}}"
      + "function attach(el){if(A===el)return;A=el;"
      + "['play','playing','pause','seeked','loadedmetadata','durationchange','ended','emptied','ratechange']"
      + ".forEach(function(e){el.addEventListener(e,function(){send(true);});});}"
      + "var op=HTMLMediaElement.prototype.play;"
      + "HTMLMediaElement.prototype.play=function(){if(this.tagName!=='VIDEO')attach(this);return op.apply(this,arguments);};"
      + "window.__hsMediaAction=function(a,v){"
      + "if(window.__hasanathMedia){window.__hasanathMedia(a,v);return;}if(!A)return;"
      + "if(a==='play'){var r=A.play();if(r&&r.catch)r.catch(function(){});}"
      + "else if(a==='pause'||a==='stop')A.pause();"
      + "else if(a==='previoustrack'){var b=btn('Previous surah');if(b&&!b.disabled)b.click();}"
      + "else if(a==='nexttrack'){var c=btn('Next surah');if(c&&!c.disabled)c.click();}"
      + "else if(a==='seekto')A.currentTime=Math.max(0,v/1000);"
      + "else if(a==='seekforward')A.currentTime=Math.min(isFinite(A.duration)?A.duration:1e9,A.currentTime+10);"
      + "else if(a==='seekbackward')A.currentTime=Math.max(0,A.currentTime-10);};"
      + "setInterval(function(){if(A)send(false);},1000);})();";

    /**
     * "Open supported links" turns on by itself only once Android has verified
     * the domains (it fetches /.well-known/assetlinks.json from each). Android
     * gives apps no way to switch it on directly, so if it is still off, offer
     * to take the user to the toggle - once, and never again after it works.
     */
    /** Away for this long, the app starts again from the opening screen. */
    static final long IDLE_RESTART_MS = 20 * 60 * 1000L;
    /** When the app last went to the background (elapsedRealtime), or 0. */
    long leftAt;

    /** How many times the current page load has been retried by itself. */
    int loadRetries;
    boolean loadFailed;

    void checkLinkHandling() {
        if (Build.VERSION.SDK_INT < 31) return;
        try {
            DomainVerificationManager dvm = getSystemService(DomainVerificationManager.class);
            DomainVerificationUserState state = dvm.getDomainVerificationUserState(getPackageName());
            if (state == null) return;
            Map<String, Integer> hosts = state.getHostToStateMap();
            // Every address the app declares should be on: verified by
            // Android itself, or ticked by the reader. One that is neither
            // opens in the browser instead.
            boolean ok = state.isLinkHandlingAllowed();
            for (Integer value : hosts.values()) {
                if (value == null || value == DomainVerificationUserState.DOMAIN_STATE_NONE) ok = false;
            }
            if (ok) return;
            // Asked once per version of the app, not on every launch.
            final SharedPreferences prefs = getSharedPreferences("hasanath", MODE_PRIVATE);
            if (prefs.getInt("askedLinksVersion", -1) == appVersionCode()) return;
            askThroughPage(ASK_LINKS, new Runnable() { public void run() {
                prefs.edit().putInt("askedLinksVersion", appVersionCode()).apply();
                showOwnDialog("Open Hasanath links here?",
                    "Some Hasanath links still open in the browser. On the next screen, turn on \"Open supported links\" and tick every address under \"Supported web addresses\".",
                    "Turn on", new Runnable() { public void run() { openLinkSettings(); }});
            }});
        } catch (Exception e) {
            // Settings screens differ by manufacturer; never crash over this.
        }
    }

    int appVersionCode() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode; } catch (Exception e) { return 0; }
    }

    void openLinkSettings() {
        try {
            try {
                startActivity(new Intent(Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS,
                    Uri.parse("package:" + getPackageName())));
            } catch (Exception e) {
                startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getPackageName())));
            }
        } catch (Exception e) {
            // Settings screens differ by manufacturer; never crash over this.
        }
    }

    // ---- Questions about the phone, asked in the app's own dialog ----
    //
    // Android's own dialog cannot be made to look or read like the app: its
    // corners, its type and its language are the phone's. So the three things
    // the app asks about the phone (may it notify, may it remind exactly on
    // time, may it open Hasanath links) are handed to the page, which asks in
    // the app's dialog, in the reader's language, and gives the answer back
    // through HasanathAndroid.promptAnswer (frontend/src/components/
    // PhonePrompts.jsx). The page also knows when something else is already
    // asking, such as the first-time setup, and waits for it. A page that
    // cannot ask (an older copy of the site, or no page at all) leaves the
    // question to the dialog here, as before.
    //
    // A question counts as asked once it is answered, or once the dialog here
    // has been shown; one the page never got to is asked again next time.
    static final String ASK_NOTIFICATIONS = "notifications";
    static final String ASK_EXACT_ALARMS = "exactAlarms";
    static final String ASK_LINKS = "links";

    /** Hand a question to the page; `otherwise` runs if the page cannot ask it. */
    void askThroughPage(final String kind, final Runnable otherwise) {
        try {
            webView.evaluateJavascript(
                "(function(){try{return !!(window.__hsAsk&&window.__hsAsk('" + kind + "'))}catch(e){return false}})()",
                new ValueCallback<String>() { public void onReceiveValue(String v) {
                    if (!"true".equals(v) && !isFinishing()) otherwise.run();
                }});
        } catch (Exception e) {
            if (!isFinishing()) otherwise.run();
        }
    }

    /** The page's answer to a question it was handed. */
    void promptAnswered(String kind, boolean yes) {
        SharedPreferences prefs = getSharedPreferences("hasanath", MODE_PRIVATE);
        if (ASK_NOTIFICATIONS.equals(kind)) {
            prefs.edit().putBoolean("askedNotifyPerm", true).apply();
            if (yes) turnOnNotifications();
        } else if (ASK_EXACT_ALARMS.equals(kind)) {
            prefs.edit().putBoolean("askedExactAlarms", true).apply();
            if (yes) openExactAlarmSettings();
        } else if (ASK_LINKS.equals(kind)) {
            prefs.edit().putInt("askedLinksVersion", appVersionCode()).apply();
            if (yes) openLinkSettings();
        }
    }

    /**
     * Android's own dialog, for when the page cannot ask. It is given the
     * app's rounded card and accent colour, and buttons in sentence case; the
     * rest is the phone's.
     */
    void showOwnDialog(String title, String message, String yes, final Runnable onYes) {
        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle(title)
            .setMessage(message)
            .setPositiveButton(yes, new android.content.DialogInterface.OnClickListener() {
                public void onClick(android.content.DialogInterface d, int which) { onYes.run(); }
            })
            .setNegativeButton("Not now", null)
            .create();
        dialog.show();
        try {
            float density = getResources().getDisplayMetrics().density;
            android.graphics.drawable.GradientDrawable card = new android.graphics.drawable.GradientDrawable();
            card.setColor(0xFFFFFFFF);
            card.setCornerRadius(22 * density);
            int inset = Math.round(16 * density);
            dialog.getWindow().setBackgroundDrawable(
                new android.graphics.drawable.InsetDrawable(card, inset, inset, inset, inset));
            int accent = android.graphics.Color.parseColor(savedAccentColor(this));
            android.widget.Button positive = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
            android.widget.Button negative = dialog.getButton(AlertDialog.BUTTON_NEGATIVE);
            if (positive != null) { positive.setAllCaps(false); positive.setTextColor(accent); }
            if (negative != null) { negative.setAllCaps(false); negative.setTextColor(0xFF5B6B68); }
        } catch (Exception e) {
            // Still a dialog, in the phone's own look.
        }
    }

    /**
     * Paints the status bar and navigation bar with the colours actually on
     * screen at the very top and bottom of the page (the app header and the tab
     * bar), so they read as one surface instead of two strips. The header is
     * translucent glass, so its colour is composited over the page behind it.
     * Re-checked every second: cheap, and it follows theme changes and routes
     * without the web app needing to know about the Android shell.
     */
    static final String BAR_SYNC_JS =
        "(function(){if(window.__hsBars)return;window.__hsBars=1;"
      + "function rgb(s){var m=s&&s.match(/rgba?\\(([^)]+)\\)/);if(!m)return null;"
      + "var p=m[1].split(',').map(parseFloat);return{r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1};}"
      + "function base(){var e=[document.body,document.documentElement];for(var i=0;i<e.length;i++){"
      + "var c=e[i]&&rgb(getComputedStyle(e[i]).backgroundColor);if(c&&c.a>0)return c;}return{r:255,g:255,b:255,a:1};}"
      + "function at(y){var el=document.elementFromPoint(innerWidth/2,y),L=[];"
      + "while(el&&el!==document.documentElement){var c=rgb(getComputedStyle(el).backgroundColor);"
      + "if(c&&c.a>0){L.push(c);if(c.a>=1)break;}el=el.parentElement;}"
      + "var o=(L.length&&L[L.length-1].a>=1)?L.pop():base();o={r:o.r,g:o.g,b:o.b};"
      + "for(var i=L.length-1;i>=0;i--){var l=L[i];o.r=l.r*l.a+o.r*(1-l.a);o.g=l.g*l.a+o.g*(1-l.a);o.b=l.b*l.a+o.b*(1-l.a);}"
      + "function h(v){v=Math.round(Math.max(0,Math.min(255,v))).toString(16);return v.length<2?'0'+v:v;}"
      + "return'#'+h(o.r)+h(o.g)+h(o.b);}"
      + "var last='',lastAcc='';function sync(){try{var t=at(1),b=at(innerHeight-1),k=t+b;"
      + "if(k!==last){last=k;HasanathAndroid.bars(t,b);}"
      + "var acc=document.documentElement.getAttribute('data-accent')||'green';"
      + "if(acc!==lastAcc&&document.getElementById('root')&&document.getElementById('root').childElementCount){"
      + "lastAcc=acc;HasanathAndroid.accent(acc);}}catch(e){}}"
      + "window.__hsSync=function(){last='';sync();};"
      + "sync();setInterval(sync,1000);addEventListener('resize',sync);})();";

    void applyBarColors(String top, String bottom) {
        try {
            int t = Color.parseColor(top), b = Color.parseColor(bottom);
            Window w = getWindow();
            w.setStatusBarColor(t);
            w.setNavigationBarColor(b);
            if (root != null) root.setBackgroundColor(b);
            if (statusScrim != null) statusScrim.setBackgroundColor(t);
            if (Build.VERSION.SDK_INT >= 30 && w.getInsetsController() != null) {
                int light = (isLight(t) ? WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS : 0)
                          | (isLight(b) ? WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS : 0);
                w.getInsetsController().setSystemBarsAppearance(light,
                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
            }
            View decor = w.getDecorView();
            int flags = decor.getSystemUiVisibility();
            // Dark icons on a light bar, light icons on a dark one.
            if (isLight(t)) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            else flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= 26) {
                if (isLight(b)) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                else flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
            decor.setSystemUiVisibility(flags);
            if (Build.VERSION.SDK_INT >= 28) w.setNavigationBarDividerColor(b);
        } catch (Exception e) {
            // Unparseable colour from the page: keep the current bars.
        }
    }

    static String versionName(Context c) {
        try { return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName; }
        catch (Exception e) { return ""; }
    }

    /** The app's page in the Play Store app, or on the web if it is not installed. */
    void openStorePage() {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + getPackageName())));
        } catch (Exception e) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW,
                    Uri.parse("https://play.google.com/store/apps/details?id=" + getPackageName())));
            } catch (Exception ignored) {
                // No browser either: nothing to open.
            }
        }
    }

    // ---- Edge to edge (Android 15 and later) ---------------------------------
    //
    // An app that targets Android 15 or later is always drawn behind the status
    // bar and the navigation bar, and the system ignores the bar colours it
    // sets. So the page itself runs behind them: the WebView fills the screen,
    // and the bars' heights go to the page as --safe-top and --safe-bottom, so
    // the header and the tab bar extend behind the bars as one glass surface
    // (a separately painted strip never quite matched their blur).
    //
    // Two cases keep the WebView inside the bars instead: the keyboard, which
    // no longer resizes the window by itself, so the WebView ends above it;
    // and the wide (desktop) layout on a tablet, which has no phone header or
    // tab bar to run behind them, so the bars get a strip in the page's colour.
    // Older Android versions draw their own bars, coloured by applyBarColors().
    static final boolean EDGE_TO_EDGE = Build.VERSION.SDK_INT >= 35;
    // The page switches to its desktop layout above this width (styles.css).
    static final int DESKTOP_MIN_CSS_WIDTH = 1025;
    private View statusScrim;
    private float safeTopCss = 0, safeBottomCss = 0;

    void setUpEdgeToEdge() {
        if (!EDGE_TO_EDGE) return;
        statusScrim = new View(this);
        statusScrim.setBackgroundColor(Color.parseColor(SPLASH_COLOR));
        root.addView(statusScrim, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, Gravity.TOP));
        root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                android.graphics.Insets bars = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
                float density = getResources().getDisplayMetrics().density;
                int width = v.getWidth() > 0 ? v.getWidth() : getResources().getDisplayMetrics().widthPixels;
                boolean desktop = width / density >= DESKTOP_MIN_CSS_WIDTH;
                boolean keyboard = ime.bottom > bars.bottom;
                // A fullscreen video takes the whole screen, bars included.
                boolean fullscreen = customView != null;

                int top = fullscreen || !desktop ? 0 : bars.top;
                int bottom = fullscreen ? 0 : keyboard ? ime.bottom : desktop ? bars.bottom : 0;
                FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) webView.getLayoutParams();
                lp.setMargins(fullscreen ? 0 : bars.left, top, fullscreen ? 0 : bars.right, bottom);
                webView.setLayoutParams(lp);

                FrameLayout.LayoutParams sp = (FrameLayout.LayoutParams) statusScrim.getLayoutParams();
                sp.height = top;
                statusScrim.setLayoutParams(sp);
                statusScrim.bringToFront();

                setPageInsets(fullscreen || desktop ? 0 : bars.top / density,
                              fullscreen || desktop || keyboard ? 0 : bars.bottom / density);
                return insets;
            }
        });
        root.requestApplyInsets();
    }

    void setPageInsets(float topCss, float bottomCss) {
        safeTopCss = topCss;
        safeBottomCss = bottomCss;
        pushPageInsets();
    }

    /** Writes the bar heights into the page. Repeated on every page load. */
    void pushPageInsets() {
        if (!EDGE_TO_EDGE || webView == null) return;
        String js = "(function(s){if(!s)return;s.setProperty('--safe-top','" + Math.round(safeTopCss)
            + "px');s.setProperty('--safe-bottom','" + Math.round(safeBottomCss) + "px');})"
            + "(document.documentElement&&document.documentElement.style)";
        webView.evaluateJavascript(js, null);
    }

    static boolean isLight(int c) {
        double l = 0.2126 * Color.red(c) + 0.7152 * Color.green(c) + 0.0722 * Color.blue(c);
        return l > 160;
    }

    // ---- Launch screen -------------------------------------------------------
    //
    // Brand colour, the mosque mark and the name, shown from the first frame
    // until the web app has actually rendered (React has replaced its own boot
    // loader). On Android 12+ the system splash draws the same mark in the same
    // place, so the hand-over is seamless. A spinner only appears if loading
    // takes longer than a moment.

    void showSplash() {
        float dp = getResources().getDisplayMetrics().density;
        FrameLayout s = new FrameLayout(this);
        s.setBackgroundColor(Color.parseColor(SPLASH_COLOR));
        s.setClickable(true);   // swallow taps meant for the page underneath

        // The animated background. It is decoration: if a phone cannot draw
        // it, the plain colour underneath is the opening screen it had before.
        SplashBackdrop backdrop = null;
        try {
            backdrop = new SplashBackdrop(this);
            s.addView(backdrop, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        } catch (Throwable t) {
            backdrop = null;
        }
        final SplashBackdrop fBackdrop = backdrop;

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.splash_logo);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams((int) (240 * dp), (int) (240 * dp), Gravity.CENTER);
        s.addView(logo, lp);

        LinearLayout words = new LinearLayout(this);
        words.setOrientation(LinearLayout.VERTICAL);
        words.setGravity(Gravity.CENTER_HORIZONTAL);
        TextView name = new TextView(this);
        name.setText("Hasanath");
        name.setTextColor(Color.WHITE);
        name.setTextSize(TypedValue.COMPLEX_UNIT_SP, 30);
        name.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        name.setLetterSpacing(0.01f);
        TextView tag = new TextView(this);
        tag.setText("Pray · Track · Grow");
        tag.setTextColor(Color.argb(210, 255, 255, 255));
        tag.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        tag.setPadding(0, (int) (4 * dp), 0, 0);
        words.addView(name);
        words.addView(tag);
        FrameLayout.LayoutParams wp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        s.addView(words, wp);

        // Centre the logo + name as ONE group. The logo starts at the exact
        // centre (where Android 12+'s system splash leaves it) and glides up
        // into place as the name fades in underneath.
        // Bismillah near the foot of the screen, lit from right to left as it
        // is read (BismillahView). If that view cannot be made, a plain line
        // of text stands in for it.
        View bismillah;
        BismillahView reading = null;
        try {
            reading = new BismillahView(this);
            bismillah = reading;
        } catch (Throwable t) {
            TextView plain = new TextView(this);
            plain.setText(BismillahView.TEXT);
            plain.setTextColor(Color.WHITE);
            plain.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
            plain.setGravity(Gravity.CENTER);
            bismillah = plain;
        }
        bismillah.setAlpha(0f);
        FrameLayout.LayoutParams bp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        bp.bottomMargin = (int) (84 * dp);
        s.addView(bismillah, bp);
        final View fBismillah = bismillah;
        final BismillahView fReading = reading;

        final TextView fTag = tag;
        final ImageView fLogo = logo;
        final LinearLayout fWords = words;
        final float fdp = dp;
        words.post(new Runnable() { public void run() {
            float glyphH = 240 * fdp * 0.42f * 774f / 960f;   // visible mark inside the 240dp image
            float gap = 28 * fdp;
            float textH = fWords.getHeight();
            float total = glyphH + gap + textH;
            float logoY = -total / 2f + glyphH / 2f;
            float wordsY = total / 2f - textH / 2f;
            fWords.setTranslationY(wordsY + 14 * fdp);
            if (fBackdrop != null) fBackdrop.setFocusOffset(logoY);
            // The logo glides up with a small bounce; the name, then the
            // tagline, rise in after it.
            fLogo.animate().translationY(logoY).scaleX(1.06f).scaleY(1.06f).setDuration(520)
                .setInterpolator(new android.view.animation.OvershootInterpolator(1.4f)).start();
            fWords.animate().alpha(1f).translationY(wordsY).setDuration(460).setStartDelay(160)
                .setInterpolator(new android.view.animation.DecelerateInterpolator(1.8f)).start();
            fTag.setAlpha(0f);
            fTag.setTranslationY(6 * fdp);
            fTag.animate().alpha(1f).translationY(0f).setDuration(420).setStartDelay(380).start();
            fBismillah.animate().alpha(1f).setDuration(500).setStartDelay(450).start();
            if (fReading != null) fReading.start(SPLASH_READ_START, SPLASH_READ_MS);
        }});

        // Loading taking a while: the backdrop draws a thin moving line. On a
        // phone without the backdrop, the old spinner does the job.
        if (backdrop != null) {
            // Only once the Bismillah has been read and the page is still not ready.
            backdrop.showProgressAfter(SPLASH_MIN_MS + 300);
        } else {
            final ProgressBar spinner = new ProgressBar(this);
            spinner.setIndeterminateTintList(ColorStateList.valueOf(Color.argb(230, 255, 255, 255)));
            spinner.setVisibility(View.INVISIBLE);
            FrameLayout.LayoutParams sp = new FrameLayout.LayoutParams((int) (32 * dp), (int) (32 * dp),
                Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
            sp.bottomMargin = (int) (72 * dp);
            s.addView(spinner, sp);
            s.postDelayed(new Runnable() { public void run() {
                if (splash != null && !splashHiding) {
                    spinner.setAlpha(0f);
                    spinner.setVisibility(View.VISIBLE);
                    spinner.animate().alpha(1f).setDuration(250).start();
                }
            }}, 1100);
        }

        words.setAlpha(0f);

        root.addView(s, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        splash = s;
        splashHiding = false;   // the opening screen can be shown more than once
        splashShownAt = SystemClockNow();
        // Never leave someone staring at the splash if the page misbehaves.
        s.postDelayed(new Runnable() { public void run() { hideSplash(); }}, 12000);
    }

    // The opening screen's timing: the light starts across the Bismillah,
    // takes this long to cross, and the screen lifts a moment after.
    static final long SPLASH_READ_START = 800;
    static final long SPLASH_READ_MS = 2300;
    static final long SPLASH_MIN_MS = 3500;

    static long SystemClockNow() { return android.os.SystemClock.uptimeMillis(); }

    void pollReady() {
        if (splash == null || splashHiding) return;
        webView.evaluateJavascript(
            "(function(){var r=document.getElementById('root');"
          + "return !!r&&r.childElementCount>0&&!document.getElementById('boot-loader');})()",
            new ValueCallback<String>() { public void onReceiveValue(String v) {
                if ("true".equals(v)) hideSplash();
                else if (splash != null) root.postDelayed(new Runnable() { public void run() { pollReady(); }}, 150);
            }});
    }

    void hideSplash() {
        if (splash == null || splashHiding) return;
        splashHiding = true;
        // The opening stays until the Bismillah has been read through, even
        // when the page is ready sooner. The page loads behind it meanwhile,
        // so the app is already open when the opening lifts.
        long wait = Math.max(0, SPLASH_MIN_MS - (SystemClockNow() - splashShownAt));
        final View s = splash;
        s.postDelayed(new Runnable() { public void run() {
            s.animate().alpha(0f).setDuration(260).withEndAction(new Runnable() { public void run() {
                root.removeView(s);
                splash = null;
                if (pendingTop != null) applyBarColors(pendingTop, pendingBottom);
                else applyBarColors(DEFAULT_BAR_COLOR, DEFAULT_BAR_COLOR);
                webView.evaluateJavascript("window.__hsSync&&window.__hsSync()", null);
                saveSessionCookie();
                Notifier.ensureChannels(MainActivity.this);
                PrayerReminders.refreshAsync(MainActivity.this);
                NotificationPoller.schedule(MainActivity.this);
                final android.content.Context appCtx = getApplicationContext();
                new Thread(new Runnable() { public void run() { AyahReminder.sendIfDue(appCtx); }}).start();
                root.postDelayed(new Runnable() { public void run() {
                    if (!isFinishing()) offerNotificationsOnce();
                }}, 1200);
                root.postDelayed(new Runnable() { public void run() {
                    if (!isFinishing()) checkLinkHandling();
                }}, 6000);
            }}).start();
        }}, wait);
    }

    private boolean askedNotifications;

    /** Android 13+: needed for the playback controls to appear in the shade. */
    void askNotificationPermissionOnce() {
        if (askedNotifications || Build.VERSION.SDK_INT < 33) return;
        askedNotifications = true;
        if (checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] {"android.permission.POST_NOTIFICATIONS"}, 7);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQUEST && fileCallback != null) {
            fileCallback.onReceiveValue(pickedFiles(resultCode, data));
            fileCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        leftAt = 0;   // something specific is being opened; do not restart over it
        String openPath = intent.getStringExtra(Notifier.EXTRA_OPEN);
        if (openPath != null && openPath.startsWith("/")) { webView.loadUrl(Net.origin() + openPath); return; }
        Uri data = toAppUri(intent.getData());
        if (data != null && isAppHost(data)) webView.loadUrl(data.toString());
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        // Dhikr, eyes-closed mode: a volume key is one count, so the phone can be
        // held like a tasbih counter without finding the screen.
        if (dhikrKeys && (keyCode == KeyEvent.KEYCODE_VOLUME_UP || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            if (event.getRepeatCount() == 0) {
                webView.evaluateJavascript("window.__hasanathDhikr&&window.__hasanathDhikr()", null);
            }
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (customView != null) { new AppChrome().onHideCustomView(); return true; }
            if (webView.canGoBack()) { webView.goBack(); return true; }
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent event) {
        // Swallow the release too, so the volume slider never appears mid-dhikr.
        if (dhikrKeys && (keyCode == KeyEvent.KEYCODE_VOLUME_UP || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN)) return true;
        return super.onKeyUp(keyCode, event);
    }

    /** Haptics for the dhikr counter: "tick" per count, "milestone" at each 33, "done" at the target. */
    void buzz(String kind) {
        try {
            android.os.Vibrator v = (android.os.Vibrator) getSystemService(VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            if ("done".equals(kind)) {
                long[] p = {0, 240, 120, 240, 120, 460};
                if (Build.VERSION.SDK_INT >= 26) v.vibrate(android.os.VibrationEffect.createWaveform(p, -1)); else v.vibrate(p, -1);
            } else if ("milestone".equals(kind)) {
                long[] p = {0, 70, 80, 70};
                if (Build.VERSION.SDK_INT >= 26) v.vibrate(android.os.VibrationEffect.createWaveform(p, -1)); else v.vibrate(p, -1);
            } else if (Build.VERSION.SDK_INT >= 29) {
                // The phone's own crisp "click", the same one its keyboard uses.
                v.vibrate(android.os.VibrationEffect.createPredefined(android.os.VibrationEffect.EFFECT_CLICK));
            } else if (Build.VERSION.SDK_INT >= 26) {
                v.vibrate(android.os.VibrationEffect.createOneShot(18, android.os.VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                v.vibrate(18);
            }
        } catch (Exception e) {
            // No vibrator, or blocked by battery saver: counting carries on.
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        webView.saveState(out);
    }

    @Override
    protected void onResume() {
        super.onResume();
        visible = true;
        // Anything that arrived while the phone held the background check
        // back is shown now, instead of waiting for the next one.
        NotificationPoller.checkOnOpen(this);
        // Back after a long time away: start again from the opening screen.
        // The page left behind is stale by then (old prayer times, an old
        // feed), and reopening it showed its own loaders one after another
        // inside the app. Recitation playing in the background is left alone,
        // and so is a link or notification that is opening right now.
        long away = leftAt == 0 ? 0 : android.os.SystemClock.elapsedRealtime() - leftAt;
        leftAt = 0;
        if (away >= IDLE_RESTART_MS && splash == null && webView != null && !MediaService.playing) {
            showSplash();
            loadRetries = 0;
            webView.reload();
            return;
        }
        // Coming back from Android settings (exact alarms, notification
        // permission) or after a day away: re-plan reminders.
        if (splash == null) PrayerReminders.refreshAsync(this);
    }

    private String pullJs;

    /** res/raw/pull_refresh.js: drag down at the top of the page to reload. */
    String pullRefreshJs() {
        if (pullJs != null) return pullJs;
        try {
            java.io.InputStream in = getResources().openRawResource(R.raw.pull_refresh);
            java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[4096]; int n;
            while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
            in.close();
            pullJs = new String(b.toByteArray(), "UTF-8");
        } catch (Exception e) { pullJs = ""; }
        return pullJs;
    }

    /**
     * Android 12+ holds back reminders by several minutes unless the app may
     * set exact alarms, and Android 14 denies that by default for apps from
     * outside the Play Store. Ask once, in plain words, when reminders are on.
     */
    void offerExactAlarmsOnce() {
        if (Build.VERSION.SDK_INT < 31 || PrayerReminders.exactAllowed(this)) return;
        if (!Notifier.settings(this).optBoolean("prayer", true)) return;
        final SharedPreferences prefs = getSharedPreferences("hasanath", MODE_PRIVATE);
        if (prefs.getBoolean("askedExactAlarms", false)) return;
        askThroughPage(ASK_EXACT_ALARMS, new Runnable() { public void run() {
            prefs.edit().putBoolean("askedExactAlarms", true).apply();
            showOwnDialog("On-time reminders",
                "To remind you exactly at each prayer time, Hasanath needs the "
                    + "\"Alarms & reminders\" permission. Without it, reminders can arrive "
                    + "several minutes late.",
                "Allow", new Runnable() { public void run() { openExactAlarmSettings(); }});
        }});
    }

    void openExactAlarmSettings() {
        if (Build.VERSION.SDK_INT < 31) return;
        try {
            startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                Uri.parse("package:" + getPackageName())));
        } catch (Exception e) { openNotificationSettings(); }
    }

    void saveSessionCookie() {
        try {
            String cookie = CookieManager.getInstance().getCookie(Net.origin());
            getSharedPreferences("hasanath", MODE_PRIVATE).edit()
                .putString(Net.PREF_COOKIE, cookie == null ? "" : cookie).apply();
        } catch (Exception ignored) { }
    }

    void openNotificationSettings() {
        try {
            Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
            startActivity(i);
        } catch (Exception e) {
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getPackageName())));
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == 21) {
            boolean ok = false;
            for (int r : results) if (r == PackageManager.PERMISSION_GRANTED) ok = true;
            if (geoCallback != null) geoCallback.invoke(geoOrigin, ok, false);
            geoCallback = null;
            if (!ok) Toast.makeText(this, "Location is off for Hasanath. You can still search for your city.", Toast.LENGTH_LONG).show();
            return;
        }
        // Android stops showing its prompt after two refusals; from then on the
        // "Turn on" button goes straight to the app's notification settings.
        if (Build.VERSION.SDK_INT >= 33 && results.length > 0 && results[0] != PackageManager.PERMISSION_GRANTED
                && !shouldShowRequestPermissionRationale("android.permission.POST_NOTIFICATIONS")) {
            getSharedPreferences("hasanath", MODE_PRIVATE).edit().putBoolean("notifyPermDeniedTwice", true).apply();
        }
        webView.evaluateJavascript("document.dispatchEvent(new Event('visibilitychange'))", null);
        if (requestCode == 8 && results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            root.postDelayed(new Runnable() { public void run() {
                if (!isFinishing()) offerExactAlarmsOnce();
            }}, 600);
        }
    }

    /** First launch: explain, then ask Android for notification permission (13+). */
    void offerNotificationsOnce() {
        final SharedPreferences prefs = getSharedPreferences("hasanath", MODE_PRIVATE);
        if (prefs.getBoolean("askedNotifyPerm", false) || Notifier.permissionGranted(this)) {
            // Notifications already settled: the only thing left to ask is timing.
            offerExactAlarmsOnce();
            return;
        }
        if (Build.VERSION.SDK_INT < 33) {
            prefs.edit().putBoolean("askedNotifyPerm", true).apply();
            offerExactAlarmsOnce();
            return;
        }
        askThroughPage(ASK_NOTIFICATIONS, new Runnable() { public void run() {
            prefs.edit().putBoolean("askedNotifyPerm", true).apply();
            showOwnDialog("Prayer reminders",
                "Get a notification at each prayer time, plus friend requests and challenge "
                    + "invites. You can choose exactly which ones in Settings.",
                "Turn on", new Runnable() { public void run() { turnOnNotifications(); }});
        }});
    }

    /** Android's own permission prompt (13+); once answered, the timing is offered. */
    void turnOnNotifications() {
        if (Build.VERSION.SDK_INT < 33) return;
        askedNotifications = true;
        requestPermissions(new String[] {"android.permission.POST_NOTIFICATIONS"}, 8);
    }

    @Override
    protected void onPause() {
        super.onPause();
        visible = false;
        leftAt = android.os.SystemClock.elapsedRealtime();
        saveSessionCookie();
        CookieManager.getInstance().flush();
    }

    /**
     * What the file picker returned, for the page. Several files chosen at
     * once arrive as clip data, which FileChooserParams.parseResult does not
     * read: it answered "nothing chosen", so a field that allows several
     * pictures silently received none.
     */
    private static Uri[] pickedFiles(int resultCode, Intent data) {
        if (resultCode != RESULT_OK || data == null) return null;
        android.content.ClipData clip = data.getClipData();
        if (clip != null && clip.getItemCount() > 0) {
            Uri[] many = new Uri[clip.getItemCount()];
            for (int i = 0; i < many.length; i++) many[i] = clip.getItemAt(i).getUri();
            return many;
        }
        return WebChromeClient.FileChooserParams.parseResult(resultCode, data);
    }

    /**
     * The phone switched between light and dark while the app is open (uiMode
     * is in configChanges, so the activity is not rebuilt). Tell the page, so
     * the "System" theme follows at once.
     */
    @Override
    public void onConfigurationChanged(android.content.res.Configuration config) {
        super.onConfigurationChanged(config);
        if (webView != null) {
            webView.evaluateJavascript(
                    "window.dispatchEvent(new Event('hasanath:device-theme'))", null);
        }
    }

    @Override
    protected void onDestroy() {
        MediaService.listener = null;
        stopService(new Intent(this, MediaService.class));
        if (webView != null) webView.destroy();
        super.onDestroy();
    }
}
