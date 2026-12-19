package app.alextran.immich.lightroom

import android.content.ActivityNotFoundException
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
    val id = mediaId.toLongOrNull() ?: return LightroomOpenResult.FILE_MISSING
    val uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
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

    val uri = FileProvider.getUriForFile(ctx, ctx.packageName + CACHE_PROVIDER_SUFFIX, file)
    return open(ctx, uri, mimeType, Intent.FLAG_GRANT_READ_URI_PERMISSION)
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
