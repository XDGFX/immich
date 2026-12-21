import 'dart:async';

import 'package:collection/collection.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/constants.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/extensions/datetime_extensions.dart';
import 'package:immich_mobile/infrastructure/repositories/back_gesture_exclusion.repository.dart';
import 'package:immich_mobile/presentation/widgets/surface/grained_border.dart';
import 'package:immich_mobile/presentation/widgets/timeline/constants.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrub_gauge.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrub_speed.dart';
import 'package:immich_mobile/presentation/widgets/timeline/segment.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.state.dart';
import 'package:immich_mobile/providers/haptic_feedback.provider.dart';
import 'package:immich_mobile/providers/infrastructure/back_gesture_exclusion.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:intl/intl.dart' hide TextDirection;

part 'scrubber.widget.freezed.dart';

// The look of the handle and the date bubble, tuned on the phone
const Color _kScrubberSurfaceColor = Color(0xB3000000);
const Color _kScrubberForegroundColor = Colors.white;
const BorderSide _kScrubberOutline = BorderSide(color: Color(0x33FFFFFF));

/// The area that takes the drag, which the system's back gesture is kept out of while the handle shows
const Size kScrubberThumbTouchSize = Size(48.0, kScrubberThumbHeight);

// The handle drawn in that area at the screen's edge
const Size _kThumbSize = Size(28.0, 60.0);
const Radius _kThumbInnerRadius = Radius.circular(14.0);
const Radius _kThumbEdgeRadius = Radius.circular(4.0);
const IconData _kThumbIcon = Icons.unfold_more_rounded;
const double _kThumbIconSize = 20.0;

// The date bubble, the gap between it and the handle's touch area, and the room under the gauge it holds
const double _kLabelHeight = 26.0;
const Radius _kLabelRadius = Radius.circular(14.0);
const double _kLabelGap = 4.0;
const double _kLabelGaugeBottomGap = 7.0;

/// A widget that will display a BoxScrollView with a ScrollThumb that can be dragged
/// for quick navigation of the BoxScrollView.
class Scrubber extends ConsumerStatefulWidget {
  /// The view that will be scrolled with the scroll thumb
  final CustomScrollView child;

  /// The segments of the timeline
  final List<Segment> layoutSegments;

  final double timelineHeight;

  final double topPadding;

  final double bottomPadding;

  final ValueChanged<Segment> scrollSegmentToTop;

  final bool snapToMonth;

  /// Whether an app bar is present, affects coordinate calculations
  final bool hasAppBar;

  Scrubber({
    super.key,
    required this.layoutSegments,
    required this.timelineHeight,
    this.topPadding = 0,
    this.bottomPadding = 0,
    required this.scrollSegmentToTop,
    this.snapToMonth = true,
    this.hasAppBar = true,
    required this.child,
  }) : assert(child.scrollDirection == Axis.vertical);

  @override
  ConsumerState createState() => ScrubberState();
}

List<_Segment> _buildSegments({required List<Segment> layoutSegments, required double timelineHeight}) {
  const double offsetThreshold = 40.0;

  final segments = <_Segment>[];
  if (layoutSegments.isEmpty || layoutSegments.first.bucket is! TimeBucket) {
    return [];
  }

  final formatter = DateFormat.yMMM(resolvedDateTimeLocale());
  DateTime? lastDate;
  double lastOffset = -offsetThreshold;
  for (final layoutSegment in layoutSegments) {
    final scrollPercentage = layoutSegment.startOffset / layoutSegments.last.endOffset;
    final startOffset = scrollPercentage * timelineHeight;

    final date = (layoutSegment.bucket as TimeBucket).date;
    final label = formatter.format(date);

    final showSegment = lastOffset + offsetThreshold <= startOffset && (lastDate == null || date.year != lastDate.year);

    segments.add(_Segment(date: date, startOffset: startOffset, scrollLabel: label, showSegment: showSegment));
    lastDate = date;
    if (showSegment) {
      lastOffset = startOffset;
    }
  }

  return segments;
}

class ScrubberState extends ConsumerState<Scrubber> with TickerProviderStateMixin {
  String? _lastLabel;
  double _thumbTopOffset = 0.0;
  double? _dragPosition;
  bool _isDragging = false;
  List<_Segment> _segments = [];
  int _monthCount = 0;

  late AnimationController _thumbAnimationController;
  Timer? _fadeOutTimer;
  late Animation<double> _thumbAnimation;

  late AnimationController _labelAnimationController;
  late Animation<double> _labelAnimation;

  final ValueNotifier<double> _scrubFineness = ValueNotifier(0.0);
  late BackGestureExclusionRepository _backGestureExclusion;

  double get _scrubberHeight => widget.timelineHeight - widget.topPadding - widget.bottomPadding;

  late ScrollController _scrollController;

  double get _currentOffset {
    if (_scrollController.hasClients != true) {
      return 0.0;
    }

    return _scrollController.offset * _scrubberHeight / _scrollController.position.maxScrollExtent;
  }

  @override
  void initState() {
    super.initState();
    _isDragging = false;
    _segments = _buildSegments(layoutSegments: widget.layoutSegments, timelineHeight: _scrubberHeight);
    _thumbAnimationController = AnimationController(vsync: this, duration: kTimelineScrubberFadeInDuration);
    _thumbAnimation = CurvedAnimation(parent: _thumbAnimationController, curve: Curves.fastEaseInToSlowEaseOut);
    _backGestureExclusion = ref.read(backGestureExclusionProvider);
    _thumbAnimationController.addStatusListener((_) => _syncBackGestureExclusion());
    _labelAnimationController = AnimationController(vsync: this, duration: kTimelineScrubberFadeInDuration);
    _monthCount = getMonthCount();

    _labelAnimation = CurvedAnimation(parent: _labelAnimationController, curve: Curves.fastOutSlowIn);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _scrollController = PrimaryScrollController.of(context);
  }

  @override
  void didUpdateWidget(covariant Scrubber oldWidget) {
    super.didUpdateWidget(oldWidget);

    final trackChanged =
        oldWidget.timelineHeight != widget.timelineHeight ||
        oldWidget.topPadding != widget.topPadding ||
        oldWidget.bottomPadding != widget.bottomPadding;

    if (trackChanged || oldWidget.layoutSegments.lastOrNull?.endOffset != widget.layoutSegments.lastOrNull?.endOffset) {
      _segments = _buildSegments(layoutSegments: widget.layoutSegments, timelineHeight: _scrubberHeight);
      _monthCount = getMonthCount();
    }
    if (trackChanged) {
      _syncBackGestureExclusion();
    }
  }

  @override
  void dispose() {
    _backGestureExclusion.release(this);
    _thumbAnimationController.dispose();
    _labelAnimationController.dispose();
    _scrubFineness.dispose();
    _fadeOutTimer?.cancel();
    super.dispose();
  }

  /// Keeps the back gesture off the handle's touch area for as long as the handle shows, so a grab at the screen's
  /// edge is the scrubber's
  void _syncBackGestureExclusion() {
    final box = context.findRenderObject() as RenderBox?;
    if (_thumbAnimationController.isDismissed || box == null || !box.hasSize) {
      _backGestureExclusion.release(this);
      return;
    }

    final isScrubberOnLeft = Directionality.of(context) == TextDirection.rtl;
    final left = isScrubberOnLeft ? 0.0 : box.size.width - kScrubberThumbTouchSize.width;
    final touchArea = box.localToGlobal(Offset(left, widget.topPadding + _thumbTopOffset)) & kScrubberThumbTouchSize;
    final pixelRatio = MediaQuery.devicePixelRatioOf(context);
    _backGestureExclusion.exclude(
      this,
      Rect.fromLTRB(
        touchArea.left * pixelRatio,
        touchArea.top * pixelRatio,
        touchArea.right * pixelRatio,
        touchArea.bottom * pixelRatio,
      ),
    );
  }

  void _resetThumbTimer() {
    _fadeOutTimer?.cancel();
    _fadeOutTimer = Timer(kTimelineScrubberFadeOutDuration, () {
      unawaited(_thumbAnimationController.reverse());
      _fadeOutTimer = null;
    });
  }

  int getMonthCount() {
    return _segments.map((e) => "${e.date.month}_${e.date.year}").toSet().length;
  }

  bool _onScrollNotification(ScrollNotification notification) {
    if (_isDragging) {
      // If the user is dragging the thumb, we don't want to update the position
      return false;
    }

    switch (notification) {
      case ScrollStartNotification():
        ref.read(timelineStateProvider.notifier).setScrolling(true);
        _fadeOutTimer?.cancel();
      case ScrollUpdateNotification():
        ref.read(timelineStateProvider.notifier).setScrolling(true);
        _fadeOutTimer?.cancel();
        if (_labelAnimationController.status.isForwardOrCompleted) {
          unawaited(_labelAnimationController.reverse());
        }
        if (!_thumbAnimationController.status.isForwardOrCompleted) {
          unawaited(_thumbAnimationController.forward());
        }
        setState(() => _thumbTopOffset = _currentOffset);
        _syncBackGestureExclusion();
      case ScrollEndNotification():
        ref.read(timelineStateProvider.notifier).setScrolling(false);
        _resetThumbTimer();
    }

    return false;
  }

  void _onDragStart(DragStartDetails _) {
    setState(() {
      _isDragging = true;
      unawaited(_labelAnimationController.forward());
      _fadeOutTimer?.cancel();
      _lastLabel = null;
      _dragPosition = null;
    });
  }

  void _onDragUpdate(DragUpdateDetails details) {
    if (!_isDragging) {
      return;
    }

    if (_scrubberHeight <= 0) {
      return;
    }

    if (_thumbAnimationController.status != AnimationStatus.forward) {
      unawaited(_thumbAnimationController.forward());
    }

    final dragPosition = _advanceDragPosition(details);
    final isAtTrackBottom = dragPosition >= _scrubberHeight;
    final nearestMonthSegment = _findNearestMonthSegment(dragPosition);

    if (nearestMonthSegment != null) {
      final label = nearestMonthSegment.scrollLabel;
      if (_lastLabel != label) {
        ref.read(hapticFeedbackProvider.notifier).selectionClick();
        _lastLabel = label;
      }
    }

    if (_monthCount < kMinMonthsToEnableScrubberSnap || !widget.snapToMonth || isAtTrackBottom) {
      setState(() {
        _thumbTopOffset = dragPosition;
        _scrollController.jumpTo((dragPosition / _scrubberHeight) * _scrollController.position.maxScrollExtent);
      });
    } else if (nearestMonthSegment != null) {
      _snapToSegment(nearestMonthSegment);
    }
    _syncBackGestureExclusion();
  }

  /// The track position after this drag update, which starts where the thumb is and then follows the finger's
  /// movement at the rate set by how far the finger is from the scrubber's edge
  double _advanceDragPosition(DragUpdateDetails details) {
    final box = context.findRenderObject() as RenderBox?;
    if (box == null || !box.hasSize || !ref.read(personalSettingProvider(PersonalSetting.fineScrubbing))) {
      return _dragPosition = _calculateDragPosition(details);
    }

    final fingerX = box.globalToLocal(details.globalPosition).dx;
    final isScrubberOnLeft = Directionality.of(context) == TextDirection.rtl;
    final rate = scrubRate(
      distanceFromEdge: isScrubberOnLeft ? fingerX : box.size.width - fingerX,
      width: box.size.width,
    );
    _scrubFineness.value = scrubFineness(rate);
    return _dragPosition = advanceScrubPosition(
      position: _dragPosition ?? _thumbTopOffset,
      delta: details.delta.dy,
      rate: rate,
      trackLength: _scrubberHeight,
    );
  }

  /// Calculate the drag position relative to the scrubber area
  ///
  /// This method converts the global drag coordinates from the gesture detector
  /// into a position relative to the scrubber's active area (excluding padding).
  ///
  /// The scrubber has padding at the top and bottom, so we need to:
  /// 1. Calculate the actual draggable area (timelineHeight - topPadding - bottomPadding)
  /// 2. Convert the global Y position to a position within this draggable area
  /// 3. Clamp the result to ensure it stays within bounds (0 to dragAreaHeight)
  ///
  /// Example:
  /// - If timelineHeight = 800, topPadding = 50, bottomPadding = 50
  /// - Then dragAreaHeight = 700 (the actual scrubber area)
  /// - If user drags to global Y position that's 100 pixels from the top
  /// - The relative position would be 100 - 50 = 50 (50 pixels into the scrubber area)
  double _calculateDragPosition(DragUpdateDetails details) {
    if (widget.hasAppBar) {
      final relativePosition = details.globalPosition.dy - widget.topPadding;

      // Make sure the position stays within the scrubber's bounds
      return relativePosition.clamp(0.0, _scrubberHeight);
    }

    // Get the local position relative to the gesture detector
    final RenderBox? renderBox = context.findRenderObject() as RenderBox?;
    if (renderBox != null) {
      final localPosition = renderBox.globalToLocal(details.globalPosition);
      return localPosition.dy.clamp(0.0, _scrubberHeight);
    }

    // Fallback to current logic if render box is not available
    final dragAreaTop = widget.topPadding;
    final relativePosition = details.globalPosition.dy - dragAreaTop;
    return relativePosition.clamp(0.0, _scrubberHeight);
  }

  /// Find the segment closest to the given position
  _Segment? _findNearestMonthSegment(double position) {
    _Segment? nearestSegment;
    double minDistance = double.infinity;

    for (final segment in _segments) {
      final distance = (segment.startOffset - position).abs();
      if (distance < minDistance) {
        minDistance = distance;
        nearestSegment = segment;
      }
    }

    return nearestSegment;
  }

  /// Snap the scrubber thumb and scroll view to the given segment
  void _snapToSegment(_Segment segment) {
    setState(() {
      _thumbTopOffset = segment.startOffset;

      final layoutSegmentIndex = _findLayoutSegmentIndex(segment);

      if (layoutSegmentIndex >= 0) {
        widget.scrollSegmentToTop(widget.layoutSegments[layoutSegmentIndex]);
      }
    });
  }

  int _findLayoutSegmentIndex(_Segment segment) {
    return widget.layoutSegments.indexWhere((layoutSegment) {
      final bucket = layoutSegment.bucket as TimeBucket;
      return bucket.date.year == segment.date.year && bucket.date.month == segment.date.month;
    });
  }

  void _onDragEnd(DragEndDetails _) {
    unawaited(_labelAnimationController.reverse());
    _scrubFineness.value = 0.0;
    setState(() {
      _isDragging = false;
    });

    _resetThumbTimer();
  }

  @override
  Widget build(BuildContext ctx) {
    Text? label;
    if (_scrollController.hasClients == true) {
      final labelText =
          _segments.lastWhereOrNull((segment) => segment.startOffset <= _thumbTopOffset)?.scrollLabel ??
          _segments.firstOrNull?.scrollLabel;
      label = labelText != null
          ? Text(
              labelText,
              style: ctx.textTheme.bodyLarge?.copyWith(color: _kScrubberForegroundColor, fontWeight: FontWeight.bold),
            )
          : null;
    }

    return NotificationListener<ScrollNotification>(
      onNotification: _onScrollNotification,
      child: Stack(
        children: [
          RepaintBoundary(child: widget.child),
          // Scroll Segments - wrapped in RepaintBoundary for better performance
          RepaintBoundary(
            child: _SegmentsLayer(
              key: ValueKey('segments_${_isDragging}_${_segments.length}'),
              segments: _segments,
              topPadding: widget.topPadding,
              isDragging: _isDragging,
            ),
          ),
          if (_scrollController.hasClients && _scrollController.position.maxScrollExtent > 0)
            PositionedDirectional(
              top: _thumbTopOffset + widget.topPadding,
              end: 0,
              child: RepaintBoundary(
                child: GestureDetector(
                  onVerticalDragStart: _onDragStart,
                  onVerticalDragUpdate: _onDragUpdate,
                  onVerticalDragEnd: _onDragEnd,
                  child: _Scrubber(
                    thumbAnimation: _thumbAnimation,
                    labelAnimation: _labelAnimation,
                    label: label,
                    scrubFineness: _scrubFineness,
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _SegmentsLayer extends StatelessWidget {
  final List<_Segment> segments;
  final double topPadding;
  final bool isDragging;

  const _SegmentsLayer({super.key, required this.segments, required this.topPadding, required this.isDragging});

  @override
  Widget build(BuildContext context) {
    return Visibility(
      visible: isDragging,
      child: Stack(
        children: segments
            .where((segment) => segment.showSegment)
            .map(
              (segment) => PositionedDirectional(
                key: ValueKey('segment_${segment.date.millisecondsSinceEpoch}'),
                top: topPadding + segment.startOffset,
                end: 100,
                child: RepaintBoundary(child: _SegmentWidget(segment)),
              ),
            )
            .toList(),
      ),
    );
  }
}

class _SegmentWidget extends StatelessWidget {
  final _Segment _segment;

  const _SegmentWidget(this._segment);

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: Container(
        margin: const EdgeInsets.only(right: 36.0),
        child: Material(
          color: context.colorScheme.surface,
          shape: context.grained(const RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(16.0)))),
          child: Container(
            constraints: const BoxConstraints(maxHeight: 28),
            padding: const EdgeInsets.symmetric(horizontal: 10.0),
            alignment: Alignment.center,
            child: Text(
              _segment.date.year.toString(),
              style: context.textTheme.labelMedium?.copyWith(fontFamily: "GoogleSansCode", fontWeight: FontWeight.w600),
            ),
          ),
        ),
      ),
    );
  }
}

class _ScrollLabel extends StatelessWidget {
  final Text label;
  final Color backgroundColor;
  final Animation<double> animation;
  final ValueListenable<double> scrubFineness;

  const _ScrollLabel({
    required this.label,
    required this.backgroundColor,
    required this.animation,
    required this.scrubFineness,
  });

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: FadeTransition(
        opacity: animation,
        child: Container(
          margin: const EdgeInsets.only(right: _kLabelGap),
          child: Material(
            color: backgroundColor,
            shape: context.grained(
              const RoundedRectangleBorder(borderRadius: BorderRadius.all(_kLabelRadius), side: _kScrubberOutline),
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 10.0),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Container(
                    constraints: BoxConstraints(minWidth: kScrubGaugeSize.width, maxHeight: _kLabelHeight),
                    alignment: Alignment.center,
                    child: label,
                  ),
                  Padding(
                    padding: const EdgeInsets.only(bottom: _kLabelGaugeBottomGap),
                    child: ScrubGauge(fineness: scrubFineness),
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

class _Scrubber extends StatelessWidget {
  final Text? label;
  final Animation<double> thumbAnimation;
  final Animation<double> labelAnimation;
  final ValueListenable<double> scrubFineness;

  const _Scrubber({
    this.label,
    required this.thumbAnimation,
    required this.labelAnimation,
    required this.scrubFineness,
  });

  @override
  Widget build(BuildContext context) {
    const backgroundColor = _kScrubberSurfaceColor;

    return _SlideFadeTransition(
      animation: thumbAnimation,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          if (label != null)
            _ScrollLabel(
              label: label!,
              backgroundColor: backgroundColor,
              animation: labelAnimation,
              scrubFineness: scrubFineness,
            ),
          const _CircularThumb(backgroundColor),
        ],
      ),
    );
  }
}

class _CircularThumb extends StatelessWidget {
  final Color backgroundColor;

  const _CircularThumb(this.backgroundColor);

  @override
  Widget build(BuildContext context) {
    return MetaData(
      behavior: HitTestBehavior.opaque,
      child: SizedBox.fromSize(
        size: kScrubberThumbTouchSize,
        child: Align(
          alignment: AlignmentDirectional.centerEnd,
          child: Container(
            width: _kThumbSize.width,
            height: _kThumbSize.height,
            decoration: ShapeDecoration(
              color: backgroundColor,
              shape: context.grained(
                const RoundedRectangleBorder(
                  borderRadius: BorderRadiusDirectional.only(
                    topStart: _kThumbInnerRadius,
                    bottomStart: _kThumbInnerRadius,
                    topEnd: _kThumbEdgeRadius,
                    bottomEnd: _kThumbEdgeRadius,
                  ),
                  side: _kScrubberOutline,
                ),
              ),
            ),
            child: const Icon(_kThumbIcon, size: _kThumbIconSize, color: _kScrubberForegroundColor),
          ),
        ),
      ),
    );
  }
}

class _SlideFadeTransition extends StatelessWidget {
  final Animation<double> _animation;
  final Widget _child;

  const _SlideFadeTransition({required this._animation, required this._child});

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _animation,
      builder: (context, child) => _animation.value == 0.0 ? const SizedBox() : child!,
      child: SlideTransition(
        position: Tween(begin: const Offset(0.3, 0.0), end: Offset.zero).animate(_animation),
        child: FadeTransition(opacity: _animation, child: _child),
      ),
    );
  }
}

@freezed
abstract class _Segment with _$Segment {
  const factory _Segment({
    required DateTime date,
    required double startOffset,
    required String scrollLabel,
    @Default(false) bool showSegment,
  }) = __Segment;
}
