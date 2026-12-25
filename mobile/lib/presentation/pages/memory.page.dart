import 'dart:async';
import 'dart:math';

import 'package:auto_route/auto_route.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/memory.model.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/extensions/platform_extensions.dart';
import 'package:immich_mobile/presentation/widgets/memory/memory_view.widget.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_viewer.provider.dart';
import 'package:immich_mobile/providers/haptic_feedback.provider.dart';
import 'package:immich_mobile/providers/infrastructure/memory_notification.provider.dart';
import 'package:immich_mobile/utils/system_ui.utils.dart';
import 'package:immich_mobile/widgets/memories/memory_epilogue.dart';

const _kChangeDuration = Duration(milliseconds: 350);
const _kStartOverDuration = Duration(seconds: 1);

/// How much of a drag past the first memory or the closing page still moves the page.
const _kOverscrollResistance = 0.35;

/// How far up or down the viewer is pulled to close it, when it isn't flicked.
const _kCloseDistance = 150.0;

/// The memories side by side, then a closing page. A tap steps through the photos, a horizontal swipe changes memory,
/// and a swipe up or down closes the viewer.
///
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
    // The memory on show, or the one being moved to. The closing page comes after the last.
    final current = useState(memoryIndex);
    // The photo each memory on screen shows; one that isn't here shows its first.
    final photos = useState(const <int, int>{});
    // The page in the middle of the screen, a fraction between two.
    final position = useAnimationController(
      initialValue: memoryIndex.toDouble(),
      lowerBound: -1,
      upperBound: memories.length + 1,
    );
    final (leftPage, rightPage) = useListenableSelector(
      position,
      () => (max(position.value.floor(), 0), min(position.value.ceil(), memories.length)),
    );
    final dragStart = useRef<double?>(null);
    final isDragCancelled = useRef(false);
    // How far down the viewer is pulled to close it, negative for up.
    final pull = useState(0.0);

    useEffect(() {
      // Memories is an immersive activity
      unawaited(SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersive));
      return () {
        // Clean up to normal edge to edge when we are done
        unawaited(restoreEdgeToEdge());
      };
    }, const []);

    final seenMemoryId = memories[min(current.value, memories.length - 1)].id;
    useEffect(() {
      if (CurrentPlatform.isAndroid) {
        unawaited(ref.read(memoryNotificationServiceProvider).markSeen(seenMemoryId));
      }
      return null;
    }, [seenMemoryId]);

    void forgetOffscreen() => photos.value = {current.value: photos.value[current.value] ?? 0};

    void goTo(int page, {int? photo, Duration duration = _kChangeDuration}) {
      if (page != current.value) {
        ref.read(hapticFeedbackProvider.notifier).mediumImpact();
      }
      if (photo != null) {
        photos.value = {...photos.value, page: photo};
      }
      current.value = page;
      unawaited(
        position.animateTo(page.toDouble(), duration: duration, curve: Curves.easeOutCubic).whenComplete(() {
          if (context.mounted) {
            forgetOffscreen();
          }
        }),
      );
    }

    void step(int delta) {
      if (dragStart.value != null) {
        return;
      }
      // A tap during a change of memory finishes it, then counts from the memory arrived at.
      if (position.isAnimating) {
        position.value = current.value.toDouble();
        forgetOffscreen();
      }
      if (current.value == memories.length) {
        return;
      }

      final photo = (photos.value[current.value] ?? 0) + delta;
      if (photo >= memories[current.value].assets.length) {
        goTo(current.value + 1);
      } else if (photo >= 0) {
        ref.read(hapticFeedbackProvider.notifier).selectionClick();
        photos.value = {current.value: photo};
      } else if (current.value > 0) {
        goTo(current.value - 1, photo: memories[current.value - 1].assets.length - 1);
      }
    }

    void onDragStart(DragStartDetails _) {
      position.stop();
      dragStart.value = position.value;
      isDragCancelled.value = false;
    }

    void onDragUpdate(DragUpdateDetails details) {
      final moved = -details.primaryDelta! / context.width;
      final isPastEnd = position.value + moved < 0 || position.value + moved > memories.length;
      position.value += isPastEnd ? moved * _kOverscrollResistance : moved;
    }

    void onDragEnd(DragEndDetails details) {
      final dragged = position.value - dragStart.value!;
      dragStart.value = null;
      if (isDragCancelled.value) {
        goTo(current.value);
        return;
      }

      final velocity = -details.primaryVelocity!;
      final int page;
      if (velocity.abs() < kMinFlingVelocity) {
        page = position.value.round();
      } else {
        // A flick back against the drag stays where it was.
        page = velocity.sign == dragged.sign ? current.value + velocity.sign.toInt() : current.value;
      }
      goTo(page.clamp(0, memories.length));
    }

    void onPullStart(DragStartDetails _) => isDragCancelled.value = false;

    void onPullUpdate(DragUpdateDetails details) => pull.value += details.primaryDelta!;

    void onPullEnd(DragEndDetails details) {
      final velocity = details.primaryVelocity!;
      final isFlick = velocity.abs() >= kMinFlingVelocity;
      final isClosing = isFlick ? velocity.sign == pull.value.sign : pull.value.abs() > _kCloseDistance;
      if (isClosing && !isDragCancelled.value) {
        unawaited(context.maybePop());
      } else {
        pull.value = 0;
      }
    }

    Widget buildPage(int index) {
      if (index == memories.length) {
        return MemoryEpilogue(onStartOver: () => goTo(0, duration: _kStartOverDuration));
      }
      return MemoryView(
        memory: memories[index],
        photo: photos.value[index] ?? 0,
        isCurrent: index == current.value,
        previousMemory: index > 0 ? memories[index - 1] : null,
        nextMemory: index + 1 < memories.length ? memories[index + 1] : null,
        onStep: step,
      );
    }

    return Scaffold(
      backgroundColor: Colors.black,
      body: SafeArea(
        // Android cancels the touch when it becomes the back gesture. The drag then ends like any other, so note it here.
        child: Listener(
          onPointerCancel: (_) => isDragCancelled.value = true,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onHorizontalDragStart: onDragStart,
            onHorizontalDragUpdate: onDragUpdate,
            onHorizontalDragEnd: onDragEnd,
            onVerticalDragStart: onPullStart,
            onVerticalDragUpdate: onPullUpdate,
            onVerticalDragEnd: onPullEnd,
            child: AnimatedContainer(
              duration: pull.value == 0 ? Durations.short4 : Duration.zero,
              transform: Matrix4.translationValues(0, pull.value, 0),
              child: Stack(
                children: [
                  for (var index = leftPage; index <= rightPage; index++)
                    Positioned.fill(
                      key: ValueKey(index),
                      child: AnimatedBuilder(
                        animation: position,
                        builder: (context, child) =>
                            FractionalTranslation(translation: Offset(index - position.value, 0), child: child),
                        child: RepaintBoundary(child: buildPage(index)),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
