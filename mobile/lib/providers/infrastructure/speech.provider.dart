import 'package:flutter/foundation.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/platform/speech_api.g.dart';

final speechApiProvider = Provider((_) => SpeechApi());

/// Whether the phone can turn speech into text.
final canListenProvider = FutureProvider(
  (ref) async => defaultTargetPlatform == TargetPlatform.android && await ref.watch(speechApiProvider).isAvailable(),
);
