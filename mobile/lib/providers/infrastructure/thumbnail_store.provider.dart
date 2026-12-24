import 'dart:async';
import 'dart:convert';
import 'dart:isolate';

import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/entities/store.entity.dart';
import 'package:immich_mobile/extensions/platform_extensions.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/platform.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';

/// Long enough for the timeline to have loaded, and for a sync to have brought most of its changes.
const Duration kThumbnailStoreSettle = Duration(seconds: 10);

/// Tells the phone which thumbnails to keep, for as long as it is watched.
final thumbnailStoreProvider = Provider<void>((ref) {
  if (!CurrentPlatform.isAndroid) {
    return;
  }

  final api = ref.watch(thumbnailStoreApiProvider);
  if (!ref.watch(personalSettingProvider(PersonalSetting.storeThumbnails))) {
    unawaited(api.clear());
    return;
  }

  final userIds = ref.watch(timelineUsersProvider).valueOrNull ?? const [];
  if (userIds.isEmpty) {
    return;
  }

  final subscription = ref
      .watch(driftProvider)
      .timelineRepository
      .watchThumbnailsToStore(userIds, settle: kThumbnailStoreSettle)
      // Empty while a full sync refills the library. Logging out clears the store itself.
      .where((thumbnails) => thumbnails.isNotEmpty)
      .listen((thumbnails) async {
        final lines = await Isolate.run(() => utf8.encode(thumbnails));
        final endpoint = Store.tryGet(StoreKey.serverEndpoint);
        if (endpoint != null) {
          await api.want(endpoint, lines);
        }
      });
  ref.onDispose(subscription.cancel);
});
