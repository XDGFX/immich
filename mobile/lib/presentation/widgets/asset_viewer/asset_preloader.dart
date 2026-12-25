import 'dart:async';

import 'package:flutter/material.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/presentation/widgets/images/image_holder.dart';
import 'package:immich_mobile/presentation/widgets/images/image_provider.dart';

class AssetPreloader {
  final TimelineService timelineService;
  final bool Function() mounted;

  Timer? _timer;
  final _images = ImageHolder();

  AssetPreloader({required this.timelineService, required this.mounted});

  /// Preloads adjacent images with the current thumbnail size.
  void preload(int index, Size size, {Size? thumbnailSize}) {
    unawaited(timelineService.preloadAssets(index));
    _timer?.cancel();
    _timer = Timer(Durations.medium4, () async {
      if (!mounted()) {
        return;
      }
      final (prev, next) = await (
        timelineService.getAssetAsync(index - 1),
        timelineService.getAssetAsync(index + 1),
      ).wait;
      if (!mounted()) {
        return;
      }
      _images.hold([
        for (final asset in [prev, next])
          if (asset != null) ...getPreloadImageProviders(asset, size: size, remoteThumbnailSize: thumbnailSize),
      ]);
    });
  }

  void dispose() {
    _timer?.cancel();
    _images.dispose();
  }
}
