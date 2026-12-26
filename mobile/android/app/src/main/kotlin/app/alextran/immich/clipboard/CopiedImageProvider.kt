package app.alextran.immich.clipboard

import android.content.Context
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.core.content.FileProvider
import app.alextran.immich.R
import java.io.File
import java.io.FileNotFoundException

const val COPIED_IMAGE_LIFETIME_MS = 60_000L

private const val DIRECTORY = "clipboard"
private const val AUTHORITY_SUFFIX = ".clipboard"

/**
 * Serves a copied image until its minute is up. The deadline is checked on each read, because Android freezes an app
 * in the background and its timers with it.
 */
class CopiedImageProvider : FileProvider(R.xml.clipboard_paths) {
  override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor? {
    val file = File(directory(context!!), uri.lastPathSegment.orEmpty())
    if (isExpired(file)) {
      file.delete()
      throw FileNotFoundException("The copied image has expired")
    }
    return super.openFile(uri, mode)
  }

  companion object {
    fun directory(context: Context) = File(context.cacheDir, DIRECTORY)

    fun uriFor(context: Context, file: File): Uri =
      getUriForFile(context, context.packageName + AUTHORITY_SUFFIX, file)

    fun isExpired(file: File): Boolean =
      System.currentTimeMillis() - file.lastModified() !in 0 until COPIED_IMAGE_LIFETIME_MS
  }
}
