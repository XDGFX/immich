package app.alextran.immich.sync

import androidx.exifinterface.media.ExifInterface
import java.io.File

private val creatorTool = Regex("""CreatorTool(?:="|>)([^"<]+)""")

private val readableExtensions = setOf("jpg", "jpeg", "heic", "heif", "png", "webp", "avif", "dng")

fun isCameraFolder(path: String): Boolean = path.contains("/DCIM/Camera/")

fun softwareOf(path: String): String {
  if (isCameraFolder(path) || File(path).extension.lowercase() !in readableExtensions) {
    return ""
  }
  return try {
    val exif = ExifInterface(path)
    exif.getAttribute(ExifInterface.TAG_SOFTWARE)?.trim()?.takeIf { it.isNotEmpty() }
      ?: exif.getAttribute(ExifInterface.TAG_XMP)?.let { creatorTool.find(it)?.groupValues?.get(1)?.trim() }
      ?: ""
  } catch (_: Exception) {
    ""
  }
}
