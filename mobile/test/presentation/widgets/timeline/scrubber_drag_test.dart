import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/constants.dart';
import 'package:immich_mobile/presentation/widgets/timeline/fixed/segment_builder.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrub_speed.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrubber.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/segment.model.dart';
import 'package:immich_mobile/providers/haptic_feedback.provider.dart';

class _NoHaptics extends HapticNotifier {
  _NoHaptics(super.ref);

  @override
  void selectionClick() {}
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
  }) async {
    tester.view.devicePixelRatio = 1.0;
    tester.view.physicalSize = screen;
    addTearDown(tester.view.reset);
    final controller = ScrollController();
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [hapticFeedbackProvider.overrideWith(_NoHaptics.new)],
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

  testWidgets('a drag can start at the inner edge of the area the stock handle took touches in', (tester) async {
    const stockHandleWidth = 28.8;
    final controller = await pumpScrubber(tester, segments: fewMonths, scrolledTo: scrolledTo);
    final scrollPerTrackPixel = controller.position.maxScrollExtent / screen.height;
    final grab = Offset(screen.width - stockHandleWidth + 1, thumbTop(controller) + kScrubberThumbHeight / 2);

    final gesture = await tester.startGesture(grab);
    await gesture.moveBy(const Offset(0, 20));
    await gesture.moveBy(const Offset(0, 20));
    expect(controller.offset, closeTo(scrolledTo + 40 * scrollPerTrackPixel, 1e-6));

    await gesture.up();
    await letThumbFadeOut(tester);
  });
}
