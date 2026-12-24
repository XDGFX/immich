import 'dart:async';
import 'dart:math';

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/memory.model.dart';
import 'package:immich_mobile/extensions/platform_extensions.dart';
import 'package:immich_mobile/presentation/widgets/memory/memory_pager.widget.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_viewer.provider.dart';
import 'package:immich_mobile/providers/haptic_feedback.provider.dart';
import 'package:immich_mobile/providers/infrastructure/memory_notification.provider.dart';
import 'package:immich_mobile/utils/system_ui.utils.dart';
import 'package:immich_mobile/widgets/memories/memory_epilogue.dart';

/// Expects the current asset to be set via [assetViewerProvider] before navigating to this page
@RoutePage()
class MemoryPage extends HookConsumerWidget {
  final List<Memory> memories;
  final int memoryIndex;

  const MemoryPage({required this.memories, required this.memoryIndex, super.key});

  static void setMemory(WidgetRef ref, Memory memory) {
    if (memory.assets.isNotEmpty) {
      ref.read(assetViewerProvider.notifier).setAsset(memory.assets.first);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final currentMemoryIndex = useState(memoryIndex);
    final isChangingMemory = useState(false);
    // The memory a tap is going back to, which opens at its last photo.
    final openAtEnd = useRef<int?>(null);
    const bgColor = Colors.black;

    /// The main vertically scrolling page controller with each list of memories
    final memoryPageController = usePageController(initialPage: memoryIndex);

    useEffect(() {
      // Memories is an immersive activity
      unawaited(SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersive));
      return () {
        // Clean up to normal edge to edge when we are done
        unawaited(restoreEdgeToEdge());
      };
    }, const []);

    // The closing page comes after the last memory, which stays the one seen.
    final seenMemoryId = memories[min(currentMemoryIndex.value, memories.length - 1)].id;
    useEffect(() {
      if (CurrentPlatform.isAndroid) {
        unawaited(ref.read(memoryNotificationServiceProvider).markSeen(seenMemoryId));
      }
      return null;
    }, [seenMemoryId]);

    void goToMemory(int index) {
      if (isChangingMemory.value || index < 0) {
        return;
      }
      isChangingMemory.value = true;
      openAtEnd.value = index < currentMemoryIndex.value ? index : null;
      unawaited(
        memoryPageController
            .animateToPage(index, duration: const Duration(milliseconds: 500), curve: Curves.easeIn)
            .whenComplete(() {
              if (context.mounted) {
                isChangingMemory.value = false;
                openAtEnd.value = null;
              }
            }),
      );
    }

    return NotificationListener<ScrollNotification>(
      onNotification: (ScrollNotification notification) {
        // Calculate OverScroll manually using the number of pixels away from maxScrollExtent
        // maxScrollExtend contains the sum of horizontal pixels of all assets for depth = 1
        // or sum of vertical pixels of all memories for depth = 0
        if (notification is ScrollUpdateNotification) {
          final isEpiloguePage = (memoryPageController.page?.floor() ?? 0) >= memories.length;

          final offset = notification.metrics.pixels;
          if (isEpiloguePage && (offset > notification.metrics.maxScrollExtent + 150)) {
            unawaited(context.maybePop());
            return true;
          }
        }

        return false;
      },
      child: Scaffold(
        backgroundColor: bgColor,
        body: SafeArea(
          child: AbsorbPointer(
            absorbing: isChangingMemory.value,
            child: PageView.builder(
              physics: const BouncingScrollPhysics(parent: AlwaysScrollableScrollPhysics()),
              scrollDirection: Axis.vertical,
              controller: memoryPageController,
              onPageChanged: (pageNumber) {
                ref.read(hapticFeedbackProvider.notifier).mediumImpact();
                currentMemoryIndex.value = pageNumber;
              },
              itemCount: memories.length + 1,
              itemBuilder: (context, mIndex) {
                // Build last page
                if (mIndex == memories.length) {
                  return MemoryEpilogue(
                    onStartOver: () => memoryPageController.animateToPage(
                      0,
                      duration: const Duration(seconds: 1),
                      curve: Curves.easeInOut,
                    ),
                  );
                }

                final memory = memories[mIndex];
                return MemoryPager(
                  memory: memory,
                  initialPage: openAtEnd.value == mIndex ? memory.assets.length - 1 : 0,
                  isCurrent: mIndex == currentMemoryIndex.value,
                  previousMemory: mIndex > 0 ? memories[mIndex - 1] : null,
                  nextMemory: mIndex + 1 < memories.length ? memories[mIndex + 1] : null,
                  onPreviousMemory: () => goToMemory(mIndex - 1),
                  onNextMemory: () => goToMemory(mIndex + 1),
                );
              },
            ),
          ),
        ),
      ),
    );
  }
}
