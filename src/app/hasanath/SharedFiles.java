package app.hasanath;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * Hands a picture made in the app (an ayah to share) to the app the reader
 * picks in the share sheet. Another app cannot open a file in this app's own
 * storage directly; it is given a content:// address for it instead, readable
 * only by that app and only for that share.
 *
 * Only files in the cache's "shared" folder are served, read-only, by name.
 * Each new share replaces the files from the last one.
 */
public class SharedFiles extends ContentProvider {
    static final String AUTHORITY = "app.hasanath.files";

    static File folder(Context context) {
        File dir = new File(context.getCacheDir(), "shared");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    /** Write `bytes` as `name` (letters, digits, - _ . only) and return its address. */
    static Uri save(Context context, String name, byte[] bytes) throws IOException {
        String safe = name == null ? "" : name.replaceAll("[^A-Za-z0-9._-]", "");
        if (safe.isEmpty() || safe.startsWith(".")) safe = "hasanath.png";
        File dir = folder(context);
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) f.delete();
        File file = new File(dir, safe);
        FileOutputStream out = new FileOutputStream(file);
        try { out.write(bytes); } finally { out.close(); }
        return Uri.parse("content://" + AUTHORITY + "/" + safe);
    }

    private File fileFor(Uri uri) throws FileNotFoundException {
        String name = uri.getLastPathSegment();
        if (name == null || name.contains("/") || name.startsWith(".")) throw new FileNotFoundException();
        File file = new File(folder(getContext()), name);
        if (!file.isFile()) throw new FileNotFoundException();
        return file;
    }

    @Override public boolean onCreate() { return true; }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (mode != null && mode.contains("w")) throw new FileNotFoundException("read-only");
        return ParcelFileDescriptor.open(fileFor(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public String getType(Uri uri) {
        String name = String.valueOf(uri.getLastPathSegment()).toLowerCase();
        if (name.endsWith(".png")) return "image/png";
        if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
        return "application/octet-stream";
    }

    /** Name and size, which some apps ask for before taking a file. */
    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sort) {
        File file;
        try { file = fileFor(uri); } catch (FileNotFoundException e) { return null; }
        String[] columns = projection != null ? projection : new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
        MatrixCursor cursor = new MatrixCursor(columns, 1);
        Object[] row = new Object[columns.length];
        for (int i = 0; i < columns.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(columns[i])) row[i] = file.getName();
            else if (OpenableColumns.SIZE.equals(columns[i])) row[i] = file.length();
        }
        cursor.addRow(row);
        return cursor;
    }

    @Override public Uri insert(Uri uri, ContentValues values) { return null; }
    @Override public int delete(Uri uri, String selection, String[] args) { return 0; }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { return 0; }
}
