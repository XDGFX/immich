package app.alextran.immich.lightroom

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ComponentName
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.MediaStore
import androidx.core.content.FileProvider
import io.flutter.embedding.engine.plugins.FlutterPlugin
import java.io.File

private const val LIGHTROOM_PACKAGE = "com.adobe.lrmobile"
private const val LIGHTROOM_EDIT_ACTIVITY = "com.adobe.lrmobile.material.loupe.EditInLrActivity"
private const val LIGHTROOM_IMPORT_ACTIVITY = "com.adobe.lrmobile.lrimport.openewithlrimport.AddToLrActivity"

// background_downloader's provider, whose paths cover the cache folder its downloads land in. Its authority is the
// application id followed by this.
private const val CACHE_PROVIDER_SUFFIX = ".com.bbflight.background_downloader.fileprovider"

class LightroomPlugin : FlutterPlugin, LightroomApi {
  private var context: Context? = null

  override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
    context = binding.applicationContext
    LightroomApi.setUp(binding.binaryMessenger, this)
  }

  override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
    LightroomApi.setUp(binding.binaryMessenger, null)
    context = null
  }

  override fun openDeviceImage(mediaId: String, mimeType: String): LightroomOpenResult {
    val ctx = requireContext()
    val uri = deviceImageUri(mediaId) ?: return LightroomOpenResult.FILE_MISSING
    if (!exists(ctx, uri)) {
      return LightroomOpenResult.FILE_MISSING
    }

    return try {
      open(ctx, uri, mimeType, Intent.FLAG_GRANT_READ_URI_PERMISSION)
    } catch (_: SecurityException) {
      // Without the right to pass on access to this image, rely on Lightroom's own access to the gallery.
      open(ctx, uri, mimeType, 0)
    }
  }

  override fun openCachedFile(path: String, mimeType: String): LightroomOpenResult {
    val ctx = requireContext()
    val file = File(path)
    if (!file.isFile) {
      return LightroomOpenResult.FILE_MISSING
    }

    return open(ctx, cacheUri(ctx, file), mimeType, Intent.FLAG_GRANT_READ_URI_PERMISSION)
  }

  override fun missingDeviceImages(mediaIds: List<String>): List<String> {
    val ctx = requireContext()
    return mediaIds.filter { mediaId -> deviceImageUri(mediaId)?.let { exists(ctx, it) } != true }
  }

  override fun sendToLightroom(mediaIds: List<String>, cachedPaths: List<String>): LightroomOpenResult {
    val ctx = requireContext()
    val deviceUris = mediaIds.mapNotNull(::deviceImageUri)
    val cachedUris = cachedPaths.map(::File).filter { it.isFile }.map { cacheUri(ctx, it) }
    if (deviceUris.size + cachedUris.size < mediaIds.size + cachedPaths.size) {
      return LightroomOpenResult.FILE_MISSING
    }

    val all = deviceUris + cachedUris
    return try {
      send(ctx, all, granted = all)
    } catch (_: SecurityException) {
      // As in openDeviceImage: grant only the cache's files, and rely on Lightroom's own access to the gallery.
      send(ctx, all, granted = cachedUris)
    }
  }

  private fun deviceImageUri(mediaId: String): Uri? =
    mediaId.toLongOrNull()?.let { ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, it) }

  private fun cacheUri(ctx: Context, file: File): Uri =
    FileProvider.getUriForFile(ctx, ctx.packageName + CACHE_PROVIDER_SUFFIX, file)

  // Android grants read access to the URIs in the ClipData, so it holds [granted]. A ClipData is always set, as
  // otherwise Android builds one from EXTRA_STREAM and grants every URI.
  private fun send(ctx: Context, uris: List<Uri>, granted: List<Uri>): LightroomOpenResult {
    if (uris.isEmpty()) {
      return LightroomOpenResult.FILE_MISSING
    }
    val clipUris = granted.ifEmpty { uris }
    val clip = ClipData.newRawUri(null, clipUris.first())
    clipUris.drop(1).forEach { clip.addItem(ClipData.Item(it)) }
    val intent = Intent(Intent.ACTION_SEND_MULTIPLE)
      .setType("image/*")
      .setComponent(ComponentName(LIGHTROOM_PACKAGE, LIGHTROOM_IMPORT_ACTIVITY))
      .putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(uris))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or if (granted.isEmpty()) 0 else Intent.FLAG_GRANT_READ_URI_PERMISSION)
    intent.clipData = clip

    return try {
      ctx.startActivity(intent)
      LightroomOpenResult.OPENED
    } catch (_: ActivityNotFoundException) {
      LightroomOpenResult.NOT_INSTALLED
    }
  }

  private fun requireContext(): Context = context ?: throw IllegalStateException("Not attached to an engine")

  private fun exists(ctx: Context, uri: Uri): Boolean =
    ctx.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns._ID), null, null, null)?.use { it.count > 0 }
      ?: false

  private fun open(ctx: Context, uri: Uri, mimeType: String, grantFlags: Int): LightroomOpenResult {
    val intent = Intent(Intent.ACTION_EDIT)
      .setDataAndType(uri, mimeType)
      .setComponent(ComponentName(LIGHTROOM_PACKAGE, LIGHTROOM_EDIT_ACTIVITY))
      // A new task, because this starts from the application context.
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or grantFlags)

    return try {
      ctx.startActivity(intent)
      LightroomOpenResult.OPENED
    } catch (_: ActivityNotFoundException) {
      LightroomOpenResult.NOT_INSTALLED
    }
  }
}
