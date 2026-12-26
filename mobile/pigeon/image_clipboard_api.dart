import 'package:pigeon/pigeon.dart';

@ConfigurePigeon(
  PigeonOptions(
    dartOut: 'lib/platform/image_clipboard_api.g.dart',
    kotlinOut: 'android/app/src/main/kotlin/app/alextran/immich/clipboard/ImageClipboard.g.kt',
    kotlinOptions: KotlinOptions(package: 'app.alextran.immich.clipboard'),
    dartOptions: DartOptions(),
    dartPackageName: 'immich_mobile',
  ),
)
@HostApi()
abstract class ImageClipboardApi {
  /// Moves the image at [path] to where other apps can paste it for one minute. False if it is not an image.
  bool copyForAMinute(String path);
}
