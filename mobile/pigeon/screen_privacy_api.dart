import 'package:pigeon/pigeon.dart';

@ConfigurePigeon(
  PigeonOptions(
    dartOut: 'lib/platform/screen_privacy_api.g.dart',
    kotlinOut: 'android/app/src/main/kotlin/app/alextran/immich/privacy/ScreenPrivacy.g.kt',
    kotlinOptions: KotlinOptions(package: 'app.alextran.immich.privacy'),
    dartOptions: DartOptions(),
    dartPackageName: 'immich_mobile',
  ),
)
@HostApi()
abstract class ScreenPrivacyApi {
  /// Keeps the app's window out of the recent apps preview, screenshots, recordings and casts of the screen.
  void setPrivate(bool isPrivate);
}
