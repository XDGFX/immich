import 'package:pigeon/pigeon.dart';

@ConfigurePigeon(
  PigeonOptions(
    dartOut: 'lib/platform/system_gesture_api.g.dart',
    kotlinOut: 'android/app/src/main/kotlin/app/alextran/immich/gesture/SystemGesture.g.kt',
    kotlinOptions: KotlinOptions(package: 'app.alextran.immich.gesture'),
    dartOptions: DartOptions(),
    dartPackageName: 'immich_mobile',
  ),
)
@HostApi()
abstract class SystemGestureApi {
  /// Keeps the system's back gesture out of one rectangle of the app's view, given in physical pixels.
  void setBackGestureExclusion(int left, int top, int right, int bottom);

  void clearBackGestureExclusion();
}
