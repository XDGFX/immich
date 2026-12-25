import 'package:flutter/foundation.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/infrastructure/repositories/screen_privacy.repository.dart';
import 'package:immich_mobile/platform/screen_privacy_api.g.dart';

final screenPrivacyProvider = Provider(
  (ref) => ScreenPrivacyRepository(defaultTargetPlatform == TargetPlatform.android ? ScreenPrivacyApi() : null),
);
