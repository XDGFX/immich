import 'package:flutter/foundation.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/infrastructure/repositories/back_gesture_exclusion.repository.dart';
import 'package:immich_mobile/platform/system_gesture_api.g.dart';

final backGestureExclusionProvider = Provider(
  (ref) => BackGestureExclusionRepository(defaultTargetPlatform == TargetPlatform.android ? SystemGestureApi() : null),
);
