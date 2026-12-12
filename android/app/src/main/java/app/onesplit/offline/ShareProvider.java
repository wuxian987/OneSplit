package app.onesplit.offline;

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
import java.io.IOException;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

public final class ShareProvider extends ContentProvider {
    static final String AUTHORITY = "app.onesplit.offline.share";

    @Override public boolean onCreate() { return true; }

    static File prepare(Context context, String requested) throws IOException {
        String name = requested == null ? "" : requested.replaceAll("[^\\p{L}\\p{N}_ .()（）-]", "_").trim();
        // A valid activity title can begin with a dot. Keep exports visible to file pickers.
        if (name.startsWith(".")) name = "_" + name.substring(1);
        if (name.isEmpty() || name.length() > 100) throw new IOException("Invalid filename");
        File root = new File(context.getCacheDir(), "outgoing");
        File[] oldDirs = root.listFiles();
        long expiresBefore = System.currentTimeMillis() - 7L * 24 * 3600 * 1000;
        if (oldDirs != null) for (File dir : oldDirs) {
            if (dir.isDirectory() && dir.lastModified() < expiresBefore) {
                File[] entries = dir.listFiles();
                if (entries != null) for (File entry : entries) entry.delete();
                dir.delete();
            }
        }
        File dir = new File(root, UUID.randomUUID().toString());
        if (!dir.mkdirs()) throw new IOException("Cannot create export directory");
        return new File(dir, name);
    }

    static Uri uriFor(File file) {
        return new Uri.Builder().scheme("content").authority(AUTHORITY)
                .appendPath(file.getParentFile().getName()).appendPath(file.getName()).build();
    }

    static File resolve(Context context, Uri uri) {
        List<String> path = uri.getPathSegments();
        if (!AUTHORITY.equals(uri.getAuthority()) || path.size() != 2 ||
                !path.get(0).matches("[a-f0-9-]{36}") ||
                !path.get(1).matches("[\\p{L}\\p{N}_ .()（）-]{1,100}") || path.get(1).startsWith("."))
            throw new IllegalArgumentException("Unknown attachment");
        File dir = new File(new File(context.getCacheDir(), "outgoing"), path.get(0));
        return new File(dir, path.get(1));
    }

    static String mime(String filename) {
        String lower = filename.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".csv")) return "text/csv";
        if (lower.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }

    @Override public String getType(Uri uri) { return mime(resolve(getContext(), uri).getName()); }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        File file = resolve(getContext(), uri);
        String[] columns = projection == null ? new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : projection;
        MatrixCursor result = new MatrixCursor(columns, 1);
        MatrixCursor.RowBuilder row = result.newRow();
        for (String col : columns) {
            if (OpenableColumns.DISPLAY_NAME.equals(col)) row.add(file.getName());
            else if (OpenableColumns.SIZE.equals(col)) row.add(file.length());
            else row.add(null);
        }
        return result;
    }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("Read-only export");
        return ParcelFileDescriptor.open(resolve(getContext(), uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String where, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String where, String[] args) { throw new UnsupportedOperationException(); }
}
