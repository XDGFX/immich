import 'dart:async';
import 'dart:math' as math;

import 'package:auto_route/auto_route.dart';
import 'package:collection/collection.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/events.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/utils/event_stream.dart';
import 'package:immich_mobile/extensions/asyncvalue_extensions.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/presentation/widgets/action_buttons/download_status_floating_button.widget.dart';
import 'package:immich_mobile/presentation/widgets/bottom_sheet/general_bottom_sheet.widget.dart';
import 'package:immich_mobile/presentation/widgets/navigation/floating_tab_bar.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/constants.dart';
import 'package:immich_mobile/presentation/widgets/timeline/multi_select_status_button.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/recency_scrubber.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrubber.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/segment.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/sliver_segmented_list.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.state.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline_drag_selection.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline_pinch_zoom.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/readonly_mode.provider.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/providers/system_occlusions.provider.dart';
import 'package:immich_mobile/providers/timeline/multiselect.provider.dart';
import 'package:immich_mobile/routing/app_navigation_observer.dart';
import 'package:immich_mobile/widgets/common/immich_sliver_app_bar.dart';
import 'package:immich_mobile/widgets/common/selection_sliver_app_bar.dart';

class Timeline extends ConsumerWidget {
  const Timeline({
    super.key,
    this.topSliverWidget,
    this.bottomSliverWidget,
    this.showStorageIndicator = false,
    this.withStack = false,
    this.appBar = const ImmichSliverAppBar(floating: true, pinned: false, snap: false),
    this.bottomSheet = const GeneralBottomSheet(minChildSize: 0.23),
    this.groupBy,
    this.withScrubber = true,
    this.snapToMonth = true,
    this.readOnly = false,
    this.persistentBottomBar = false,
    this.loadingWidget,
    this.initialScrollOffset = 0,
    this.onScrolled,
    this.onShown,
  });

  final Widget? topSliverWidget;
  final Widget? bottomSliverWidget;
  final bool showStorageIndicator;
  final double initialScrollOffset;

  /// Called with the scroll offset whenever it changes.
  final ValueChanged<double>? onScrolled;
  final Widget? appBar;
  final Widget? bottomSheet;
  final bool withStack;
  final GroupAssetsBy? groupBy;
  final bool withScrubber;
  final bool snapToMonth;
  final bool readOnly;
  final bool persistentBottomBar;
  final Widget? loadingWidget;

  /// Called after the first frame that lays out the timeline's data.
  final VoidCallback? onShown;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final columnCount = ref.watch(appConfigProvider.select((config) => config.timeline.tilesPerRow));
    final timelineService = ref.watch(timelineServiceProvider);
    return LayoutBuilder(
      builder: (_, constraints) {
        return ProviderScope(
          key: ObjectKey(timelineService),
          overrides: [
            // overrideWithValue keeps the scoped args in sync with the latest constraints on rebuilds,
            // a function override would stay locked to the first frame's constraints for the whole session
            timelineArgsProvider.overrideWithValue(
              TimelineArgs(
                maxWidth: constraints.maxWidth,
                maxHeight: constraints.maxHeight,
                columnCount: columnCount,
                showStorageIndicator: showStorageIndicator,
                withStack: withStack,
                groupBy: groupBy,
              ),
            ),
            if (readOnly) readonlyModeProvider.overrideWith(() => _AlwaysReadOnlyNotifier()),
          ],
          child: _SliverTimeline(
            topSliverWidget: topSliverWidget,
            bottomSliverWidget: bottomSliverWidget,
            appBar: appBar,
            bottomSheet: bottomSheet,
            withScrubber: withScrubber,
            persistentBottomBar: persistentBottomBar,
            snapToMonth: snapToMonth,
            maxWidth: constraints.maxWidth,
            loadingWidget: loadingWidget,
            initialScrollOffset: initialScrollOffset,
            onScrolled: onScrolled,
            onShown: onShown,
          ),
        );
      },
    );
  }
}

class _AlwaysReadOnlyNotifier extends ReadOnlyModeNotifier {
  @override
  bool build() => true;

  @override
  void setReadonlyMode(bool value) {}

  @override
  void toggleReadonlyMode() {}
}

class _SliverTimeline extends ConsumerStatefulWidget {
  const _SliverTimeline({
    this.topSliverWidget,
    this.bottomSliverWidget,
    this.appBar,
    this.bottomSheet,
    this.withScrubber = true,
    this.persistentBottomBar = false,
    this.snapToMonth = true,
    this.maxWidth,
    this.loadingWidget,
    this.initialScrollOffset = 0,
    this.onScrolled,
    this.onShown,
  });

  final Widget? topSliverWidget;
  final Widget? bottomSliverWidget;
  final Widget? appBar;
  final Widget? bottomSheet;
  final bool withScrubber;
  final bool persistentBottomBar;
  final bool snapToMonth;
  final double? maxWidth;
  final Widget? loadingWidget;
  final double initialScrollOffset;
  final ValueChanged<double>? onScrolled;
  final VoidCallback? onShown;

  @override
  ConsumerState createState() => _SliverTimelineState();
}

class _SliverTimelineState extends ConsumerState<_SliverTimeline> with WidgetsBindingObserver {
  late final ScrollController _scrollController;
  final _segmentedListKey = GlobalKey();
  StreamSubscription? _eventSubscription;

  int? _restoreAssetIndex;
  bool _shownReported = false;
  Timer? _scrollIdle;
  TimelineService? _held;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _scrollController = ScrollController(
      initialScrollOffset: widget.initialScrollOffset,
      onAttach: _restoreAssetPosition,
    )..addListener(_reportScroll);
    _eventSubscription = EventStream.shared.listen(_onEvent);

    ref.listenManual(multiSelectProvider.select((s) => s.isEnabled), _onMultiSelectionToggled);
    ref.listenManual(timelineSegmentProvider, (before, after) {
      final (previous, next) = (before?.valueOrNull, after.valueOrNull);
      if (previous != null && next != null) {
        _keepTopTileInPlace(previous, next);
      }
    });
  }

  @override
  void didUpdateWidget(covariant _SliverTimeline oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.maxWidth != oldWidget.maxWidth) {
      // The updated args already regenerate the segments, only remember the scroll position to restore it afterwards
      final segments = ref.read(timelineSegmentProvider).valueOrNull;
      if (segments != null && _scrollController.hasClients) {
        _restoreAssetIndex = _getCurrentAssetIndex(segments);
      }
    }
  }

  // Capture iOS status bar tap
  @override
  void handleStatusBarTap() {
    // Routes may be pushed non-opaquely on top of the timeline (such as the asset viewer), or the timeline
    // may be in a background tab. In either case, `handleStatusBarTap()` still fires
    // Make sure the timeline is the primary route before scrolling to the top
    final routeData = context.findAncestorWidgetOfExactType<RouteDataScope>()?.routeData;
    // The tap is generated async, so it can arrive after a route pop has started (due to a back button or similar)
    // Check if route is alive and not exiting before taking action
    final observers = Navigator.maybeOf(context)?.widget.observers ?? const <NavigatorObserver>[];
    final isRouteTransitioning = observers.whereType<TransitioningRouteObserver>().any(
      (observer) => observer.hasTransitioningRoute,
    );

    if (ModalRoute.of(context)?.isCurrent == true && routeData?.isActive == true && !isRouteTransitioning) {
      _scrollToTop();
    }
  }

  void _onEvent(Event event) {
    switch (event) {
      case ScrollToTopEvent():
        _scrollToTop();
      case final ScrollToDateEvent scrollToDateEvent:
        _scrollToDate(scrollToDateEvent.date);
      case ViewerClosedEvent(:final asset):
        final routeData = context.findAncestorWidgetOfExactType<RouteDataScope>()?.routeData;
        final tile = ref.read(groupedTimelineProvider)?.groups().coverOf(asset) ?? asset;
        final index = ref.read(timelineServiceProvider).getIndex(tile.heroTag);
        if (routeData != null && routeData.router.root.topRoute == routeData && index != null) {
          _scrollToAssetIfOffScreen(index);
        }
      case TimelineReloadEvent():
        setState(() {});
      default:
        break;
    }
  }

  void _reportScroll() {
    if (_scrollController.positions.length == 1) {
      widget.onScrolled?.call(_scrollController.offset);
    }
  }

  void _restoreAssetPosition(_) {
    if (_restoreAssetIndex == null) {
      return;
    }

    final asyncSegments = ref.read(timelineSegmentProvider);
    asyncSegments.whenData((segments) {
      final targetOffset = _getAssetRowPosition(segments, _restoreAssetIndex!)?.top;
      if (targetOffset != null) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) {
            _scrollController.jumpTo(targetOffset.clamp(0.0, _scrollController.position.maxScrollExtent));
          }
        });
      }
    });
    _restoreAssetIndex = null;
  }

  ({double top, double bottom})? _getAssetRowPosition(List<Segment> segments, int assetIndex) {
    final targetSegment = segments.firstWhereOrNull(
      (segment) => assetIndex < segment.firstAssetIndex + segment.bucket.assetCount,
    );
    if (targetSegment == null) {
      return null;
    }

    final assetIndexInSegment = assetIndex - targetSegment.firstAssetIndex;
    final columnCount = ref.read(timelineArgsProvider).columnCount;
    final rowIndexInSegment = (assetIndexInSegment / columnCount).floor();
    final targetRowIndex = targetSegment.firstIndex + 1 + rowIndexInSegment;
    return (
      top: targetSegment.indexToLayoutOffset(targetRowIndex),
      bottom: targetSegment.indexToLayoutOffset(targetRowIndex + 1) - targetSegment.spacing,
    );
  }

  void _scrollToAssetIfOffScreen(int index) {
    final row = _getAssetRowPosition(ref.read(timelineSegmentProvider).valueOrNull ?? const [], index);
    if (row == null) {
      return;
    }

    final list = _segmentedListKey.currentContext?.findRenderObject() as RenderSliver?;
    if (list == null) {
      return;
    }

    final position = _scrollController.position;
    final topInset = math.max(list.constraints.overlap, context.padding.top);
    final bottomInset = context.padding.bottom;
    final top = list.constraints.precedingScrollExtent + row.top;
    final visibleTop = position.pixels + topInset;
    final bottom = list.constraints.precedingScrollExtent + row.bottom;
    final visibleBottom = position.pixels + position.viewportDimension - bottomInset;
    if (top >= visibleTop && bottom <= visibleBottom) {
      return;
    }

    final target = top < visibleTop ? top - topInset : bottom - position.viewportDimension + bottomInset;
    _scrollController.jumpTo(target.clamp(0.0, position.maxScrollExtent));
  }

  void _scrollSegmentToTop(Segment segment) {
    if (segment.firstIndex == 0) {
      _scrollController.jumpTo(0);
      return;
    }

    final list = _segmentedListKey.currentContext?.findRenderObject() as RenderSliver?;
    if (list == null) {
      return;
    }

    final header = Rect.fromLTWH(0, segment.startOffset, 0, 0);
    final headerBelowPinnedBars = RenderAbstractViewport.of(list).getOffsetToReveal(list, 0, rect: header).offset;
    final headerTop = list.constraints.precedingScrollExtent + segment.startOffset;
    final headerBelowTopBars = headerTop - math.max(list.constraints.overlap, context.padding.top);
    final headerBelowStatusBar = headerTop - context.padding.top;
    final scrollsUp = headerBelowTopBars < _scrollController.position.pixels;
    final target = math.min(headerBelowPinnedBars, scrollsUp ? headerBelowTopBars : headerBelowStatusBar);
    _scrollController.jumpTo(target.clamp(0.0, _scrollController.position.maxScrollExtent));
  }

  /// Moves the scroll with the tile at its top when [after] puts that tile elsewhere, as photos arriving above it do.
  /// At the start of the timeline the new photos show instead.
  void _keepTopTileInPlace(List<Segment> before, List<Segment> after) {
    final list = _segmentedListKey.currentContext?.findRenderObject() as RenderSliver?;
    if (list == null || !_scrollController.hasClients || _restoreAssetIndex != null) {
      return;
    }
    final scrolled = _scrollController.offset - list.constraints.precedingScrollExtent;
    final segment = scrolled <= 0 ? null : before.findByOffset(scrolled);
    final bucket = segment?.bucket;
    if (segment == null || bucket is! TileBucket) {
      return;
    }

    final columnCount = ref.read(timelineArgsProvider).columnCount;
    final row = math.max(0, segment.getMinChildIndexForScrollOffset(scrolled) - segment.firstIndex - 1);
    final indexInBucket = row * columnCount;
    final moved = after.firstWhereOrNull((s) => s.bucket is TileBucket && (s.bucket as TileBucket).date == bucket.date);
    if (moved == null || indexInBucket >= bucket.tiles.length) {
      return;
    }
    final tile = bucket.tiles[indexInBucket];
    final movedIndex = (moved.bucket as TileBucket).tiles.indexWhere(tile.isSameTile);
    if (movedIndex < 0) {
      return;
    }

    final top = _getAssetRowPosition(before, segment.firstAssetIndex + indexInBucket)?.top;
    final movedTop = _getAssetRowPosition(after, moved.firstAssetIndex + movedIndex)?.top;
    if (top != null && movedTop != null && movedTop != top) {
      _scrollController.position.correctBy(movedTop - top);
    }
  }

  void _onMultiSelectionToggled(_, bool isEnabled) {
    EventStream.shared.emit(MultiSelectToggleEvent(isEnabled));
  }

  int? _getCurrentAssetIndex(List<Segment> segments) {
    final currentOffset = _scrollController.offset.clamp(0.0, _scrollController.position.maxScrollExtent);
    final segment = segments.findByOffset(currentOffset) ?? segments.lastOrNull;
    int? targetAssetIndex;
    if (segment != null) {
      final rowIndex = segment.getMinChildIndexForScrollOffset(currentOffset);
      if (rowIndex > segment.firstIndex) {
        final rowIndexInSegment = rowIndex - (segment.firstIndex + 1);
        final assetsPerRow = ref.read(timelineArgsProvider).columnCount;
        final assetIndexInSegment = rowIndexInSegment * assetsPerRow;
        targetAssetIndex = segment.firstAssetIndex + assetIndexInSegment;
      } else {
        targetAssetIndex = segment.firstAssetIndex;
      }
    }
    return targetAssetIndex;
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _scrollIdle?.cancel();
    _release();
    _scrollController.dispose();
    unawaited(_eventSubscription?.cancel());
    super.dispose();
  }

  void _release() {
    _held?.hold(false);
    _held = null;
  }

  /// Track whether the timeline is moving fast enough to defer per-row asset loading
  bool _onScrollVelocityNotification(ScrollNotification notification) {
    // Only consider the primary timeline ScrollView (no nested views)
    if (notification.depth != 0) {
      return false;
    }
    if (notification is ScrollEndNotification) {
      _scrollIdle?.cancel();
      // A jump, as from the scrubber, ends its scroll at once, with the next soon after
      _scrollIdle = Timer(kTimelineSettleDelay, _release);
      return false;
    }
    if (notification is! ScrollUpdateNotification) {
      return false;
    }
    _scrollIdle?.cancel();
    final timeline = ref.read(timelineServiceProvider);
    timeline.hold(true);
    _held = timeline;

    // Use Flutter's built in fast velocity tracking
    if (_scrollController.position.recommendDeferredLoading(context)) {
      // Not until the scroll ends: the timeline scrubber jumps from position to position, which ends a scroll each time
      ref.read(timelineStateProvider.notifier).moveFast();
    }
    return false;
  }

  void _scrollToTop() {
    if (!_scrollController.hasClients) {
      return;
    }

    _scrollController.animateTo(0, duration: const Duration(milliseconds: 250), curve: Curves.easeInOut);
  }

  void _scrollToDate(DateTime date) {
    final asyncSegments = ref.read(timelineSegmentProvider);
    asyncSegments.whenData((segments) {
      // Find the segment that contains assets from the target date
      final targetSegment = segments.firstWhereOrNull((segment) {
        if (segment.bucket is TimeBucket) {
          final segmentDate = (segment.bucket as TimeBucket).date;
          // Check if the segment date matches the target date (year, month, day)
          return segmentDate.year == date.year && segmentDate.month == date.month && segmentDate.day == date.day;
        }
        return false;
      });

      // If exact date not found, try to find the closest month
      final fallbackSegment =
          targetSegment ??
          segments.firstWhereOrNull((segment) {
            if (segment.bucket is TimeBucket) {
              final segmentDate = (segment.bucket as TimeBucket).date;
              return segmentDate.year == date.year && segmentDate.month == date.month;
            }
            return false;
          });

      if (fallbackSegment != null && _scrollController.hasClients) {
        _scrollSegmentToTop(fallbackSegment);
      }
    });
  }

  void _reportShown() {
    final onShown = widget.onShown;
    if (onShown == null || _shownReported) {
      return;
    }
    _shownReported = true;
    WidgetsBinding.instance.addPostFrameCallback((_) => onShown());
  }

  @override
  Widget build(BuildContext _) {
    final asyncSegments = ref.watch(timelineSegmentProvider);
    final maxHeight = ref.watch(timelineArgsProvider.select((args) => args.maxHeight));
    final isSelectionMode = ref.watch(multiSelectProvider.select((s) => s.forceEnable));
    final isMultiSelectEnabled = ref.watch(multiSelectProvider.select((s) => s.isEnabled));
    final systemOcclusions = ref.watch(systemOcclusionsProvider);
    final isMultiSelectStatusVisible = !isSelectionMode && isMultiSelectEnabled;
    final isBottomWidgetVisible =
        widget.bottomSheet != null && (isMultiSelectStatusVisible || widget.persistentBottomBar);
    final smoothScrubbing = ref.watch(appConfigProvider.select((config) => config.timeline.smoothScrubbing));
    final snapToMonth = widget.snapToMonth && !smoothScrubbing;
    final recencyScrubber = ref.watch(personalSettingProvider(PersonalSetting.recencyScrubber));

    return PopScope(
      canPop: !isMultiSelectEnabled,
      onPopInvokedWithResult: (_, _) {
        if (isMultiSelectEnabled) {
          ref.read(multiSelectProvider.notifier).reset();
        }
      },
      child: BackButtonListener(
        onBackButtonPressed: () async {
          if (!isMultiSelectEnabled) {
            return false;
          }
          ref.read(multiSelectProvider.notifier).reset();
          return true;
        },
        child: PrimaryScrollController(
          controller: _scrollController,
          child: Scaffold(
            // This removes the built in Scaffold `handleStatusBarTap` implementation, preventing duplicate
            // events when we provide our own
            primary: false,
            resizeToAvoidBottomInset: false,
            floatingActionButton: Padding(
              padding: EdgeInsets.only(bottom: bottomOverlayInset(MediaQuery.of(context))),
              child: const DownloadStatusFloatingButton(),
            ),
            body: asyncSegments.widgetWhen(
              onLoading: widget.loadingWidget != null ? () => widget.loadingWidget! : null,
              onData: (segments) {
                _reportShown();
                final childCount = (segments.lastOrNull?.lastIndex ?? -1) + 1;
                final systemUiOverScrubber = _systemUiOverScrubber(context, systemOcclusions, maxHeight);
                final appBarHeight = ImmichSliverAppBar.toolbarHeightOf(isSelectionMode ? null : widget.appBar);
                final topPadding = math.max(
                  context.padding.top + (widget.appBar == null ? 0 : appBarHeight) + 10,
                  systemUiOverScrubber.top,
                );

                const bottomSheetOpenModifier = 120.0;
                final contentBottomPadding =
                    context.padding.bottom + (isMultiSelectEnabled ? bottomSheetOpenModifier : 0);
                final scrubberBottomPadding =
                    math.max(contentBottomPadding, systemUiOverScrubber.bottom) + kScrubberThumbHeight;

                return TimelinePinchZoom(
                  onColumnCountWillChange: () {
                    final targetAssetIndex = _getCurrentAssetIndex(segments);
                    setState(() {
                      _restoreAssetIndex = targetAssetIndex;
                    });
                  },
                  child: TimelineDragSelection(
                    builder: (physics) {
                      final grid = CustomScrollView(
                        primary: true,
                        physics: physics,
                        scrollCacheExtent: .pixels(maxHeight * 2),
                        slivers: [
                          if (isSelectionMode)
                            const SelectionSliverAppBar()
                          else if (widget.appBar != null)
                            widget.appBar!,
                          if (widget.topSliverWidget != null) widget.topSliverWidget!,
                          SliverSegmentedList(
                            key: _segmentedListKey,
                            segments: segments,
                            delegate: SliverChildBuilderDelegate(
                              (ctx, index) {
                                if (index >= childCount) {
                                  return null;
                                }
                                final segment = segments.findByIndex(index);
                                return segment?.builder(ctx, index) ?? const SizedBox.shrink();
                              },
                              childCount: childCount,
                              addAutomaticKeepAlives: false,
                              // We add repaint boundary around tiles, so skip the auto boundaries
                              addRepaintBoundaries: false,
                            ),
                          ),
                          if (widget.bottomSliverWidget != null) widget.bottomSliverWidget!,
                          SliverPadding(padding: EdgeInsets.only(bottom: contentBottomPadding)),
                        ],
                      );

                      final Widget timeline;
                      if (widget.withScrubber && recencyScrubber && RecencyScrubber.suits(segments)) {
                        timeline = RecencyScrubber(
                          layoutSegments: segments,
                          timelineHeight: maxHeight,
                          topPadding: topPadding,
                          bottomPadding: scrubberBottomPadding,
                          scrollSegmentToTop: _scrollSegmentToTop,
                          child: grid,
                        );
                      } else if (widget.withScrubber) {
                        timeline = Scrubber(
                          snapToMonth: snapToMonth,
                          layoutSegments: segments,
                          timelineHeight: maxHeight,
                          topPadding: topPadding,
                          bottomPadding: scrubberBottomPadding,
                          scrollSegmentToTop: _scrollSegmentToTop,
                          hasAppBar: widget.appBar != null,
                          child: grid,
                        );
                      } else {
                        timeline = grid;
                      }

                      return Stack(
                        clipBehavior: Clip.none,
                        children: [
                          NotificationListener<ScrollNotification>(
                            onNotification: _onScrollVelocityNotification,
                            child: timeline,
                          ),
                          if (isBottomWidgetVisible)
                            Positioned(
                              top: MediaQuery.paddingOf(context).top,
                              left: 25,
                              child: SizedBox(
                                height: appBarHeight,
                                child: const Center(child: MultiSelectStatusButton()),
                              ),
                            ),
                          if (isBottomWidgetVisible) widget.bottomSheet!,
                        ],
                      );
                    },
                  ),
                );
              },
            ),
          ),
        ),
      ),
    );
  }

  /// An offset of system UI separate from safe area
  ///
  /// iPhone Duo puts the status bar and cameras outside of Flutter 3.47.9 safe area
  ({double top, double bottom}) _systemUiOverScrubber(
    BuildContext context,
    List<Rect> systemOcclusions,
    double timelineHeight,
  ) {
    final screen = MediaQuery.sizeOf(context);
    final isScrubberOnLeft = Directionality.of(context) == TextDirection.rtl;

    // Connected to the side
    final onScrubberEdge = systemOcclusions.where(
      (occlusion) => isScrubberOnLeft ? occlusion.left <= 0 : occlusion.right >= screen.width,
    );

    return (
      top: onScrubberEdge
          .where((occlusion) => occlusion.top <= 0)
          .fold(0.0, (inset, occlusion) => math.max(inset, occlusion.bottom)),

      bottom: onScrubberEdge
          .where((occlusion) => occlusion.bottom >= screen.height)
          .fold(0.0, (inset, occlusion) => math.max(inset, timelineHeight - occlusion.top)),
    );
  }
}
