import 'package:pigeon/pigeon.dart';

@ConfigurePigeon(
  PigeonOptions(
    dartOut: 'lib/platform/speech_api.g.dart',
    kotlinOut: 'android/app/src/main/kotlin/app/alextran/immich/speech/Speech.g.kt',
    kotlinOptions: KotlinOptions(package: 'app.alextran.immich.speech'),
    dartOptions: DartOptions(),
    dartPackageName: 'immich_mobile',
  ),
)
@HostApi()
abstract class SpeechApi {
  /// Whether the phone has an app that turns speech into text.
  bool isAvailable();

  /// What was said to that app, or null if it was closed or heard nothing.
  @async
  String? listen();
}
