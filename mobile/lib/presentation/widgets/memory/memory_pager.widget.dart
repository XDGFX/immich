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
import 'package:immich_mobile/providers/haptic_feedback.provider.dart';
import 'package:immich_mobile/utils/system_ui.utils.dart';
import 'package:immich_mobile/widgets/memories/memory_progress_indicator.dart';

/// Photos past the next one whose thumbnails are loaded, so that quick taps never reach an empty page.
const _kThumbnailsAhead = 3;

/// The photos of one memory. A tap jumps to the next or previous one; a swipe follows the finger.
class MemoryPager extends HookConsumerWidget {
  final Memory memory;

  /// The photo shown first; later changes have no effect.
  final int initialPage;

  /// Whether this memory, and not the one before or after it, is the one on show.
  final bool isCurrent;

  final Memory? previousMemory;
  final Memory? nextMemory;
  final VoidCallback onPreviousMemory;
  final VoidCallback onNextMemory;

  const MemoryPager({
    required this.memory,
    required this.isCurrent,
    required this.onPreviousMemory,
    required this.onNextMemory,
    this.initialPage = 0,
    this.previousMemory,
    this.nextMemory,
    super.key,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final controller = usePageController(initialPage: initialPage);
    final page = useState(initialPage);
    final images = useMemoized(ImageHolder.new);
    final assets = memory.assets;
    final asset = assets[page.value];
    final size = context.sizeData;

    useEffect(() => images.dispose, [images]);

    useEffect(() {
      images.hold(_imagesAround(page.value, size));
      return null;
    }, [page.value, size, memory, previousMemory, nextMemory]);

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

    void step(int delta) {
      // The controller moves at once, so taps within one frame add up.
      final target = controller.page!.round() + delta;
      if (target < 0) {
        onPreviousMemory();
      } else if (target >= assets.length) {
        onNextMemory();
      } else {
        controller.jumpToPage(target);
      }
    }

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.only(left: 24.0, right: 24.0, top: 8.0, bottom: 2.0),
          child: MemoryProgressIndicator(ticks: assets.length, value: (page.value + 1) / assets.length),
        ),
        Expanded(
          child: Stack(
            children: [
              PageView.builder(
                physics: const BouncingScrollPhysics(parent: AlwaysScrollableScrollPhysics()),
                controller: controller,
                onPageChanged: (index) {
                  ref.read(hapticFeedbackProvider.notifier).selectionClick();
                  page.value = index;
                },
                itemCount: assets.length,
                itemBuilder: (context, index) => ColoredBox(
                  color: Colors.black,
                  child: MemoryCard(
                    asset: assets[index],
                    memory: memory,
                    showTitle: index == 0,
                    isCurrent: isCurrent && index == page.value,
                  ),
                ),
              ),
              // Outside the page view, which ignores taps on its pages while a swipe settles.
              Positioned.fill(
                child: Row(
                  children: [
                    for (final delta in const [-1, 1])
                      Expanded(
                        child: GestureDetector(behavior: HitTestBehavior.translucent, onTap: () => step(delta)),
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

  /// The photo at [page] and the one either side in full, then thumbnails of what quick taps or a swipe could reach.
  List<ImageProvider> _imagesAround(int page, Size size) {
    final assets = memory.assets;
    final current = assets[page];
    final next = page + 1 < assets.length ? assets[page + 1] : nextMemory?.assets.firstOrNull;
    final previous = page > 0 ? assets[page - 1] : previousMemory?.assets.lastOrNull;
    final further = [
      ...assets.skip(page + 2).take(_kThumbnailsAhead),
      ?nextMemory?.assets.firstOrNull,
      ?previousMemory?.assets.firstOrNull,
    ];

    return [
      getFullImageProvider(current, size: size),
      for (final asset in [current, ?next, ?previous]) ...[
        ?_backdrop(asset),
        ...getPreloadImageProviders(asset, size: size),
      ],
      for (final asset in further) ...[?_backdrop(asset), ?getThumbnailImageProvider(asset)],
    ];
  }

  ImageProvider? _backdrop(RemoteAsset asset) =>
      asset.thumbHash == null ? null : ThumbHashProvider(thumbHash: asset.thumbHash!);
}
