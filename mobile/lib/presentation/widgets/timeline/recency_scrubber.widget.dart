import 'dart:async';
import 'dart:math' as math;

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

/// How long the finger rests on a date before the timeline loads the rows it shows
const Duration kRecencyScrubSettleDelay = Duration(milliseconds: 160);
const double _kTickerGap = 64.0;
const double _kTickerLift = 20.0;
const double _kDrumSpacing = 12.0;
const int _kNeighbours = 2;
const Duration _kRollDuration = Duration(milliseconds: 180);
const Duration _kLaneChangeDuration = Duration(milliseconds: 260);
const double _kPickedFontSize = 30.0;
const double _kAroundFontSize = 18.0;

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
  Timer? _settleTimer;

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
    _settleTimer?.cancel();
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
      _deferLoadingUntilSettled();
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
    if (session.lane == 0) {
      _syncBackGestureExclusion();
    }
  }

  /// Rows show placeholders while the date keeps changing, as in a fling, and load once the finger rests on one for
  /// [kRecencyScrubSettleDelay]; a jump that loaded every row it passed would stall each frame on the database
  void _deferLoadingUntilSettled() {
    ref.read(timelineStateProvider.notifier).setRecommendDeferredLoading(true);
    _settleTimer?.cancel();
    _settleTimer = Timer(kRecencyScrubSettleDelay, _loadRows);
  }

  void _loadRows() {
    _settleTimer?.cancel();
    if (mounted) {
      ref.read(timelineStateProvider.notifier).setRecommendDeferredLoading(false);
    }
  }

  void _onDragEnd(DragEndDetails _) {
    _loadRows();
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

final Map<String, DateFormat> _formats = {};

DateFormat _monthName(String locale) => _formats['MMMM/$locale'] ??= DateFormat.MMMM(locale);

DateFormat _dayName(String locale) => _formats['E d/$locale'] ??= DateFormat('E d', locale);

/// Each period's children as ticker labels, made once per period rather than on every move of the finger
final Expando<List<String>> _childLabels = Expando('scrub child labels');

List<String> _labelsOf(ScrubPeriod parent, String Function(ScrubPeriod) label) =>
    _childLabels[parent] ??= [for (final child in parent.children) label(child)];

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
    final date = selection.date;
    final level = selection.level;
    final yearIndex = years.indexWhere((period) => period.date.year == date.year);
    final year = yearIndex < 0 ? null : years[yearIndex];
    final monthIndex = level == ScrubLevel.year || year == null
        ? -1
        : year.children.indexWhere((period) => period.date.month == date.month);
    final month = monthIndex < 0 ? null : year!.children[monthIndex];
    final dayIndex = level == ScrubLevel.day && month != null
        ? month.children.indexWhere((period) => period.date == date)
        : -1;
    final locale = resolvedDateTimeLocale();

    return Stack(
      children: [
        const Positioned.fill(child: RepaintBoundary(child: _EdgeShade())),
        PositionedDirectional(
          top: (fingerY - _kTickerLift).clamp(minY, math.max(minY, maxY)),
          end: fingerDistanceFromEdge + _kTickerGap,
          child: FractionalTranslation(
            translation: const Offset(0, -0.5),
            child: RepaintBoundary(
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  _Drum(labels: _yearLabels(years), index: math.max(0, yearIndex), isPicked: level == ScrubLevel.year),
                  _DrumSlot(
                    child: month == null
                        ? null
                        : _Drum(
                            key: ObjectKey(year),
                            labels: _labelsOf(year!, (period) => _monthName(locale).format(period.date)),
                            index: monthIndex,
                            isPicked: level == ScrubLevel.month,
                          ),
                  ),
                  _DrumSlot(
                    child: dayIndex < 0
                        ? null
                        : _Drum(
                            key: ObjectKey(month),
                            labels: _labelsOf(month!, (period) => _dayName(locale).format(period.date)),
                            index: dayIndex,
                            isPicked: true,
                          ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }

  static final Expando<List<String>> _yearLabelsOf = Expando('scrub year labels');

  static List<String> _yearLabels(List<ScrubPeriod> years) =>
      _yearLabelsOf[years] ??= [for (final period in years) '${period.date.year}'];
}

class _EdgeShade extends StatelessWidget {
  const _EdgeShade();

  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      gradient: LinearGradient(
        begin: AlignmentDirectional.centerEnd,
        end: AlignmentDirectional.centerStart,
        colors: [Colors.black.withValues(alpha: 0.6), Colors.black.withValues(alpha: 0.35), Colors.transparent],
        stops: const [0.0, 0.5, 0.9],
      ),
    ),
  );
}

/// Where a finer drum opens as the finger moves inwards: it grows in from the finger's side and fades up, and
/// folds away again as the finger moves back out
class _DrumSlot extends StatelessWidget {
  final Widget? child;

  const _DrumSlot({required this.child});

  @override
  Widget build(BuildContext context) {
    final child = this.child;
    return AnimatedSwitcher(
      duration: _kLaneChangeDuration,
      switchInCurve: Curves.easeOutCubic,
      switchOutCurve: Curves.easeInCubic,
      transitionBuilder: (child, animation) => SizeTransition(
        axis: Axis.horizontal,
        sizeFactor: animation,
        child: FadeTransition(
          opacity: animation,
          child: SlideTransition(
            position: Tween(begin: const Offset(0.4, 0), end: Offset.zero).animate(animation),
            child: child,
          ),
        ),
      ),
      child: child == null
          ? const SizedBox.shrink(key: ValueKey(false))
          : KeyedSubtree(
              key: const ValueKey(true),
              child: Padding(
                padding: const EdgeInsetsDirectional.only(start: _kDrumSpacing),
                child: child,
              ),
            ),
    );
  }
}

/// [labels], newest at the top, rolled to [index] with its neighbours above and below, fainter and smaller with
/// distance; it grows to full size while it holds the level being picked
class _Drum extends StatelessWidget {
  final List<String> labels;
  final int index;
  final bool isPicked;

  const _Drum({super.key, required this.labels, required this.index, required this.isPicked});

  @override
  Widget build(BuildContext context) {
    if (labels.isEmpty) {
      return const SizedBox.shrink();
    }
    final base = context.textTheme.headlineMedium ?? const TextStyle();
    return TweenAnimationBuilder<double>(
      tween: Tween<double>(end: isPicked ? 1.0 : 0.0),
      duration: _kLaneChangeDuration,
      curve: Curves.easeOutCubic,
      builder: (context, emphasis, _) => TweenAnimationBuilder<double>(
        tween: Tween<double>(end: index.clamp(0, labels.length - 1).toDouble()),
        duration: _kRollDuration,
        curve: Curves.easeOutCubic,
        builder: (context, position, _) => _frame(base, emphasis, position),
      ),
    );
  }

  /// Laid out once at the picked size and scaled while painting, so easing between picked and not lays out no text
  Widget _frame(TextStyle base, double emphasis, double position) {
    final style = base.copyWith(
      fontSize: _kPickedFontSize,
      height: 1.0,
      fontWeight: FontWeight.w700,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
    final scale = _kAroundFontSize / _kPickedFontSize + (1 - _kAroundFontSize / _kPickedFontSize) * emphasis;
    final strength = 0.75 + 0.25 * emphasis;
    const rowExtent = _kPickedFontSize * 1.3;
    final first = math.max(0, position.floor() - _kNeighbours);
    final last = math.min(labels.length - 1, position.ceil() + _kNeighbours);
    final widest = labels.reduce((a, b) => b.length > a.length ? b : a);

    return Align(
      alignment: AlignmentDirectional.centerEnd,
      widthFactor: scale,
      heightFactor: scale,
      child: Transform.scale(
        scale: scale,
        alignment: AlignmentDirectional.centerEnd,
        child: SizedBox(
          height: rowExtent * (2 * _kNeighbours + 1),
          child: Stack(
            alignment: AlignmentDirectional.centerEnd,
            children: [
              Text(widest, style: style.copyWith(color: Colors.transparent), maxLines: 1),
              for (var i = first; i <= last; i++) _row(labels[i], i - position, rowExtent, style, strength),
            ],
          ),
        ),
      ),
    );
  }

  /// Has no blurred text shadow: re-blurring every label on each frame of a roll drops the scrubber to about 20fps.
  /// [_EdgeShade] keeps the text readable instead
  Widget _row(String label, double offset, double rowExtent, TextStyle style, double strength) {
    final distance = offset.abs();
    final alpha = (1 - distance * 0.4).clamp(0.0, 1.0) * strength;
    if (alpha == 0) {
      return const SizedBox.shrink();
    }
    return Transform.translate(
      offset: Offset(0, offset * rowExtent * (1 - distance * 0.06)),
      child: Transform.scale(
        scale: 1 - math.min(distance, _kNeighbours + 0.5) * 0.16,
        alignment: AlignmentDirectional.centerEnd,
        child: Text(
          label,
          maxLines: 1,
          style: style.copyWith(color: kScrubberForegroundColor.withValues(alpha: alpha)),
        ),
      ),
    );
  }
}
