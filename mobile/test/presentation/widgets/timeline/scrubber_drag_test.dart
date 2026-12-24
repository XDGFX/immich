import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/infrastructure/repositories/back_gesture_exclusion.repository.dart';
import 'package:immich_mobile/platform/system_gesture_api.g.dart';
import 'package:immich_mobile/presentation/widgets/timeline/constants.dart';
import 'package:immich_mobile/presentation/widgets/timeline/fixed/segment_builder.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrub_gauge.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrub_speed.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrubber.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrubber_chrome.dart';
import 'package:immich_mobile/presentation/widgets/timeline/segment.model.dart';
import 'package:immich_mobile/providers/haptic_feedback.provider.dart';
import 'package:immich_mobile/providers/infrastructure/back_gesture_exclusion.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';

class _NoHaptics extends HapticNotifier {
  _NoHaptics(super.ref);

  @override
  void selectionClick() {}
}

// Stands in for the platform, holding what the back gesture is kept out of, in physical pixels
class _BackGestureApi extends SystemGestureApi {
  Rect? excluded;

  @override
  Future<void> setBackGestureExclusion(int left, int top, int right, int bottom) async =>
      excluded = Rect.fromLTRB(left.toDouble(), top.toDouble(), right.toDouble(), bottom.toDouble());

  @override
  Future<void> clearBackGestureExclusion() async => excluded = null;
}

void main() {
  const screen = Size(400, 800);
  const scrolledTo = 1000.0;

  List<Segment> monthSegments(List<TimeBucket> months) =>
      FixedSegmentBuilder(buckets: months, tileHeight: 100, columnCount: 4, groupBy: GroupAssetsBy.month).generate();

  // Too few months to snap to
  final fewMonths = monthSegments([
    TimeBucket(date: DateTime(2025, 3), assetCount: 100),
    TimeBucket(date: DateTime(2025, 2), assetCount: 100),
    TimeBucket(date: DateTime(2025, 1), assetCount: 100),
  ]);

  // A scrubber over [segments], scrolled to [scrolledTo] so that its thumb shows
  Future<ScrollController> pumpScrubber(
    WidgetTester tester, {
    required List<Segment> segments,
    required double scrolledTo,
    ValueChanged<Segment>? scrollSegmentToTop,
    double pixelRatio = 1.0,
    SystemGestureApi? backGestureApi,
    PersonalSettings settings = const PersonalSettings(),
  }) async {
    tester.view.devicePixelRatio = pixelRatio;
    tester.view.physicalSize = screen * pixelRatio;
    addTearDown(tester.view.reset);
    final controller = ScrollController();
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          hapticFeedbackProvider.overrideWith(_NoHaptics.new),
          backGestureExclusionProvider.overrideWithValue(BackGestureExclusionRepository(backGestureApi)),
          personalSettingsProvider.overrideWithValue(settings),
        ],
        child: MaterialApp(
          home: PrimaryScrollController(
            controller: controller,
            child: Scrubber(
              layoutSegments: segments,
              timelineHeight: screen.height,
              scrollSegmentToTop: scrollSegmentToTop ?? (_) {},
              child: CustomScrollView(
                primary: true,
                slivers: [SliverToBoxAdapter(child: SizedBox(height: segments.last.endOffset))],
              ),
            ),
          ),
        ),
      ),
    );
    controller.jumpTo(scrolledTo);
    await tester.pump();
    await tester.pump(kTimelineScrubberFadeInDuration);
    return controller;
  }

  Future<void> letThumbFadeOut(WidgetTester tester) async {
    await tester.pump(kTimelineScrubberFadeOutDuration);
    await tester.pumpAndSettle();
  }

  double thumbTop(ScrollController controller) =>
      controller.offset * screen.height / controller.position.maxScrollExtent;

  // At the screen's edge, near the bottom of the handle
  Offset lowOnHandle(ScrollController controller) =>
      Offset(screen.width - 10, thumbTop(controller) + kScrubberThumbHeight - 4);

  testWidgets('a drag moves the timeline by the finger\'s movement, wherever the handle was grabbed, and slows once '
      'the finger is out among the photos', (tester) async {
    final controller = await pumpScrubber(tester, segments: fewMonths, scrolledTo: scrolledTo);
    final scrollPerTrackPixel = controller.position.maxScrollExtent / screen.height;

    final gesture = await tester.startGesture(lowOnHandle(controller));
    await gesture.moveBy(const Offset(0, 40));
    await gesture.moveBy(const Offset(0, 100));
    expect(controller.offset, closeTo(scrolledTo + 140 * scrollPerTrackPixel, 1e-6), reason: 'at the edge');

    await gesture.moveBy(Offset(-screen.width * kScrubSlowestRateWidthFraction, 0));
    expect(controller.offset, closeTo(scrolledTo + 140 * scrollPerTrackPixel, 1e-6), reason: 'sideways only');

    await gesture.moveBy(const Offset(0, 100));
    expect(
      controller.offset,
      closeTo(scrolledTo + (140 + 100 * kScrubSlowestRate) * scrollPerTrackPixel, 1e-6),
      reason: 'slowed',
    );

    await gesture.up();
    await letThumbFadeOut(tester);
  });

  testWidgets('with fine scrubbing switched off, the thumb follows the finger at full speed anywhere, with no gauge', (
    tester,
  ) async {
    final controller = await pumpScrubber(
      tester,
      segments: fewMonths,
      scrolledTo: scrolledTo,
      settings: .off([.fineScrubbing]),
    );
    final scrollPerTrackPixel = controller.position.maxScrollExtent / screen.height;
    final grab = lowOnHandle(controller);

    final gesture = await tester.startGesture(grab);
    await gesture.moveBy(const Offset(0, 40));
    await gesture.moveBy(Offset(-screen.width * kScrubSlowestRateWidthFraction, 0));
    await gesture.moveBy(const Offset(0, 100));

    await tester.pump();

    expect(controller.offset, closeTo((grab.dy + 140) * scrollPerTrackPixel, 1e-6));
    expect(find.byType(ScrubGauge), findsOneWidget, reason: 'the date shows');
    expect(find.descendant(of: find.byType(ScrubGauge), matching: find.byType(CustomPaint)), findsNothing);

    await gesture.up();
    await letThumbFadeOut(tester);
  });

  testWidgets('on a timeline that snaps to months, a drag reaches the month its movement covers, at the edge and '
      'slowed', (tester) async {
    const monthCount = 120;
    const startMonth = 30;
    // Months of equal size share the track equally
    final trackPerMonth = screen.height / monthCount;
    final months = [for (var i = 0; i < monthCount; i++) TimeBucket(date: DateTime(2025, 12 - i), assetCount: 40)];
    final segments = monthSegments(months);
    final reached = <DateTime>[];
    final controller = await pumpScrubber(
      tester,
      segments: segments,
      scrolledTo: segments[startMonth].startOffset,
      scrollSegmentToTop: (segment) => reached.add((segment.bucket as TimeBucket).date),
    );

    final gesture = await tester.startGesture(lowOnHandle(controller));
    await gesture.moveBy(Offset(0, 12 * trackPerMonth));
    expect(reached.last, months[startMonth + 12].date, reason: 'at the edge');

    await gesture.moveBy(Offset(-screen.width * kScrubSlowestRateWidthFraction, 0));
    await gesture.moveBy(Offset(0, 3 * trackPerMonth / kScrubSlowestRate));
    expect(reached.last, months[startMonth + 15].date, reason: 'slowed');

    await gesture.up();
    await letThumbFadeOut(tester);
  });

  testWidgets('a drag can start at the inner corner of the handle\'s touch area', (tester) async {
    final controller = await pumpScrubber(tester, segments: fewMonths, scrolledTo: scrolledTo);
    final scrollPerTrackPixel = controller.position.maxScrollExtent / screen.height;
    final grab = Offset(screen.width - kScrubberThumbTouchSize.width + 1, thumbTop(controller) + 1);

    final gesture = await tester.startGesture(grab);
    await gesture.moveBy(const Offset(0, 20));
    await gesture.moveBy(const Offset(0, 20));
    expect(controller.offset, closeTo(scrolledTo + 40 * scrollPerTrackPixel, 1e-6));

    await gesture.up();
    await letThumbFadeOut(tester);
  });

  group('the back gesture', () {
    const pixelRatio = 2.0;

    // The whole pixels the touch area reaches into
    Rect touchAreaInPixels(ScrollController controller) {
      final touchArea =
          Offset(screen.width - kScrubberThumbTouchSize.width, thumbTop(controller)) & kScrubberThumbTouchSize;
      return Rect.fromLTRB(
        (touchArea.left * pixelRatio).floorToDouble(),
        (touchArea.top * pixelRatio).floorToDouble(),
        (touchArea.right * pixelRatio).ceilToDouble(),
        (touchArea.bottom * pixelRatio).ceilToDouble(),
      );
    }

    testWidgets('is kept out of the handle\'s touch area from when the handle shows, through a drag, until it hides', (
      tester,
    ) async {
      final api = _BackGestureApi();
      final controller = await pumpScrubber(
        tester,
        segments: fewMonths,
        scrolledTo: scrolledTo,
        pixelRatio: pixelRatio,
        backGestureApi: api,
      );
      final shownAt = touchAreaInPixels(controller);
      expect(api.excluded, shownAt, reason: 'shown by a scroll');

      final gesture = await tester.startGesture(lowOnHandle(controller));
      await gesture.moveBy(const Offset(0, 40));
      await gesture.moveBy(const Offset(0, 100));
      expect(api.excluded, touchAreaInPixels(controller), reason: 'dragging');
      expect(api.excluded, isNot(shownAt));

      await gesture.up();
      expect(api.excluded, isNotNull, reason: 'still showing');

      await letThumbFadeOut(tester);
      expect(api.excluded, isNull, reason: 'hidden');
    });

    testWidgets('is let back in when the timeline goes away with its handle showing', (tester) async {
      final api = _BackGestureApi();
      await pumpScrubber(tester, segments: fewMonths, scrolledTo: scrolledTo, backGestureApi: api);
      expect(api.excluded, isNotNull);

      await tester.pumpWidget(const SizedBox());

      expect(api.excluded, isNull);
    });
  });

  testWidgets('the gauge beside the date follows how far the finger is from the edge, and rests when it lifts', (
    tester,
  ) async {
    final controller = await pumpScrubber(tester, segments: fewMonths, scrolledTo: scrolledTo);
    double fineness() => tester.widget<ScrubGauge>(find.byType(ScrubGauge)).fineness.value;

    final gesture = await tester.startGesture(lowOnHandle(controller));
    await gesture.moveBy(const Offset(0, 40));
    await gesture.moveBy(const Offset(0, 10));
    await tester.pump();
    expect(fineness(), 0.0, reason: 'at the edge');

    await gesture.moveBy(Offset(-screen.width * kScrubSlowestRateWidthFraction, 0));
    expect(fineness(), 1.0, reason: 'out among the photos');

    await gesture.up();
    expect(fineness(), 0.0, reason: 'lifted');
    await letThumbFadeOut(tester);
  });
}
