import 'dart:async';
import 'dart:math' as math;

import 'package:collection/collection.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/utils/scrub_axis.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/extensions/datetime_extensions.dart';
import 'package:immich_mobile/infrastructure/repositories/back_gesture_exclusion.repository.dart';
import 'package:immich_mobile/presentation/widgets/timeline/constants.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrubber_chrome.dart';
import 'package:immich_mobile/presentation/widgets/timeline/segment.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.state.dart';
import 'package:immich_mobile/providers/haptic_feedback.provider.dart';
import 'package:immich_mobile/providers/infrastructure/back_gesture_exclusion.provider.dart';
import 'package:intl/intl.dart' hide TextDirection;

const ScrubTuning _kTuning = ScrubTuning();
const double _kTickerGap = 64.0;
const double _kTickerLift = 20.0;
const double _kDrumSpacing = 12.0;
const int _kNeighbours = 2;
const Duration _kRollDuration = Duration(milliseconds: 180);
const List<Shadow> _kTextShadows = [
  Shadow(color: Color(0x99000000), blurRadius: 12),
  Shadow(color: Color(0x66000000), blurRadius: 3),
];

List<ScrubBucket> _bucketsOf(List<Segment> segments) => [
  for (final segment in segments) (date: (segment.bucket as TimeBucket).date, assetCount: segment.bucket.assetCount),
];

/// A scrubber whose track gives the recent months most of its length, and whose inner lanes, reached by dragging
/// inwards, spread a year's months or a month's days over a comfortable height.
class RecencyScrubber extends ConsumerStatefulWidget {
  final CustomScrollView child;
  final List<Segment> layoutSegments;
  final double timelineHeight;
  final double topPadding;
  final double bottomPadding;
  final ValueChanged<Segment> scrollSegmentToTop;

  const RecencyScrubber({
    super.key,
    required this.layoutSegments,
    required this.timelineHeight,
    required this.topPadding,
    required this.bottomPadding,
    required this.scrollSegmentToTop,
    required this.child,
  });

  /// Whether [segments] are dated buckets, newest first, which its track is laid out from
  static bool suits(List<Segment> segments) =>
      segments.isNotEmpty &&
      segments.every((segment) => segment.bucket is TimeBucket) &&
      isNewestFirst(_bucketsOf(segments));

  @override
  ConsumerState<RecencyScrubber> createState() => _RecencyScrubberState();
}

class _RecencyScrubberState extends ConsumerState<RecencyScrubber> with TickerProviderStateMixin {
  late final AnimationController _thumbController;
  late final Animation<double> _thumbAnimation;
  late final AnimationController _panelController;
  late final Animation<double> _panelAnimation;
  late final BackGestureExclusionRepository _backGestureExclusion;
  late ScrollController _scrollController;
  Timer? _fadeOutTimer;

  ScrubAxis? _axis;
  ScrubSession? _session;
  double _thumbTop = 0.0;
  double _fingerY = 0.0;
  double _fingerDistanceFromEdge = 0.0;
  ScrubPeriod? _shownSelection;
  List<ScrubPeriod> _years = const [];

  double get _trackExtent => widget.timelineHeight - widget.topPadding - widget.bottomPadding;

  double get _axisOrigin => widget.topPadding + kScrubberThumbHeight / 2;

  @override
  void initState() {
    super.initState();
    _thumbController = AnimationController(vsync: this, duration: kTimelineScrubberFadeInDuration);
    _thumbAnimation = CurvedAnimation(parent: _thumbController, curve: Curves.fastEaseInToSlowEaseOut);
    _panelController = AnimationController(vsync: this, duration: kTimelineScrubberFadeInDuration);
    _panelAnimation = CurvedAnimation(parent: _panelController, curve: Curves.fastOutSlowIn);
    _backGestureExclusion = ref.read(backGestureExclusionProvider);
    _thumbController.addStatusListener((_) => _syncBackGestureExclusion());
    _buildAxis();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _scrollController = PrimaryScrollController.of(context);
  }

  @override
  void didUpdateWidget(covariant RecencyScrubber oldWidget) {
    super.didUpdateWidget(oldWidget);
    final trackChanged =
        oldWidget.timelineHeight != widget.timelineHeight ||
        oldWidget.topPadding != widget.topPadding ||
        oldWidget.bottomPadding != widget.bottomPadding;
    if (trackChanged || !oldWidget.layoutSegments.equals(widget.layoutSegments)) {
      _buildAxis();
    }
    if (trackChanged) {
      _syncBackGestureExclusion();
    }
  }

  @override
  void dispose() {
    _backGestureExclusion.release(this);
    _thumbController.dispose();
    _panelController.dispose();
    _fadeOutTimer?.cancel();
    super.dispose();
  }

  void _buildAxis() {
    final segments = widget.layoutSegments;
    if (_trackExtent <= 0 || !RecencyScrubber.suits(segments)) {
      _axis = null;
      return;
    }
    final years = _years = scrubPeriodsOf(
      _bucketsOf(segments),
      bucketsAreDays: segments.first.header != HeaderType.month,
    );
    _axis = ScrubAxis(years, extent: _trackExtent, currentYear: DateTime.now().year, tuning: _kTuning);
  }

  void _syncBackGestureExclusion() {
    final box = context.findRenderObject() as RenderBox?;
    if (_thumbController.isDismissed || box == null || !box.hasSize) {
      _backGestureExclusion.release(this);
      return;
    }
    _backGestureExclusion.exclude(this, scrubberTouchAreaInPixels(context, box, widget.topPadding + _thumbTop));
  }

  void _resetFadeOutTimer() {
    _fadeOutTimer?.cancel();
    _fadeOutTimer = Timer(kTimelineScrubberFadeOutDuration, () {
      unawaited(_thumbController.reverse());
      _fadeOutTimer = null;
    });
  }

  double _restingThumbTop() {
    final axis = _axis;
    if (axis == null || !_scrollController.hasClients) {
      return 0.0;
    }
    final position = _scrollController.position;
    if (position.pixels >= position.maxScrollExtent) {
      return axis.extent;
    }
    final segments = widget.layoutSegments;
    final index = segments.indexWhere((segment) => segment.isWithinOffset(position.pixels));
    if (index < 0) {
      return 0.0;
    }
    final segment = segments[index];
    final within = (position.pixels - segment.startOffset) / math.max(1.0, segment.endOffset - segment.startOffset);
    return axis.offsetOf(index, within);
  }

  bool _onScrollNotification(ScrollNotification notification) {
    if (_session != null) {
      return false;
    }
    switch (notification) {
      case ScrollStartNotification():
        ref.read(timelineStateProvider.notifier).setScrolling(true);
        _fadeOutTimer?.cancel();
      case ScrollUpdateNotification():
        ref.read(timelineStateProvider.notifier).setScrolling(true);
        _fadeOutTimer?.cancel();
        if (!_thumbController.status.isForwardOrCompleted) {
          unawaited(_thumbController.forward());
        }
        setState(() => _thumbTop = _restingThumbTop());
        _syncBackGestureExclusion();
      case ScrollEndNotification():
        ref.read(timelineStateProvider.notifier).setScrolling(false);
        _resetFadeOutTimer();
    }
    return false;
  }

  void _onDragStart(DragStartDetails details) {
    final axis = _axis;
    if (axis == null) {
      return;
    }
    _fadeOutTimer?.cancel();
    unawaited(_thumbController.forward());
    unawaited(_panelController.forward());
    _session = ScrubSession(axis, y: _thumbTop, tuning: _kTuning);
    _onDragUpdate(DragUpdateDetails(globalPosition: details.globalPosition));
  }

  void _onDragUpdate(DragUpdateDetails details) {
    final session = _session;
    final box = context.findRenderObject() as RenderBox?;
    if (session == null || box == null || !box.hasSize) {
      return;
    }
    final local = box.globalToLocal(details.globalPosition);
    final isScrubberOnLeft = Directionality.of(context) == TextDirection.rtl;
    final distanceFromEdge = isScrubberOnLeft ? local.dx : box.size.width - local.dx;
    final y = (local.dy - _axisOrigin).clamp(0.0, session.axis.extent);

    final step = session.move(y: y, distanceFromEdge: distanceFromEdge);
    if (step.laneChanged) {
      ref.read(hapticFeedbackProvider.notifier).mediumImpact();
    } else if (step.selectionChanged) {
      ref.read(hapticFeedbackProvider.notifier).selectionClick();
    }
    if (step.selectionChanged) {
      widget.scrollSegmentToTop(widget.layoutSegments[session.selection.firstBucket]);
    }

    setState(() {
      _fingerY = y;
      _fingerDistanceFromEdge = distanceFromEdge;
      _shownSelection = session.selection;
      if (session.lane == 0) {
        _thumbTop = y;
      }
    });
    _syncBackGestureExclusion();
  }

  void _onDragEnd(DragEndDetails _) {
    unawaited(_panelController.reverse());
    setState(() {
      _session = null;
      _thumbTop = _restingThumbTop();
    });
    _resetFadeOutTimer();
  }

  @override
  Widget build(BuildContext context) {
    final axis = _axis;
    final selection = _shownSelection;
    final canScroll = _scrollController.hasClients && _scrollController.position.maxScrollExtent > 0;

    return NotificationListener<ScrollNotification>(
      onNotification: _onScrollNotification,
      child: Stack(
        children: [
          RepaintBoundary(child: widget.child),
          if (axis != null && selection != null)
            Positioned.fill(
              child: IgnorePointer(
                child: FadeTransition(
                  opacity: _panelAnimation,
                  child: _TickerLayer(
                    years: _years,
                    selection: selection,
                    fingerY: _axisOrigin + _fingerY,
                    fingerDistanceFromEdge: _fingerDistanceFromEdge,
                    minY: widget.topPadding,
                    maxY: _axisOrigin + axis.extent,
                  ),
                ),
              ),
            ),
          if (axis != null && canScroll)
            PositionedDirectional(
              top: widget.topPadding + _thumbTop,
              end: 0,
              child: RepaintBoundary(
                child: GestureDetector(
                  onVerticalDragStart: _onDragStart,
                  onVerticalDragUpdate: _onDragUpdate,
                  onVerticalDragEnd: _onDragEnd,
                  onVerticalDragCancel: () => _onDragEnd(DragEndDetails()),
                  child: ScrubberSlideFade(animation: _thumbAnimation, child: const ScrubberThumb()),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// A soft shade from the scrubber's edge and the year, month and day beside the finger, drawn straight over the photos
class _TickerLayer extends StatelessWidget {
  final List<ScrubPeriod> years;
  final ScrubPeriod selection;
  final double fingerY;
  final double fingerDistanceFromEdge;
  final double minY;
  final double maxY;

  const _TickerLayer({
    required this.years,
    required this.selection,
    required this.fingerY,
    required this.fingerDistanceFromEdge,
    required this.minY,
    required this.maxY,
  });

  @override
  Widget build(BuildContext context) {
    final locale = resolvedDateTimeLocale();
    final date = selection.date;
    final year = years.firstWhereOrNull((period) => period.date.year == date.year);
    final month = selection.level == ScrubLevel.year
        ? null
        : year?.children.firstWhereOrNull((period) => period.date.month == date.month);
    final picked = context.textTheme.headlineMedium?.copyWith(
      color: kScrubberForegroundColor,
      fontWeight: FontWeight.w700,
      fontFeatures: const [FontFeature.tabularFigures()],
      shadows: _kTextShadows,
    );
    final around = context.textTheme.titleMedium?.copyWith(
      color: kScrubberForegroundColor.withValues(alpha: 0.8),
      fontWeight: FontWeight.w600,
      fontFeatures: const [FontFeature.tabularFigures()],
      shadows: _kTextShadows,
    );
    TextStyle styleFor(ScrubLevel level) => (level == selection.level ? picked : around) ?? const TextStyle();

    return Stack(
      children: [
        Positioned.fill(
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: AlignmentDirectional.centerEnd,
                end: AlignmentDirectional.centerStart,
                colors: [Colors.black.withValues(alpha: 0.55), Colors.black.withValues(alpha: 0.3), Colors.transparent],
                stops: const [0.0, 0.45, 0.85],
              ),
            ),
          ),
        ),
        PositionedDirectional(
          top: (fingerY - _kTickerLift).clamp(minY, math.max(minY, maxY)),
          end: fingerDistanceFromEdge + _kTickerGap,
          child: FractionalTranslation(
            translation: const Offset(0, -0.5),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                _Carousel(
                  labels: [for (final period in years) '${period.date.year}'],
                  index: years.indexOf(year ?? years.first),
                  style: styleFor(ScrubLevel.year),
                ),
                if (year != null && month != null) ...[
                  const SizedBox(width: _kDrumSpacing),
                  _Carousel(
                    key: ObjectKey(year),
                    labels: [for (final period in year.children) DateFormat.MMMM(locale).format(period.date)],
                    index: year.children.indexOf(month),
                    style: styleFor(ScrubLevel.month),
                  ),
                ],
                if (month != null && selection.level == ScrubLevel.day) ...[
                  const SizedBox(width: _kDrumSpacing),
                  _Carousel(
                    key: ObjectKey(month),
                    labels: [for (final period in month.children) DateFormat('E d', locale).format(period.date)],
                    index: month.children.indexWhere((period) => period.date == date),
                    style: styleFor(ScrubLevel.day),
                  ),
                ],
              ],
            ),
          ),
        ),
      ],
    );
  }
}

/// [labels], newest at the top, rolled to [index] with its neighbours above and below, fainter and smaller with
/// distance
class _Carousel extends StatelessWidget {
  final List<String> labels;
  final int index;
  final TextStyle style;

  const _Carousel({super.key, required this.labels, required this.index, required this.style});

  @override
  Widget build(BuildContext context) {
    if (labels.isEmpty) {
      return const SizedBox.shrink();
    }
    final rowExtent = (style.fontSize ?? 16) * 1.3;
    return TweenAnimationBuilder<double>(
      tween: Tween<double>(end: index.clamp(0, labels.length - 1).toDouble()),
      duration: _kRollDuration,
      curve: Curves.easeOutCubic,
      builder: (context, position, _) {
        final centre = position.round().clamp(0, labels.length - 1);
        final first = math.max(0, position.floor() - _kNeighbours);
        final last = math.min(labels.length - 1, position.ceil() + _kNeighbours);
        return Stack(
          clipBehavior: Clip.none,
          alignment: AlignmentDirectional.centerEnd,
          children: [
            Opacity(opacity: 0, child: Text(labels[centre], style: style)),
            for (var i = first; i <= last; i++) _row(labels[i], i - position, rowExtent),
          ],
        );
      },
    );
  }

  Widget _row(String label, double offset, double rowExtent) {
    final distance = offset.abs();
    final opacity = (1 - distance * 0.4).clamp(0.0, 1.0);
    if (opacity == 0) {
      return const SizedBox.shrink();
    }
    return Transform.translate(
      offset: Offset(0, offset * rowExtent * (1 - distance * 0.06)),
      child: Transform.scale(
        scale: 1 - math.min(distance, _kNeighbours + 0.5) * 0.16,
        alignment: AlignmentDirectional.centerEnd,
        child: Opacity(
          opacity: opacity,
          child: Text(label, style: style, maxLines: 1),
        ),
      ),
    );
  }
}
