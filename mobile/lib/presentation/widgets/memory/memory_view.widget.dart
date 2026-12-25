import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/memory.model.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/presentation/widgets/images/image_holder.dart';
import 'package:immich_mobile/presentation/widgets/images/image_provider.dart';
import 'package:immich_mobile/presentation/widgets/images/thumb_hash_provider.dart';
import 'package:immich_mobile/presentation/widgets/memory/memory_bottom_info.widget.dart';
import 'package:immich_mobile/presentation/widgets/memory/memory_card.widget.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_viewer.provider.dart';
import 'package:immich_mobile/utils/system_ui.utils.dart';
import 'package:immich_mobile/widgets/memories/memory_progress_indicator.dart';

/// Photos past the next one whose thumbnails are loaded, so that quick taps never reach an empty page.
const _kThumbnailsAhead = 3;

/// One memory, showing the [photo]th of its photos. A tap on the right or left half asks [onStep] for the next or previous.
class MemoryView extends HookConsumerWidget {
  final Memory memory;
  final int photo;

  /// Whether this memory, and not the one before or after it, is the one on show.
  final bool isCurrent;

  final Memory? previousMemory;
  final Memory? nextMemory;
  final ValueChanged<int> onStep;

  const MemoryView({
    required this.memory,
    required this.photo,
    required this.isCurrent,
    required this.onStep,
    this.previousMemory,
    this.nextMemory,
    super.key,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final images = useMemoized(ImageHolder.new);
    final assets = memory.assets;
    final asset = assets[photo];
    final size = context.sizeData;

    useEffect(() => images.dispose, [images]);

    useEffect(() {
      images.hold(_imagesAround(size));
      return null;
    }, [photo, size, memory, previousMemory, nextMemory]);

    useEffect(() {
      if (isCurrent) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (context.mounted) {
            ref.read(assetViewerProvider.notifier).setAsset(asset);
          }
        });
      }
      return null;
    }, [isCurrent, asset]);

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.only(left: 24.0, right: 24.0, top: 8.0, bottom: 2.0),
          child: MemoryProgressIndicator(ticks: assets.length, value: (photo + 1) / assets.length),
        ),
        Expanded(
          child: Stack(
            children: [
              Positioned.fill(
                child: MemoryCard(
                  key: ValueKey(asset.id),
                  asset: asset,
                  memory: memory,
                  showTitle: photo == 0,
                  isCurrent: isCurrent,
                ),
              ),
              Positioned.fill(
                child: Row(
                  children: [
                    for (final delta in const [-1, 1])
                      Expanded(
                        child: GestureDetector(behavior: HitTestBehavior.translucent, onTap: () => onStep(delta)),
                      ),
                  ],
                ),
              ),
              Positioned(
                top: 8,
                left: 8,
                child: MaterialButton(
                  minWidth: 0,
                  onPressed: () {
                    // auto_route doesn't invoke pop scope, so
                    // turn off full screen mode here
                    // https://github.com/Milad-Akarie/auto_route_library/issues/1799
                    unawaited(context.maybePop());
                    unawaited(restoreEdgeToEdge());
                  },
                  shape: const CircleBorder(),
                  color: Colors.white.withValues(alpha: 0.2),
                  elevation: 0,
                  child: const Icon(Icons.close_rounded, color: Colors.white),
                ),
              ),
              if (asset.isVideo)
                Positioned(bottom: 24, right: 32, child: Icon(Icons.videocam_outlined, color: Colors.grey[200])),
            ],
          ),
        ),
        MemoryBottomInfo(memory: memory, asset: asset),
      ],
    );
  }

  /// The photo on show, those a tap or a swipe leads to, then thumbnails of what quick taps could reach.
  List<ImageProvider> _imagesAround(Size size) {
    final assets = memory.assets;
    final current = assets[photo];
    final next = photo + 1 < assets.length ? assets[photo + 1] : null;
    final previous = photo > 0 ? assets[photo - 1] : previousMemory?.assets.lastOrNull;
    final otherMemories = [?nextMemory?.assets.firstOrNull, ?previousMemory?.assets.firstOrNull];

    return [
      getFullImageProvider(current, size: size),
      for (final asset in [current, ?next, ?previous]) ...[
        ?_backdrop(asset),
        ...getPreloadImageProviders(asset, size: size),
      ],
      for (final asset in otherMemories) ...[
        ?_backdrop(asset),
        ...getPreloadImageProviders(asset, size: size, allowOriginal: false),
      ],
      for (final asset in assets.skip(photo + 2).take(_kThumbnailsAhead)) ...[
        ?_backdrop(asset),
        ?getThumbnailImageProvider(asset),
      ],
    ];
  }

  ImageProvider? _backdrop(RemoteAsset asset) =>
      asset.thumbHash == null ? null : ThumbHashProvider(thumbHash: asset.thumbHash!);
}
