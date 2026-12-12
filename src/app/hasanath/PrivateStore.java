package app.hasanath;

import android.content.Context;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

/**
 * A person's private data, kept on the phone.
 *
 * With "Keep my data on this phone" on, the web app saves the salah log,
 * personal challenges, charity and dua bookmarks here instead of on the
 * server: one JSON file per account, in the app's own storage, where no other
 * app can read it. The web app decides what goes in the file; this class only
 * makes sure that what it is given is really on the disk.
 *
 * It is a file, not the WebView's own storage, because the system may clear a
 * WebView's storage when the phone runs short of space, and with Cloud sync
 * off this is the only copy there is.
 *
 * Every write goes to a new file first and is forced to the disk before it
 * replaces the old one, and the old one is kept beside it. A crash or a dead
 * battery in the middle of a save therefore leaves either the new copy or the
 * previous one, never half of each.
 */
final class PrivateStore {

    private PrivateStore() {}

    private static final String DIR = "private";
    private static final Pattern NAME = Pattern.compile("[A-Za-z0-9_-]{1,80}");
    /** Years of one person's data are a few hundred kilobytes. */
    private static final int MAX_CHARS = 12 * 1024 * 1024;
    /** One file per account that has signed in on this phone; nobody has dozens. */
    private static final int MAX_ACCOUNTS = 24;

    private static final Object LOCK = new Object();

    private static File dir(Context context) {
        return new File(context.getFilesDir(), DIR);
    }

    private static boolean valid(String name) {
        return name != null && NAME.matcher(name).matches();
    }

    /** The stored text, or "" when there is none. */
    static String read(Context context, String name) {
        if (!valid(name)) return "";
        synchronized (LOCK) {
            File dir = dir(context);
            String text = readWhole(new File(dir, name + ".json"));
            if (complete(text)) return text;
            // The newest copy is missing or cut short: fall back to the one
            // it replaced.
            text = readWhole(new File(dir, name + ".bak"));
            return complete(text) ? text : "";
        }
    }

    /** Stores the text. An empty text removes the file. True when it is safely on the disk. */
    static boolean write(Context context, String name, String text) {
        if (!valid(name)) return false;
        if (text == null || text.isEmpty()) return delete(context, name);
        if (text.length() > MAX_CHARS || !complete(text)) return false;
        synchronized (LOCK) {
            File dir = dir(context);
            if (!dir.isDirectory() && !dir.mkdirs()) return false;
            File main = new File(dir, name + ".json");
            if (!main.exists() && accounts(dir) >= MAX_ACCOUNTS) return false;
            File next = new File(dir, name + ".tmp");
            File previous = new File(dir, name + ".bak");
            FileOutputStream out = null;
            try {
                out = new FileOutputStream(next);
                out.write(text.getBytes(StandardCharsets.UTF_8));
                out.flush();
                out.getFD().sync();
                out.close();
                out = null;
            } catch (IOException e) {
                if (out != null) try { out.close(); } catch (IOException ignored) {}
                next.delete();
                return false;
            }
            if (main.exists()) {
                previous.delete();
                if (!main.renameTo(previous)) { next.delete(); return false; }
            }
            if (!next.renameTo(main)) {
                // Put the previous copy back rather than leave nothing.
                if (previous.exists()) previous.renameTo(main);
                next.delete();
                return false;
            }
            return true;
        }
    }

    static boolean delete(Context context, String name) {
        if (!valid(name)) return false;
        synchronized (LOCK) {
            File dir = dir(context);
            new File(dir, name + ".tmp").delete();
            new File(dir, name + ".bak").delete();
            File main = new File(dir, name + ".json");
            return !main.exists() || main.delete();
        }
    }

    private static int accounts(File dir) {
        String[] names = dir.list();
        if (names == null) return 0;
        int count = 0;
        for (String n : names) if (n.endsWith(".json")) count++;
        return count;
    }

    /** A whole JSON object, as far as can be told without parsing it. */
    private static boolean complete(String text) {
        if (text == null) return false;
        int start = 0, end = text.length() - 1;
        while (start <= end && Character.isWhitespace(text.charAt(start))) start++;
        while (end >= start && Character.isWhitespace(text.charAt(end))) end--;
        return end > start && text.charAt(start) == '{' && text.charAt(end) == '}';
    }

    private static String readWhole(File file) {
        if (!file.isFile()) return null;
        InputStream in = null;
        try {
            in = new FileInputStream(file);
            ByteArrayOutputStream bytes = new ByteArrayOutputStream((int) Math.max(1024, Math.min(file.length(), 1 << 22)));
            byte[] buffer = new byte[16384];
            int n;
            while ((n = in.read(buffer)) > 0) bytes.write(buffer, 0, n);
            return new String(bytes.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            return null;
        } finally {
            if (in != null) try { in.close(); } catch (IOException ignored) {}
        }
    }
}
