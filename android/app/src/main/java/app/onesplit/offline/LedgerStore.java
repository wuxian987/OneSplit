package app.onesplit.offline;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.DatabaseUtils;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.webkit.JavascriptInterface;
import android.util.Log;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.json.JSONObject;

/** A generation and its UTF-8 chunks are committed atomically, including after process death. */
final class LedgerStore extends SQLiteOpenHelper {
    static final int MAX_BYTES = 16 * 1024 * 1024;
    private static final int CHUNK_SIZE = 128 * 1024;

    LedgerStore(Context context) {
        super(context, "ledger.db", null, 1, db -> {
            throw new android.database.sqlite.SQLiteException("Ledger database needs recovery");
        });
    }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE revision (id INTEGER PRIMARY KEY CHECK (id=1), generation INTEGER NOT NULL, length INTEGER NOT NULL)");
        db.execSQL("CREATE TABLE chunks (position INTEGER PRIMARY KEY, data BLOB NOT NULL)");
        db.execSQL("INSERT INTO revision VALUES (1,0,0)");
    }

    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        throw new IllegalStateException("Unknown storage version");
    }

    @JavascriptInterface public synchronized long generation() {
        try {
            return DatabaseUtils.longForQuery(getReadableDatabase(),
                    "SELECT generation FROM revision WHERE id=1", null);
        } catch (RuntimeException e) {
            return -1; // Invalidate the cache and let read() report any storage error.
        }
    }

    @JavascriptInterface public synchronized String read() {
        try {
            return readSnapshot();
        } catch (Exception e) {
            Log.e("OneSplit", "Could not read stored state", e);
            return "!storage-read-error";
        }
    }

    private String readSnapshot() throws org.json.JSONException, java.nio.charset.CharacterCodingException {
        SQLiteDatabase db = getReadableDatabase();
        db.beginTransaction();
        try (Cursor meta = db.rawQuery("SELECT generation,length FROM revision WHERE id=1", null);
             Cursor chunks = db.rawQuery("SELECT position,data FROM chunks ORDER BY position", null)) {
            if (!meta.moveToFirst()) throw new IllegalStateException("Missing revision");
            long generation = meta.getLong(0);
            int size = meta.getInt(1);
            if (size < 0 || size > MAX_BYTES) throw new IllegalStateException("Invalid size");
            ByteBuffer bytes = ByteBuffer.allocate(size);
            int position = 0;
            while (chunks.moveToNext()) {
                byte[] chunk = chunks.getBlob(1);
                if (chunks.getInt(0) != position++ || chunk.length > CHUNK_SIZE ||
                        chunk.length > bytes.remaining()) throw new IllegalStateException("Invalid chunk");
                bytes.put(chunk);
            }
            if (bytes.hasRemaining()) throw new IllegalStateException("Incomplete state");
            bytes.flip();
            String result = StandardCharsets.UTF_8.newDecoder().decode(bytes).toString();
            if (generation == 0 ? !result.isEmpty() : new JSONObject(result).getLong("generation") != generation)
                throw new IllegalStateException("Revision mismatch");
            db.setTransactionSuccessful();
            return result;
        } finally {
            db.endTransaction();
        }
    }

    @JavascriptInterface public synchronized boolean write(long expected, String json) {
        if (expected < 0 || json == null || json.length() > MAX_BYTES) return false;
        byte[] data = json.getBytes(StandardCharsets.UTF_8);
        if (data.length > MAX_BYTES) return false;
        try {
            long next = new JSONObject(json).getLong("generation");
            if (next != expected + 1 || next <= 0) return false;
            SQLiteDatabase db = getWritableDatabase();
            db.beginTransaction();
            try {
                ContentValues revision = new ContentValues();
                revision.put("generation", next);
                revision.put("length", data.length);
                if (db.update("revision", revision, "id=1 AND generation=?",
                        new String[]{Long.toString(expected)}) != 1) return false;
                db.delete("chunks", null, null);
                for (int offset = 0; offset < data.length; offset += CHUNK_SIZE) {
                    ContentValues chunk = new ContentValues();
                    chunk.put("position", offset / CHUNK_SIZE);
                    chunk.put("data", Arrays.copyOfRange(data, offset, Math.min(data.length, offset + CHUNK_SIZE)));
                    db.insertOrThrow("chunks", null, chunk);
                }
                db.setTransactionSuccessful();
                return true;
            } finally {
                db.endTransaction();
            }
        } catch (Exception e) {
            Log.e("OneSplit", "Could not commit local ledger", e);
            return false;
        }
    }
}
