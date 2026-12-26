package app.alextran.immich.media

import android.app.Activity
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.database.Cursor
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.Base64
import app.alextran.immich.core.ImmichPlugin
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.embedding.engine.plugins.activity.ActivityAware
import io.flutter.embedding.engine.plugins.activity.ActivityPluginBinding
import io.flutter.plugin.common.PluginRegistry
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.io.ByteArrayOutputStream
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.nio.ByteBuffer
import java.security.MessageDigest
import kotlin.coroutines.resume

private const val WRITE_REQUEST_CODE = 1003
private const val SCAN_TIMEOUT_MS = 10_000L
private const val BUFFER_SIZE = 1024 * 1024

class MediaFilePlugin : ImmichPlugin(), ActivityAware, MediaFileApi, PluginRegistry.ActivityResultListener {
  private lateinit var ctx: Context
  private var activityBinding: ActivityPluginBinding? = null
  private var pendingRequest: ((Result<Boolean>) -> Unit)? = null

  override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
    super.onAttachedToEngine(binding)
    ctx = binding.applicationContext
    MediaFileApi.setUp(binding.binaryMessenger, this)
  }

  override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
    super.onDetachedFromEngine(binding)
    MediaFileApi.setUp(binding.binaryMessenger, null)
  }

  override fun onAttachedToActivity(binding: ActivityPluginBinding) {
    activityBinding = binding
    binding.addActivityResultListener(this)
  }

  override fun onDetachedFromActivity() {
    finishRequest(false)
    activityBinding?.removeActivityResultListener(this)
    activityBinding = null
  }

  override fun onReattachedToActivityForConfigChanges(binding: ActivityPluginBinding) = onAttachedToActivity(binding)

  override fun onDetachedFromActivityForConfigChanges() {
    activityBinding?.removeActivityResultListener(this)
    activityBinding = null
  }

  override fun requestWrite(mediaIds: List<String>, callback: (Result<Boolean>) -> Unit) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      callback(Result.success(true))
      return
    }
    val activity = activityBinding?.activity
    if (activity == null || pendingRequest != null) {
      callback(Result.success(false))
      return
    }

    try {
      val request = MediaStore.createWriteRequest(ctx.contentResolver, mediaIds.map(::uriOf))
      pendingRequest = callback
      activity.startIntentSenderForResult(request.intentSender, WRITE_REQUEST_CODE, null, 0, 0, 0)
    } catch (e: Exception) {
      pendingRequest = null
      callback(Result.failure(e))
    }
  }

  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
    if (requestCode != WRITE_REQUEST_CODE) {
      return false
    }
    finishRequest(resultCode == Activity.RESULT_OK)
    return true
  }

  private fun finishRequest(isAllowed: Boolean) {
    val callback = pendingRequest ?: return
    pendingRequest = null
    completeWhenActive(callback, Result.success(isAllowed))
  }

  override fun patch(
    mediaId: String,
    patches: List<PlatformFilePatch>,
    checksum: String,
    callback: (Result<PatchedMedia>) -> Unit,
  ) {
    CoroutineScope(Dispatchers.IO).launch {
      completeWhenActive(callback, runCatching { patch(uriOf(mediaId), patches.sortedBy { it.position }, checksum) })
    }
  }

  private suspend fun patch(uri: Uri, patches: List<PlatformFilePatch>, checksum: String): PatchedMedia {
    if (sha1(uri, patches) != checksum) {
      throw IOException("The patches do not lead to the expected file")
    }

    if (patches.all { it.length == it.bytes.size.toLong() }) {
      val originals = readRanges(uri, patches)
      changeOrRestore(uri, checksum, { writeRanges(uri, patches) }, { writeRanges(uri, originals) })
    } else {
      val original = openOriginal(uri).use { it.readBytes() }
      changeOrRestore(uri, checksum, { overwrite(uri, applyPatches(original, patches)) }, { overwrite(uri, original) })
    }

    rescan(uri)
    return describe(uri)
  }

  private inline fun changeOrRestore(uri: Uri, checksum: String, change: () -> Unit, restore: () -> Unit) {
    try {
      change()
      if (sha1(uri) != checksum) {
        throw IOException("The file was not written as expected")
      }
    } catch (e: Exception) {
      restore()
      throw e
    }
  }

  private fun sha1(uri: Uri, patches: List<PlatformFilePatch> = emptyList()): String {
    val digest = MessageDigest.getInstance("SHA-1")
    openOriginal(uri).use { input ->
      var position = 0L
      for (patch in patches) {
        input.copyTo(digest, patch.position - position)
        digest.update(patch.bytes)
        input.skipFully(patch.length)
        position = patch.position + patch.length
      }
      input.copyTo(digest, Long.MAX_VALUE)
    }
    return Base64.encodeToString(digest.digest(), Base64.NO_WRAP)
  }

  private fun InputStream.copyTo(digest: MessageDigest, length: Long) {
    val buffer = ByteArray(BUFFER_SIZE)
    var remaining = length
    while (remaining > 0) {
      val read = read(buffer, 0, minOf(remaining, buffer.size.toLong()).toInt())
      if (read == -1) {
        return
      }
      digest.update(buffer, 0, read)
      remaining -= read
    }
  }

  private fun InputStream.skipFully(length: Long) {
    var remaining = length
    while (remaining > 0 && read() != -1) {
      remaining--
    }
  }

  private fun readRanges(uri: Uri, patches: List<PlatformFilePatch>): List<PlatformFilePatch> {
    val descriptor = ctx.contentResolver.openFileDescriptor(original(uri), "r") ?: throw IOException("Cannot open $uri")
    return descriptor.use {
      FileInputStream(it.fileDescriptor).channel.let { channel ->
        patches.map { patch ->
          val buffer = ByteBuffer.allocate(patch.length.toInt())
          while (buffer.hasRemaining()) {
            if (channel.read(buffer, patch.position + buffer.position()) == -1) {
              throw IOException("The file is shorter than expected")
            }
          }
          PlatformFilePatch(patch.position, patch.length, buffer.array())
        }
      }
    }
  }

  private fun writeRanges(uri: Uri, patches: List<PlatformFilePatch>) = write(uri, "rw") { output ->
    for (patch in patches) {
      val buffer = ByteBuffer.wrap(patch.bytes)
      while (buffer.hasRemaining()) {
        output.channel.write(buffer, patch.position + buffer.position())
      }
    }
  }

  private fun overwrite(uri: Uri, bytes: ByteArray) = write(uri, "rwt") { it.write(bytes) }

  private fun write(uri: Uri, mode: String, block: (FileOutputStream) -> Unit) {
    val descriptor = ctx.contentResolver.openFileDescriptor(uri, mode) ?: throw IOException("Cannot open $uri")
    descriptor.use {
      val output = FileOutputStream(it.fileDescriptor)
      block(output)
      output.flush()
      it.fileDescriptor.sync()
    }
  }

  private fun applyPatches(original: ByteArray, patches: List<PlatformFilePatch>): ByteArray {
    val output = ByteArrayOutputStream(original.size + patches.sumOf { it.bytes.size })
    var position = 0
    for (patch in patches) {
      output.write(original, position, patch.position.toInt() - position)
      output.write(patch.bytes)
      position = (patch.position + patch.length).toInt()
    }
    output.write(original, position, original.size - position)
    return output.toByteArray()
  }

  private fun openOriginal(uri: Uri): InputStream =
    ctx.contentResolver.openInputStream(original(uri)) ?: throw IOException("Cannot open $uri")

  // Without this Android hides where a photo was taken, which changes the bytes.
  private fun original(uri: Uri): Uri =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) MediaStore.setRequireOriginal(uri) else uri

  private suspend fun rescan(uri: Uri) {
    val path = query(uri, MediaStore.MediaColumns.DATA) { it.getString(0) } ?: return
    withTimeoutOrNull(SCAN_TIMEOUT_MS) {
      suspendCancellableCoroutine { continuation ->
        MediaScannerConnection.scanFile(ctx, arrayOf(path), null) { _, _ ->
          if (continuation.isActive) {
            continuation.resume(Unit)
          }
        }
      }
    }
  }

  private fun describe(uri: Uri): PatchedMedia = query(
    uri,
    MediaStore.MediaColumns.DATE_MODIFIED,
    MediaStore.MediaColumns.WIDTH,
    MediaStore.MediaColumns.HEIGHT,
    MediaStore.MediaColumns.ORIENTATION,
  ) {
    val isSideways = it.getInt(3) == 90 || it.getInt(3) == 270
    PatchedMedia(
      updatedAt = it.getLong(0),
      width = it.getLong(if (isSideways) 2 else 1),
      height = it.getLong(if (isSideways) 1 else 2),
    )
  }

  private fun uriOf(mediaId: String): Uri {
    val id = mediaId.toLong()
    val files = ContentUris.withAppendedId(MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL), id)
    val type = query(files, MediaStore.Files.FileColumns.MEDIA_TYPE) { it.getInt(0) }
    val collection = when (type) {
      MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
      else -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
    }
    return ContentUris.withAppendedId(collection, id)
  }

  private fun <T> query(uri: Uri, vararg columns: String, read: (Cursor) -> T): T {
    val cursor = ctx.contentResolver.query(uri, columns, null, null, null) ?: throw IOException("Cannot find $uri")
    return cursor.use {
      if (!it.moveToFirst()) {
        throw IOException("Cannot find $uri")
      }
      read(it)
    }
  }
}
