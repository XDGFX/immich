package app.alextran.immich.images

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.net.Uri
import android.util.Log
import androidx.core.content.edit
import app.alextran.immich.NativeBuffer
import app.alextran.immich.NativeByteBuffer
import java.io.File
import java.util.concurrent.Callable
import java.util.concurrent.Executors

private const val TAG = "ThumbnailStore"
private const val PREFS_NAME = "immich.thumbnail_store"
private const val PREFS_ENDPOINT = "server_endpoint"

private const val MAX_STORE_BYTES = 1536L * 1024 * 1024
private const val MIN_FREE_BYTES = 5L * 1024 * 1024 * 1024

// Android reads a row through a 2 MB window, and a thumbnail is about 16 KB.
private const val MAX_IMAGE_BYTES = 1024 * 1024
private const val EVICTION_BATCH = 64

// Not in the base64 alphabet, so no thumbhash starts with it.
private const val FACE_PREFIX = "face-"

/**
 * The thumbnail of an asset as it looked when its thumbhash was [hash], or of a person's face as it looked at the time
 * after [FACE_PREFIX] in [hash].
 */
data class ThumbnailKey(val id: String, val hash: String) {
  fun url(endpoint: String): String =
    if (hash.startsWith(FACE_PREFIX)) "$endpoint/people/$id/thumbnail?c=${hash.removePrefix(FACE_PREFIX)}"
    else "$endpoint/assets/$id/thumbnail?size=thumbnail&edited=true&c=${Uri.encode(hash)}"

  companion object {
    /** The key [url] asks for, or null if it is for anything but the timeline's thumbnail or a face. */
    fun fromUrl(url: String): ThumbnailKey? {
      if (!url.contains("/thumbnail?")) return null
      val uri = Uri.parse(url)
      val hash = uri.getQueryParameter("c")
      if (hash.isNullOrEmpty()) return null
      val path = uri.pathSegments
      val id = path.getOrNull(path.size - 2) ?: return null
      if (path.getOrNull(path.size - 3) == "people") return ThumbnailKey(id, FACE_PREFIX + hash)
      if (uri.getQueryParameter("size") != "thumbnail" || uri.getQueryParameter("edited") != "true") {
        return null
      }
      return ThumbnailKey(id, hash)
    }
  }
}

enum class SaveResult { SAVED, NOT_WANTED, NO_ROOM }

/**
 * Thumbnails kept on the phone for good, unlike the HTTP cache, which previews push them out of.
 *
 * Only what the app last said it wants is ever stored, so a photo moved to the locked folder is neither saved nor kept.
 * Every failure here is a miss, and the caller goes to the server.
 */
class ThumbnailStore private constructor(private val context: Context) {
  private val helper = Database(context)

  // One writer, so that a save cannot slip between a change of what is wanted and the deletions it brings.
  private val writer = Executors.newSingleThreadExecutor()
  private var storedBytes: Long? = null

  val serverEndpoint: String?
    get() = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString(PREFS_ENDPOINT, null)

  companion object {
    @Volatile
    private var instance: ThumbnailStore? = null

    fun get(context: Context): ThumbnailStore = instance ?: synchronized(this) {
      instance ?: ThumbnailStore(context.applicationContext).also { instance = it }
    }
  }

  /** The stored thumbnail and its content type. The caller frees the buffer. */
  fun read(key: ThumbnailKey): Pair<NativeByteBuffer, String?>? = try {
    helper.readableDatabase.rawQuery(
      "SELECT bytes, type FROM image WHERE id = ? AND hash = ?",
      arrayOf(key.id, key.hash)
    ).use { cursor ->
      if (!cursor.moveToFirst()) return null
      val bytes = cursor.getBlob(0)
      val buffer = NativeByteBuffer(bytes.size)
      NativeBuffer.wrap(buffer.pointer, bytes.size).put(bytes)
      buffer.advance(bytes.size)
      buffer to cursor.getString(1)
    }
  } catch (e: Exception) {
    Log.w(TAG, "Could not read a thumbnail", e)
    null
  }

  fun saveLater(key: ThumbnailKey, bytes: ByteArray, type: String?) = writer.execute { saveNow(key, bytes, type) }

  /** Blocks until written. */
  fun save(key: ThumbnailKey, bytes: ByteArray, type: String?): SaveResult =
    writer.submit(Callable { saveNow(key, bytes, type) }).get()

  /** Replaces what is wanted, and deletes the thumbnails no longer in it. [onDone] gets whether any are missing. */
  fun want(endpoint: String, lines: ByteArray, onDone: (Boolean) -> Unit) = writer.execute {
    try {
      context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit { putString(PREFS_ENDPOINT, endpoint) }
      replaceWanted(lines)
      onDone(missing(limit = 1).isNotEmpty())
    } catch (e: Exception) {
      Log.e(TAG, "Could not update the wanted thumbnails", e)
    }
  }

  /** The wanted thumbnails not stored, newest photo first. */
  fun missing(limit: Int = -1): List<ThumbnailKey> = helper.readableDatabase.rawQuery(
    """
    SELECT w.id, w.hash FROM wanted w
    WHERE NOT EXISTS (SELECT 1 FROM image i INDEXED BY image_info WHERE i.id = w.id AND i.hash = w.hash)
    ORDER BY w.taken DESC LIMIT $limit
    """,
    null
  ).use { cursor ->
    buildList { while (cursor.moveToNext()) add(ThumbnailKey(cursor.getString(0), cursor.getString(1))) }
  }

  /** Deletes every thumbnail, and with [forgetWanted] stores no more until [want]. Returns the bytes freed. */
  fun clear(forgetWanted: Boolean): Long = writer.submit(Callable {
    val db = helper.writableDatabase
    val freed = storedBytes(db)
    if (forgetWanted) db.delete("wanted", null, null)
    db.delete("image", null, null)
    storedBytes = 0
    db.execSQL("VACUUM")
    freed
  }).get()

  private fun saveNow(key: ThumbnailKey, bytes: ByteArray, type: String?): SaveResult {
    try {
      val db = helper.writableDatabase
      val taken = db.rawQuery("SELECT taken FROM wanted WHERE id = ? AND hash = ?", arrayOf(key.id, key.hash))
        .use { if (it.moveToFirst()) it.getLong(0) else null }
      if (taken == null || bytes.isEmpty() || bytes.size > MAX_IMAGE_BYTES) return SaveResult.NOT_WANTED
      if (context.noBackupFilesDir.usableSpace < MIN_FREE_BYTES || !makeRoom(db, bytes.size, taken)) {
        return SaveResult.NO_ROOM
      }

      val replaced = sizeOf(db, key.id)
      db.insertWithOnConflict("image", null, ContentValues().apply {
        put("id", key.id)
        put("hash", key.hash)
        put("size", bytes.size)
        put("type", type)
        put("bytes", bytes)
      }, SQLiteDatabase.CONFLICT_REPLACE)
      storedBytes = storedBytes(db) - replaced + bytes.size
      return SaveResult.SAVED
    } catch (e: Exception) {
      Log.w(TAG, "Could not save a thumbnail", e)
      return SaveResult.NO_ROOM
    }
  }

  /** Deletes the oldest photos' thumbnails until [size] fits, or returns false if none is older than [taken]. */
  private fun makeRoom(db: SQLiteDatabase, size: Int, taken: Long): Boolean {
    while (storedBytes(db) + size > MAX_STORE_BYTES) {
      val evicted = db.rawQuery(
        """
        SELECT i.id, i.size FROM wanted w CROSS JOIN image i INDEXED BY image_info ON i.id = w.id
        WHERE w.taken < ? ORDER BY w.taken LIMIT $EVICTION_BATCH
        """,
        arrayOf(taken.toString())
      ).use { cursor -> buildList { while (cursor.moveToNext()) add(cursor.getString(0) to cursor.getLong(1)) } }
      if (evicted.isEmpty()) return false
      evicted.forEach { (id) -> db.delete("image", "id = ?", arrayOf(id)) }
      storedBytes = storedBytes(db) - evicted.sumOf { it.second }
    }
    return true
  }

  private fun replaceWanted(lines: ByteArray) {
    val db = helper.writableDatabase
    val gone = db.rawQuery("SELECT id, hash, taken FROM wanted", null).use { cursor ->
      HashSet<String>(cursor.count * 2).apply {
        while (cursor.moveToNext()) add("${cursor.getString(0)}:${cursor.getString(1)}:${cursor.getLong(2)}")
      }
    }
    val added = lines.decodeToString().lineSequence().filter { it.isNotEmpty() && !gone.remove(it) }.toList()

    db.beginTransaction()
    try {
      // A changed photo is in both, so its old row goes before its new one comes.
      gone.forEach {
        val id = arrayOf(it.substringBefore(':'))
        db.delete("wanted", "id = ?", id)
        db.delete("image", "id = ?", id)
      }
      added.forEach { line ->
        val (id, hash, taken) = line.split(':')
        db.insertWithOnConflict("wanted", null, ContentValues().apply {
          put("id", id)
          put("hash", hash)
          put("taken", taken.toLong())
        }, SQLiteDatabase.CONFLICT_REPLACE)
      }
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
    storedBytes = null
  }

  private fun storedBytes(db: SQLiteDatabase): Long =
    storedBytes ?: db.rawQuery("SELECT ifnull(SUM(size), 0) FROM image", null)
      .use { it.moveToFirst(); it.getLong(0) }
      .also { storedBytes = it }

  private fun sizeOf(db: SQLiteDatabase, id: String): Long =
    db.rawQuery("SELECT size FROM image WHERE id = ?", arrayOf(id)).use { if (it.moveToFirst()) it.getLong(0) else 0 }

  // Its own file, so that the app's database keeps upstream's schema and is not grown by a gigabyte.
  private class Database(context: Context) :
    SQLiteOpenHelper(context, File(context.noBackupFilesDir, "thumbnails.db").path, null, 1) {
    init {
      setWriteAheadLoggingEnabled(true)
    }

    override fun onCreate(db: SQLiteDatabase) {
      db.execSQL("CREATE TABLE wanted (id TEXT PRIMARY KEY, hash TEXT NOT NULL, taken INTEGER NOT NULL) WITHOUT ROWID")
      db.execSQL("CREATE INDEX wanted_taken ON wanted (taken)")
      db.execSQL(
        "CREATE TABLE image (id TEXT PRIMARY KEY, hash TEXT NOT NULL, size INTEGER NOT NULL, type TEXT, bytes BLOB NOT NULL)"
      )
      // So that finding the missing and the oldest skips the rows, which hold the images.
      db.execSQL("CREATE INDEX image_info ON image (id, hash, size)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {}
  }
}
