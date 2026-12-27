import 'package:pigeon/pigeon.dart';

@ConfigurePigeon(
  PigeonOptions(
    dartOut: 'lib/platform/media_file_api.g.dart',
    kotlinOut: 'android/app/src/main/kotlin/app/alextran/immich/media/MediaFile.g.kt',
    kotlinOptions: KotlinOptions(package: 'app.alextran.immich.media'),
    dartOptions: DartOptions(),
    dartPackageName: 'immich_mobile',
  ),
)
/// Puts [bytes] where the file has [length] bytes from [position].
class PlatformFilePatch {
  final int position;
  final int length;
  final Uint8List bytes;

  const PlatformFilePatch({required this.position, required this.length, required this.bytes});
}

class PatchedMedia {
  // Seconds since epoch
  final int updatedAt;
  final int width;
  final int height;

  const PatchedMedia({required this.updatedAt, required this.width, required this.height});
}

@HostApi()
abstract class MediaFileApi {
  /// Asks to change these files, which Android does with a dialog unless Immich may manage media. False if refused.
  @async
  bool requestWrite(List<String> mediaIds);

  /// Changes a file that will then have the SHA-1 [checksum], in base64. Fails, leaving the file as it was, if it won't.
  @async
  PatchedMedia patch(String mediaId, List<PlatformFilePatch> patches, String checksum);
}
