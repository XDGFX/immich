import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/utils/scrub_axis.dart';
import 'package:immich_mobile/infrastructure/repositories/back_gesture_exclusion.repository.dart';
import 'package:immich_mobile/presentation/widgets/timeline/constants.dart';
import 'package:immich_mobile/presentation/widgets/timeline/fixed/segment_builder.dart';
import 'package:immich_mobile/presentation/widgets/timeline/recency_scrubber.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/segment.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.state.dart';
import 'package:immich_mobile/providers/haptic_feedback.provider.dart';
import 'package:immich_mobile/providers/infrastructure/back_gesture_exclusion.provider.dart';
import 'package:intl/date_symbol_data_local.dart';

class _NoHaptics extends HapticNotifier {
  _NoHaptics(super.ref);

  @override
  void selectionClick() {}

  @override
  void mediumImpact() {}
}

void main() {
  const screen = Size(400, 800);
  const tuning = ScrubTuning();
  final thisYear = DateTime.now().year;

  final segments = FixedSegmentBuilder(
    buckets: [
      for (var year = thisYear; year >= thisYear - 10; year--)
        for (var month = 12; month >= 1; month--)
          for (final day in [25, 12, 3]) TimeBucket(date: DateTime(year, month, day), assetCount: 8),
    ],
    tileHeight: 100,
    columnCount: 4,
    groupBy: GroupAssetsBy.day,
  ).generate();
  final axis = ScrubAxis(
    scrubPeriodsOf([
      for (final segment in segments)
        (date: (segment.bucket as TimeBucket).date, assetCount: segment.bucket.assetCount),
    ], bucketsAreDays: true),
    extent: screen.height,
    currentYear: thisYear,
  );

  setUpAll(initializeDateFormatting);

  test('a month on the track names its year only when it is an earlier one', () {
    bool namesYear(int year, {required bool isOnTrack}) => scrubLabelOf(
      ScrubPeriod(level: ScrubLevel.month, date: DateTime(year, 11), firstBucket: 0, bucketCount: 1, assetCount: 1),
      isOnTrack: isOnTrack,
      currentYear: thisYear,
      locale: 'en',
    ).contains('$year');

    expect(namesYear(thisYear, isOnTrack: true), isFalse);
    expect(namesYear(thisYear - 1, isOnTrack: true), isTrue);
    expect(namesYear(thisYear - 1, isOnTrack: false), isFalse);
  });

  testWidgets('dragging down the edge lands on years, and inwards on that year\'s months and then a day', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1.0;
    tester.view.physicalSize = screen;
    addTearDown(tester.view.reset);
    final controller = ScrollController();
    addTearDown(controller.dispose);
    final scrolledTo = <Segment>[];

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          hapticFeedbackProvider.overrideWith(_NoHaptics.new),
          backGestureExclusionProvider.overrideWithValue(BackGestureExclusionRepository(null)),
        ],
        child: MaterialApp(
          home: PrimaryScrollController(
            controller: controller,
            child: RecencyScrubber(
              layoutSegments: segments,
              timelineHeight: screen.height,
              topPadding: 0,
              bottomPadding: 0,
              scrollSegmentToTop: scrolledTo.add,
              child: CustomScrollView(
                primary: true,
                slivers: [SliverToBoxAdapter(child: SizedBox(height: segments.last.endOffset))],
              ),
            ),
          ),
        ),
      ),
    );
    controller.jumpTo(1);
    await tester.pump();
    await tester.pump(kTimelineScrubberFadeInDuration);

    final year = axis.slots[tuning.recentMonths + 3];
    final fingerY = year.top + year.extent / 2 + kScrubberThumbHeight / 2;
    final gesture = await tester.startGesture(const Offset(390, kScrubberThumbHeight / 2));
    await gesture.moveTo(Offset(390, fingerY));
    expect(scrolledTo.last, segments[year.period.firstBucket], reason: 'the year');
    final container = ProviderScope.containerOf(tester.element(find.byType(RecencyScrubber)));
    bool deferred() => container.read(timelineStateProvider).recommendDeferredLoading;
    expect(deferred(), isTrue, reason: 'rows wait while the date changes');
    await tester.pump(kRecencyScrubSettleDelay);
    expect(deferred(), isFalse, reason: 'rows load once the finger rests');

    await gesture.moveTo(Offset(screen.width - (tuning.laneWidth + tuning.laneHysteresis + 4), fingerY));
    final month = (scrolledTo.last.bucket as TimeBucket).date;
    expect(month.year, year.period.date.year, reason: 'a month of that year');

    await gesture.moveTo(Offset(screen.width - (2 * tuning.laneWidth + tuning.laneHysteresis + 4), fingerY));
    final day = (scrolledTo.last.bucket as TimeBucket).date;
    expect((day.year, day.month), (month.year, month.month), reason: 'a day of that month');

    await gesture.up();
    await tester.pump(kTimelineScrubberFadeOutDuration);
    await tester.pumpAndSettle();
  });
}
