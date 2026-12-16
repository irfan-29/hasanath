package app.hasanath;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Brings Hasanath's in-app notifications (friend requests, challenge invites,
 * new posts, announcements) to the phone's notification shade.
 *
 * Android runs this roughly every 15 minutes when there is a network (less
 * often in deep battery saving). It reads /api/notifications as the signed-in
 * user and posts anything new and unread. No server changes are involved: the
 * same list feeds the bell in the app.
 *
 * It also runs each time the app comes to the front (checkOnOpen). Phones
 * that put apps to sleep can hold the periodic check back for hours, so what
 * arrived meanwhile is shown the moment the app is opened. Until 1.2.0
 * (versionCode 12) a check
 * made while the app was on screen dropped what it found, on the grounds that
 * the bell showed it; a notification that arrived then was never shown on
 * the phone at all. Nothing unread is skipped any more.
 */
public class NotificationPoller extends JobService {

    static final int JOB_ID = 4242;
    static final int JOB_ONCE = 4243;
    static final String PREF_SEEN = "notifySeenAt";   // newest createdAt already handled (ISO)

    static void schedule(Context c) {
        JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        for (JobInfo j : js.getAllPendingJobs()) if (j.getId() == JOB_ID) return;
        JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(c, NotificationPoller.class))
            .setPeriodic(15 * 60 * 1000L)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPersisted(true)
            .build();
        try { js.schedule(job); } catch (Exception ignored) { }
    }

    /**
     * One extra check as soon as there is a network, on top of the periodic
     * one. Phones that put apps to sleep can hold the periodic job back for
     * hours; the prayer alarms still fire on time, so each of them asks for
     * this.
     */
    static void runSoon(Context c) {
        JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        JobInfo job = new JobInfo.Builder(JOB_ONCE, new ComponentName(c, NotificationPoller.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setOverrideDeadline(10 * 60 * 1000L)
            .build();
        try { js.schedule(job); } catch (Exception ignored) { }
    }

    /** An opening of the app asks at most this often: it is opened and left many times a day. */
    static final long OPEN_GAP_MS = 60 * 1000L;
    static volatile long openChecked;

    /**
     * The app has come to the front: show what the phone has not shown yet.
     * Off the main thread, and never more than once a minute.
     */
    static void checkOnOpen(Context c) {
        long now = android.os.SystemClock.elapsedRealtime();
        if (openChecked != 0 && now - openChecked < OPEN_GAP_MS) return;
        openChecked = now;
        final Context app = c.getApplicationContext();
        new Thread(new Runnable() { public void run() {
            try { check(app); } catch (Exception ignored) { }
        }}).start();
    }

    static String nowIso() {
        java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US);
        f.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
        return f.format(new java.util.Date());
    }

    @Override
    public boolean onStartJob(final JobParameters params) {
        final Context c = getApplicationContext();
        new Thread(new Runnable() { public void run() {
            try { check(c); } finally { jobFinished(params, false); }
        }}).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) { return true; }

    // One check at a time: the periodic job and an opening of the app can
    // meet, and both would post the same notifications.
    static synchronized void check(Context c) {
        // Keep prayer timings fresh too, at most twice a day.
        long refreshed = Notifier.prefs(c).getLong(PrayerReminders.PREF_REFRESHED, 0);
        if (System.currentTimeMillis() - refreshed > 12 * 60 * 60 * 1000L) PrayerReminders.refreshNow(c);
        AyahReminder.sendIfDue(c);

        JSONObject s = Notifier.settings(c);
        boolean social = s.optBoolean("social", true), announce = s.optBoolean("announcements", true);
        if (!social && !announce) return;

        JSONObject res = Net.getJson(c, "/api/notifications");
        if (res == null) return;                    // signed out or offline
        JSONArray items = res.optJSONArray("items");
        if (items == null) return;

        String seen = Notifier.prefs(c).getString(PREF_SEEN, "");
        boolean firstRun = seen.isEmpty();
        // On the first check the baseline is "now", so an account with no
        // notifications yet still gets its first real one.
        String newest = firstRun ? nowIso() : seen;

        for (int i = items.length() - 1; i >= 0; i--) {       // oldest first
            JSONObject n = items.optJSONObject(i);
            if (n == null) continue;
            String created = n.optString("createdAt", "");
            if (created.compareTo(newest) > 0) newest = created;
            // First run sets the baseline: nobody wants fifty old alerts at once.
            if (firstRun) continue;
            if (created.compareTo(seen) <= 0 || n.optBoolean("read", false)) continue;

            String type = n.optString("type", "");
            boolean isAnnouncement = "admin_announcement".equals(type);
            if (isAnnouncement ? !announce : !social) continue;

            String title = n.optString("title", "Hasanath");
            String body = n.optString("body", "");
            String link = n.optString("link", "/notifications");
            String action = null, actionPath = null;
            if ("friend_request".equals(type) || "challenge_invite".equals(type)) {
                action = "Open"; actionPath = "/notifications";
            }
            Notifier.post(c, 5000 + (n.optString("id", created).hashCode() & 0xfff),
                isAnnouncement ? Notifier.CH_ANNOUNCE : Notifier.CH_SOCIAL,
                title, body, link.isEmpty() ? "/notifications" : link, action, actionPath);
        }
        if (!newest.equals(seen)) Notifier.prefs(c).edit().putString(PREF_SEEN, newest).apply();
    }
}
