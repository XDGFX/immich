import 'package:pigeon/pigeon.dart';

@ConfigurePigeon(
  PigeonOptions(
    dartOut: 'lib/platform/thumbnail_store_api.g.dart',
    kotlinOut: 'android/app/src/main/kotlin/app/alextran/immich/images/ThumbnailStore.g.kt',
    kotlinOptions: KotlinOptions(package: 'app.alextran.immich.images', includeErrorClass: false),
    dartOptions: DartOptions(),
    dartPackageName: 'immich_mobile',
  ),
)
@HostApi()
abstract class ThumbnailStoreApi {
  /// Makes [thumbnails] the only ones to store, and fetches those missing from [serverEndpoint] while charging on Wi-Fi.
  /// UTF-8, a line each: asset id, ':', thumbhash, ':', and the seconds since the epoch when it was taken. For a face
  /// they are the person id, "face-" with the milliseconds since the epoch when the person last changed, and a time
  /// later than any photo's: the latest are fetched first and deleted last.
  void want(String serverEndpoint, Uint8List thumbnails);

  /// Deletes every stored thumbnail, and stores no more until [want] is called.
  @async
  void clear();
}
