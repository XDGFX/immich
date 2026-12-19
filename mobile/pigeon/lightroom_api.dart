import 'package:pigeon/pigeon.dart';

@ConfigurePigeon(
  PigeonOptions(
    dartOut: 'lib/platform/lightroom_api.g.dart',
    kotlinOut: 'android/app/src/main/kotlin/app/alextran/immich/lightroom/Lightroom.g.kt',
    kotlinOptions: KotlinOptions(package: 'app.alextran.immich.lightroom'),
    dartOptions: DartOptions(),
    dartPackageName: 'immich_mobile',
  ),
)
enum LightroomOpenResult { opened, notInstalled, fileMissing }

@HostApi()
abstract class LightroomApi {
  /// Opens the device image with MediaStore id [mediaId] in Lightroom's editor.
  LightroomOpenResult openDeviceImage(String mediaId, String mimeType);

  /// Opens a file in the app's cache in Lightroom's editor.
  LightroomOpenResult openCachedFile(String path, String mimeType);
}
