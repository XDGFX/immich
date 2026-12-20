package app.alextran.immich.sync

import androidx.exifinterface.media.ExifInterface
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

private val creatorTool = Regex("""CreatorTool(?:="|>)([^"<]+)""")

private val readableExtensions = setOf("jpg", "jpeg", "heic", "heif", "png", "webp", "avif", "dng")

private val exifDateTime = DateTimeFormatter.ofPattern("yyyy:MM:dd HH:mm:ss")

private val nothingRead = PlatformMadeBy(software = "")

fun isCameraFolder(path: String): Boolean = path.contains("/DCIM/Camera/")

fun madeByOf(path: String): PlatformMadeBy {
  if (isCameraFolder(path) || File(path).extension.lowercase() !in readableExtensions) {
    return nothingRead
  }
  return try {
    val exif = ExifInterface(path)
    val software = exif.getAttribute(ExifInterface.TAG_SOFTWARE)?.trim()?.takeIf { it.isNotEmpty() }
      ?: exif.getAttribute(ExifInterface.TAG_XMP)?.let { creatorTool.find(it)?.groupValues?.get(1)?.trim() }
      ?: ""
    PlatformMadeBy(software = software, takenAt = if (software.isEmpty()) null else takenAtOf(exif))
  } catch (_: Exception) {
    nothingRead
  }
}

// An app that saves a copy can leave Android's date taken at the moment it saved, so the file's own EXIF says when the
// photo was taken. Without an offset the time is the phone's wall clock.
private fun takenAtOf(exif: ExifInterface): Long? {
  val dateTime = exif.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL)?.trim() ?: return null
  val local = runCatching { LocalDateTime.parse(dateTime, exifDateTime) }.getOrNull() ?: return null
  val offset = exif.getAttribute(ExifInterface.TAG_OFFSET_TIME_ORIGINAL)
    ?.let { runCatching { ZoneOffset.of(it.trim()) }.getOrNull() }
  return (if (offset != null) local.toInstant(offset) else local.atZone(ZoneId.systemDefault()).toInstant()).epochSecond
}
