package app.hasanath;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Build;

import org.json.JSONObject;

/**
 * Phone notifications: channels, user preferences and posting.
 *
 * Three channels, so people can also tune each one in Android's own settings:
 *   prayer        - prayer-time reminders (high importance, makes a sound)
 *   social        - friend requests, challenge invites and replies
 *   announcements - messages from the Hasanath admin portal
 *   ayah          - the Ayah of the Day, once a day at a chosen time
 */
public class Notifier {

    static final String CH_PRAYER = "prayer";
    static final String CH_SOCIAL = "social";
    static final String CH_ANNOUNCE = "announcements";
    static final String CH_AYAH = "ayah";
    static final String[] PRAYERS = {"Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"};
    static final String EXTRA_OPEN = "app.hasanath.OPEN_PATH";

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("hasanath", Context.MODE_PRIVATE);
    }

    /** User choices, with defaults: everything on, reminders at prayer time. */
    static JSONObject settings(Context c) {
        JSONObject s;
        try { s = new JSONObject(prefs(c).getString("notify", "{}")); }
        catch (Exception e) { s = new JSONObject(); }
        try {
            if (!s.has("prayer")) s.put("prayer", true);
            if (!s.has("timing")) s.put("timing", "at");
            if (!s.has("beforeMin")) s.put("beforeMin", 10);
            // Any mix of three reminders per prayer: before it, at its time,
            // after it. Older versions kept one choice of three ("timing");
            // that choice is carried over the first time these are read.
            String timing = s.optString("timing", "at");
            if (!s.has("before")) s.put("before", "before".equals(timing) || "both".equals(timing));
            if (!s.has("at")) s.put("at", !"before".equals(timing));
            if (!s.has("after")) s.put("after", false);
            if (!s.has("afterMin")) s.put("afterMin", 10);
            if (!s.has("social")) s.put("social", true);
            if (!s.has("announcements")) s.put("announcements", true);
            if (!s.has("ayah")) s.put("ayah", true);
            if (!s.has("ayahTime")) s.put("ayahTime", "05:30");
            JSONObject p = s.optJSONObject("prayers");
            if (p == null) { p = new JSONObject(); s.put("prayers", p); }
            for (String name : PRAYERS) if (!p.has(name)) p.put(name, true);
        } catch (Exception ignored) { }
        return s;
    }

    static void saveSettings(Context c, String json) throws Exception {
        JSONObject in = new JSONObject(json);
        JSONObject out = settings(c);
        if (in.has("prayer")) out.put("prayer", in.optBoolean("prayer", true));
        if (in.has("before") || in.has("at") || in.has("after")) {
            boolean before = in.optBoolean("before", out.optBoolean("before"));
            boolean at = in.optBoolean("at", out.optBoolean("at"));
            boolean after = in.optBoolean("after", out.optBoolean("after"));
            // Reminders that are switched on always have at least one moment.
            if (!before && !at && !after) at = true;
            out.put("before", before).put("at", at).put("after", after);
        } else if (in.has("timing")) {
            // A page written for the older, single-choice setting.
            String timing = in.optString("timing", "");
            if ("at".equals(timing) || "before".equals(timing) || "both".equals(timing)) {
                out.put("before", !"at".equals(timing)).put("at", !"before".equals(timing)).put("after", false);
            }
        }
        out.put("timing", out.optBoolean("before") ? (out.optBoolean("at") ? "both" : "before") : "at");
        out.put("beforeMin", Math.max(1, Math.min(120, in.optInt("beforeMin", out.optInt("beforeMin", 10)))));
        out.put("afterMin", Math.max(1, Math.min(120, in.optInt("afterMin", out.optInt("afterMin", 10)))));
        if (in.has("social")) out.put("social", in.optBoolean("social", true));
        if (in.has("announcements")) out.put("announcements", in.optBoolean("announcements", true));
        if (in.has("ayah")) out.put("ayah", in.optBoolean("ayah", true));
        String ayahTime = in.optString("ayahTime", "");
        if (ayahTime.matches("([01]\\d|2[0-3]):[0-5]\\d")) {
            // A new time later today counts as a new appointment: today's ayah
            // comes again at that time, even if it was already shown earlier.
            if (!ayahTime.equals(out.optString("ayahTime")) && ayahTime.compareTo(
                    new java.text.SimpleDateFormat("HH:mm", java.util.Locale.US).format(new java.util.Date())) > 0) {
                prefs(c).edit().remove(AyahReminder.PREF_SENT).apply();
            }
            out.put("ayahTime", ayahTime);
        }
        JSONObject p = in.optJSONObject("prayers");
        if (p != null) {
            JSONObject cur = out.getJSONObject("prayers");
            for (String name : PRAYERS) if (p.has(name)) cur.put(name, p.optBoolean(name, true));
        }
        prefs(c).edit().putString("notify", out.toString()).apply();
    }

    static void ensureChannels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel prayer = new NotificationChannel(CH_PRAYER, "Prayer reminders",
            NotificationManager.IMPORTANCE_HIGH);
        prayer.setDescription("A reminder at each prayer time you choose in Settings");
        prayer.enableLights(true);
        prayer.setLightColor(Color.parseColor("#0d9488"));
        prayer.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        NotificationChannel social = new NotificationChannel(CH_SOCIAL, "Friends & challenges",
            NotificationManager.IMPORTANCE_DEFAULT);
        social.setDescription("Friend requests, challenge invites and replies");
        NotificationChannel announce = new NotificationChannel(CH_ANNOUNCE, "Announcements",
            NotificationManager.IMPORTANCE_DEFAULT);
        announce.setDescription("News and updates from Hasanath");
        nm.createNotificationChannel(prayer);
        nm.createNotificationChannel(social);
        nm.createNotificationChannel(announce);
        NotificationChannel ayah = new NotificationChannel(CH_AYAH, "Ayah of the Day",
            NotificationManager.IMPORTANCE_DEFAULT);
        ayah.setDescription("One ayah a day, at the time you choose in Settings");
        ayah.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ayah);
    }

    static boolean permissionGranted(Context c) {
        if (Build.VERSION.SDK_INT >= 33
            && c.checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                != android.content.pm.PackageManager.PERMISSION_GRANTED) return false;
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        return Build.VERSION.SDK_INT < 24 || nm.areNotificationsEnabled();
    }

    /** Opens the app at `path` (e.g. "/salah") when the notification is tapped. */
    static PendingIntent open(Context c, String path, int requestCode) {
        Intent i = new Intent(c, MainActivity.class)
            .setAction(Intent.ACTION_VIEW)
            .putExtra(EXTRA_OPEN, path == null || !path.startsWith("/") ? "/notifications" : path)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, requestCode, i,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Shows a notification. False when the person has not allowed them, so nothing was shown. */
    static boolean post(Context c, int id, String channel, String title, String body, String path,
                     String actionLabel, String actionPath) {
        ensureChannels(c);
        if (!permissionGranted(c)) return false;
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(c, channel)
            : new Notification.Builder(c);
        b.setSmallIcon(R.drawable.ic_stat_hasanath)
         .setColor(Color.parseColor(MainActivity.savedAccentColor(c)))
         .setContentTitle(title)
         .setContentText(body)
         .setStyle(new Notification.BigTextStyle().bigText(body))
         .setAutoCancel(true)
         .setContentIntent(open(c, path, id))
         .setVisibility(Notification.VISIBILITY_PUBLIC);
        if (Build.VERSION.SDK_INT < 26) {
            b.setPriority(CH_PRAYER.equals(channel) ? Notification.PRIORITY_HIGH : Notification.PRIORITY_DEFAULT);
            b.setDefaults(Notification.DEFAULT_ALL);
        }
        if (CH_PRAYER.equals(channel)) b.setCategory(Notification.CATEGORY_REMINDER);
        else b.setCategory(Notification.CATEGORY_SOCIAL);
        if (actionLabel != null) {
            b.addAction(new Notification.Action.Builder(0, actionLabel, open(c, actionPath, id + 7)).build());
        }
        ((NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE)).notify(id, b.build());
        return true;
    }
}
