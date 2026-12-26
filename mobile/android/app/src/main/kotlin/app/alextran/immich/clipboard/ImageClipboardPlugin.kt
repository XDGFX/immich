package app.alextran.immich.clipboard

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.BitmapFactory
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.view.ViewTreeObserver
import android.webkit.MimeTypeMap
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.embedding.engine.plugins.activity.ActivityAware
import io.flutter.embedding.engine.plugins.activity.ActivityPluginBinding
import java.io.File
import java.util.UUID

private const val CLIP_LABEL = "Immich image"

// ClipDescription.EXTRA_IS_SENSITIVE, which Android 13 added and some keyboards read on earlier versions.
private const val EXTRA_IS_SENSITIVE = "android.content.extra.IS_SENSITIVE"

class ImageClipboardPlugin : FlutterPlugin, ActivityAware, ImageClipboardApi {
  private var context: Context? = null
  private var stopWatchingFocus: (() -> Unit)? = null
  private val handler = Handler(Looper.getMainLooper())
  private val clear = Runnable { clearIfExpired() }

  override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
    context = binding.applicationContext
    ImageClipboardApi.setUp(binding.binaryMessenger, this)
  }

  override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
    ImageClipboardApi.setUp(binding.binaryMessenger, null)
  }

  // Android shows an app the clipboard only while its window has focus, so a clip that expired in the background is
  // cleared on return.
  override fun onAttachedToActivity(binding: ActivityPluginBinding) {
    val decorView = binding.activity.window.decorView
    val listener = ViewTreeObserver.OnWindowFocusChangeListener { hasFocus -> if (hasFocus) clearIfExpired() }
    decorView.viewTreeObserver.addOnWindowFocusChangeListener(listener)
    stopWatchingFocus = { decorView.viewTreeObserver.removeOnWindowFocusChangeListener(listener) }
  }

  override fun onDetachedFromActivity() {
    stopWatchingFocus?.invoke()
    stopWatchingFocus = null
  }

  override fun onReattachedToActivityForConfigChanges(binding: ActivityPluginBinding) = onAttachedToActivity(binding)

  override fun onDetachedFromActivityForConfigChanges() = onDetachedFromActivity()

  override fun copyForAMinute(path: String): Boolean {
    val ctx = context ?: throw IllegalStateException("Not attached to an engine")
    val source = File(path)
    val mimeType = imageMimeType(source) ?: return false

    val directory = CopiedImageProvider.directory(ctx)
    directory.deleteRecursively()
    directory.mkdirs()
    // A new name each time, so an old clip never leads to a newer image.
    val file = File(directory, "${UUID.randomUUID()}.${MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType)}")
    source.copyTo(file)
    source.delete()
    file.setLastModified(System.currentTimeMillis())

    val item = ClipData.Item(CopiedImageProvider.uriFor(ctx, file))
    val clip = ClipData(CLIP_LABEL, arrayOf(mimeType), item)
    clip.description.extras = PersistableBundle().apply { putBoolean(EXTRA_IS_SENSITIVE, true) }
    clipboard(ctx).setPrimaryClip(clip)

    handler.removeCallbacks(clear)
    handler.postDelayed(clear, COPIED_IMAGE_LIFETIME_MS)
    return true
  }

  private fun clearIfExpired() {
    val ctx = context ?: return
    val files = CopiedImageProvider.directory(ctx).listFiles().orEmpty()
    if (files.any { !CopiedImageProvider.isExpired(it) }) {
      return
    }
    files.forEach { it.delete() }

    // The label, unlike the clip itself, can be read without Android announcing a paste.
    val clipboard = clipboard(ctx)
    if (clipboard.primaryClipDescription?.label != CLIP_LABEL) {
      return
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      clipboard.clearPrimaryClip()
    } else {
      clipboard.setPrimaryClip(ClipData.newPlainText(null, ""))
    }
  }

  private fun clipboard(ctx: Context) = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager

  private fun imageMimeType(file: File): String? {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, options)
    return options.outMimeType?.takeIf { it.startsWith("image/") }
  }
}
