import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/utils/scrub_axis.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/extensions/datetime_extensions.dart';
import 'package:immich_mobile/infrastructure/repositories/back_gesture_exclusion.repository.dart';
import 'package:immich_mobile/presentation/widgets/surface/grained_border.dart';
import 'package:immich_mobile/presentation/widgets/timeline/constants.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrubber_chrome.dart';
import 'package:immich_mobile/presentation/widgets/timeline/segment.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.state.dart';
import 'package:immich_mobile/providers/haptic_feedback.provider.dart';
import 'package:immich_mobile/providers/infrastructure/back_gesture_exclusion.provider.dart';
import 'package:intl/intl.dart' hide TextDirection;

const ScrubTuning _kTuning = ScrubTuning();
const double _kTrackWidth = 44.0;
const double _kWindowWidth = 40.0;
const Radius _kPanelRadius = Radius.circular(14.0);
const Radius _kEdgeRadius = Radius.circular(4.0);
const double _kTickerHeight = 66.0;
const double _kTickerGap = 32.0;
const double _kMinLabelSpacing = 13.0;
const Duration _kRollDuration = Duration(milliseconds: 160);
const Duration _kPanelFadeDuration = Duration(milliseconds: 120);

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
  int _rollDirection = 1;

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
    final years = scrubPeriodsOf(_bucketsOf(segments), bucketsAreDays: segments.first.header != HeaderType.month);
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
    final before = session.selection;

    final step = session.move(y: y, distanceFromEdge: distanceFromEdge);
    if (step.laneChanged) {
      ref.read(hapticFeedbackProvider.notifier).mediumImpact();
    } else if (step.selectionChanged) {
      ref.read(hapticFeedbackProvider.notifier).selectionClick();
    }
    if (step.selectionChanged) {
      _rollDirection = session.selection.date.isBefore(before.date) ? 1 : -1;
      widget.scrollSegmentToTop(widget.layoutSegments[session.selection.firstBucket]);
    }

    setState(() {
      _fingerY = y;
      _fingerDistanceFromEdge = distanceFromEdge;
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
    final session = _session;
    final canScroll = _scrollController.hasClients && _scrollController.position.maxScrollExtent > 0;

    return NotificationListener<ScrollNotification>(
      onNotification: _onScrollNotification,
      child: Stack(
        children: [
          RepaintBoundary(child: widget.child),
          if (axis != null)
            Positioned.fill(
              child: IgnorePointer(
                child: FadeTransition(
                  opacity: _panelAnimation,
                  child: _Lanes(
                    axis: axis,
                    session: session,
                    origin: _axisOrigin,
                    fingerY: _fingerY,
                    fingerDistanceFromEdge: _fingerDistanceFromEdge,
                    rollDirection: _rollDirection,
                    minTop: widget.topPadding,
                    maxBottom: _axisOrigin + axis.extent + kScrubberThumbHeight / 2,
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

/// The track, the open windows and the date ticker, shown while the handle is held
class _Lanes extends StatelessWidget {
  final ScrubAxis axis;
  final ScrubSession? session;
  final double origin;
  final double fingerY;
  final double fingerDistanceFromEdge;
  final int rollDirection;
  final double minTop;
  final double maxBottom;

  const _Lanes({
    required this.axis,
    required this.session,
    required this.origin,
    required this.fingerY,
    required this.fingerDistanceFromEdge,
    required this.rollDirection,
    required this.minTop,
    required this.maxBottom,
  });

  @override
  Widget build(BuildContext context) {
    final session = this.session;
    final locale = resolvedDateTimeLocale();
    final monthFormat = DateFormat.MMM(locale);
    final windows = session?.windows ?? const <ScrubWindow>[];

    return Stack(
      children: [
        PositionedDirectional(
          top: origin,
          end: 0,
          width: _kTrackWidth,
          height: axis.extent,
          child: _LanePanel(
            attachedToEdge: true,
            marks: [
              for (final slot in axis.slots)
                _LaneMark(
                  slot.top,
                  slot.extent,
                  slot.period.level == ScrubLevel.year
                      ? '${slot.period.date.year}'
                      : monthFormat.format(slot.period.date),
                ),
            ],
            selected: session == null ? null : axis.slots.indexOf(session.slot),
            emphasisedDivider: axis.slots.indexWhere((slot) => slot.period.level == ScrubLevel.year),
          ),
        ),
        for (final (i, window) in windows.indexed)
          PositionedDirectional(
            key: ObjectKey(window),
            top: origin + window.top,
            end: (i + 1) * _kTuning.laneWidth + (_kTuning.laneWidth - _kWindowWidth) / 2,
            width: _kWindowWidth,
            height: window.extent,
            child: _FadeIn(
              child: _LanePanel(
                marks: [
                  for (final (j, period) in window.periods.indexed)
                    _LaneMark(
                      j * window.slotExtent,
                      window.slotExtent,
                      period.level == ScrubLevel.day ? '${period.date.day}' : monthFormat.format(period.date),
                    ),
                ],
                selected: i + 1 < windows.length
                    ? window.periods.indexWhere((period) => identical(period.children, windows[i + 1].periods))
                    : window.indexAt(fingerY),
              ),
            ),
          ),
        if (session != null)
          PositionedDirectional(
            top: (origin + fingerY - _kTickerHeight / 2).clamp(minTop, math.max(minTop, maxBottom - _kTickerHeight)),
            end: fingerDistanceFromEdge + _kTickerGap,
            height: _kTickerHeight,
            child: _Ticker(
              selection: session.selection,
              lane: session.lane,
              deepestLane: session.deepestLane,
              rollDirection: rollDirection,
            ),
          ),
      ],
    );
  }
}

class _LaneMark {
  final double top;
  final double extent;
  final String label;

  const _LaneMark(this.top, this.extent, this.label);
}

class _LanePanel extends StatelessWidget {
  final List<_LaneMark> marks;
  final int? selected;
  final int emphasisedDivider;
  final bool attachedToEdge;

  const _LanePanel({required this.marks, this.selected, this.emphasisedDivider = -1, this.attachedToEdge = false});

  @override
  Widget build(BuildContext context) {
    final labelStyle = context.textTheme.labelSmall?.copyWith(
      fontFamily: 'GoogleSansCode',
      fontWeight: FontWeight.w600,
      fontSize: 10,
      height: 1.0,
    );
    return Material(
      color: kScrubberSurfaceColor,
      shape: context.grained(
        RoundedRectangleBorder(
          borderRadius: attachedToEdge
              ? const BorderRadiusDirectional.only(
                  topStart: _kPanelRadius,
                  bottomStart: _kPanelRadius,
                  topEnd: _kEdgeRadius,
                  bottomEnd: _kEdgeRadius,
                )
              : const BorderRadius.all(_kPanelRadius),
          side: kScrubberOutline,
        ),
      ),
      clipBehavior: Clip.antiAlias,
      child: CustomPaint(
        painter: _LanePainter(
          marks: marks,
          selected: selected,
          emphasisedDivider: emphasisedDivider,
          labelStyle: labelStyle ?? const TextStyle(fontSize: 10),
          textDirection: Directionality.of(context),
        ),
      ),
    );
  }
}

class _LanePainter extends CustomPainter {
  final List<_LaneMark> marks;
  final int? selected;
  final int emphasisedDivider;
  final TextStyle labelStyle;
  final TextDirection textDirection;

  const _LanePainter({
    required this.marks,
    required this.selected,
    required this.emphasisedDivider,
    required this.labelStyle,
    required this.textDirection,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final divider = Paint()
      ..color = kScrubberForegroundColor.withValues(alpha: 0.12)
      ..strokeWidth = 1;
    final emphasised = Paint()
      ..color = kScrubberForegroundColor.withValues(alpha: 0.5)
      ..strokeWidth = 1.5;
    final highlight = Paint()..color = kScrubberForegroundColor;

    final selected = this.selected;
    if (selected != null && selected >= 0 && selected < marks.length) {
      final mark = marks[selected];
      final height = math.max(mark.extent, 14.0);
      final rect = Rect.fromLTWH(3, mark.top + mark.extent / 2 - height / 2, size.width - 6, height);
      canvas.drawRRect(RRect.fromRectAndRadius(rect.deflate(0.5), const Radius.circular(8)), highlight);
    }

    var lastLabelBottom = double.negativeInfinity;
    for (final (i, mark) in marks.indexed) {
      if (i > 0) {
        canvas.drawLine(
          Offset(i == emphasisedDivider ? 4 : 10, mark.top),
          Offset(size.width - (i == emphasisedDivider ? 4 : 10), mark.top),
          i == emphasisedDivider ? emphasised : divider,
        );
      }
      final isSelected = i == selected;
      final centre = mark.top + mark.extent / 2;
      if (!isSelected && centre - _kMinLabelSpacing / 2 < lastLabelBottom) {
        continue;
      }
      final painter = TextPainter(
        text: TextSpan(
          text: mark.label,
          style: labelStyle.copyWith(
            color: isSelected ? Colors.black : kScrubberForegroundColor.withValues(alpha: 0.75),
          ),
        ),
        textDirection: textDirection,
        maxLines: 1,
      )..layout(maxWidth: size.width);
      painter.paint(canvas, Offset((size.width - painter.width) / 2, centre - painter.height / 2));
      lastLabelBottom = centre + _kMinLabelSpacing / 2;
    }
  }

  @override
  bool shouldRepaint(covariant _LanePainter old) =>
      old.selected != selected || old.marks != marks || old.labelStyle != labelStyle;
}

class _FadeIn extends StatelessWidget {
  final Widget child;

  const _FadeIn({required this.child});

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
    tween: Tween(begin: 0.0, end: 1.0),
    duration: _kPanelFadeDuration,
    builder: (context, opacity, child) => Opacity(opacity: opacity, child: child),
    child: child,
  );
}

/// The year, month and day the drag has landed on, each rolling as it changes, with the level being picked largest
class _Ticker extends StatelessWidget {
  final ScrubPeriod selection;
  final int lane;
  final int deepestLane;
  final int rollDirection;

  const _Ticker({required this.selection, required this.lane, required this.deepestLane, required this.rollDirection});

  @override
  Widget build(BuildContext context) {
    final locale = resolvedDateTimeLocale();
    final date = selection.date;
    final level = selection.level;
    final picked = context.textTheme.titleMedium?.copyWith(
      color: kScrubberForegroundColor,
      fontWeight: FontWeight.bold,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
    final muted = context.textTheme.bodyMedium?.copyWith(
      color: kScrubberForegroundColor.withValues(alpha: 0.7),
      fontWeight: FontWeight.w500,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
    TextStyle? styleFor(ScrubLevel drum) => drum == level ? picked : muted;

    return Material(
      color: kScrubberSurfaceColor,
      shape: context.grained(
        const RoundedRectangleBorder(borderRadius: BorderRadius.all(_kPanelRadius), side: kScrubberOutline),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14.0, vertical: 8.0),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            AnimatedSize(
              duration: _kRollDuration,
              curve: Curves.easeOut,
              alignment: AlignmentDirectional.centerEnd,
              child: Row(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.baseline,
                textBaseline: TextBaseline.alphabetic,
                children: [
                  _Drum(text: '${date.year}', style: styleFor(ScrubLevel.year), rollDirection: rollDirection),
                  if (level != ScrubLevel.year) ...[
                    const SizedBox(width: 8),
                    _Drum(
                      text: DateFormat.MMMM(locale).format(date),
                      style: styleFor(ScrubLevel.month),
                      rollDirection: rollDirection,
                    ),
                  ],
                  if (level == ScrubLevel.day) ...[
                    const SizedBox(width: 8),
                    _Drum(
                      text: DateFormat('E d', locale).format(date),
                      style: styleFor(ScrubLevel.day),
                      rollDirection: rollDirection,
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 6),
            _LaneDots(lane: lane, deepestLane: deepestLane),
          ],
        ),
      ),
    );
  }
}

class _Drum extends StatelessWidget {
  final String text;
  final TextStyle? style;
  final int rollDirection;

  const _Drum({required this.text, required this.style, required this.rollDirection});

  @override
  Widget build(BuildContext context) {
    final key = ValueKey(text);
    return AnimatedDefaultTextStyle(
      style: style ?? const TextStyle(),
      duration: _kRollDuration,
      child: ClipRect(
        child: AnimatedSwitcher(
          duration: _kRollDuration,
          switchInCurve: Curves.easeOut,
          switchOutCurve: Curves.easeIn,
          layoutBuilder: (current, previous) =>
              Stack(alignment: AlignmentDirectional.centerEnd, children: [...previous, ?current]),
          transitionBuilder: (child, animation) {
            final entering = child.key == key;
            final from = Offset(0, entering ? 0.7 * rollDirection : -0.7 * rollDirection);
            return SlideTransition(
              position: Tween(begin: from, end: Offset.zero).animate(animation),
              child: FadeTransition(opacity: animation, child: child),
            );
          },
          child: Text(text, key: key),
        ),
      ),
    );
  }
}

class _LaneDots extends StatelessWidget {
  final int lane;
  final int deepestLane;

  const _LaneDots({required this.lane, required this.deepestLane});

  @override
  Widget build(BuildContext context) => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      for (var i = deepestLane; i >= 0; i--)
        AnimatedContainer(
          duration: _kRollDuration,
          margin: const EdgeInsetsDirectional.only(start: 4),
          width: i == lane ? 14 : 5,
          height: 5,
          decoration: BoxDecoration(
            color: kScrubberForegroundColor.withValues(alpha: i == lane ? 0.9 : 0.35),
            borderRadius: const BorderRadius.all(Radius.circular(3)),
          ),
        ),
    ],
  );
}
