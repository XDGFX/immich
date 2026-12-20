import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/events.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/utils/event_stream.dart';
import 'package:immich_mobile/presentation/widgets/timeline/fixed/segment_builder.dart';
import 'package:immich_mobile/presentation/widgets/timeline/jump_to_date.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.state.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';

void main() {
  testWidgets('choosing a year and then a month sends the timeline to that month\'s first bucket', (tester) async {
    final segments = FixedSegmentBuilder(
      buckets: [
        TimeBucket(date: DateTime(2025, 1, 4), assetCount: 3),
        TimeBucket(date: DateTime(2024, 3, 20), assetCount: 7),
        TimeBucket(date: DateTime(2024, 3, 5), assetCount: 4),
      ],
      tileHeight: 100,
      columnCount: 4,
    ).generate();
    final events = <ScrollToDateEvent>[];
    final subscription = EventStream.shared.listen<ScrollToDateEvent>(events.add);
    addTearDown(subscription.cancel);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [timelineSegmentProvider.overrideWith((ref) => Stream.value(segments))],
        child: MaterialApp(
          home: Scaffold(
            // the timeline keeps its segments loaded while its app bar is on screen
            body: Consumer(
              builder: (_, ref, child) {
                ref.watch(timelineSegmentProvider);
                return child!;
              },
              child: const JumpToDateButton(),
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    await tester.tap(find.byType(JumpToDateButton));
    await tester.pumpAndSettle();
    expect(
      tester.getTopLeft(find.text('2025')).dy,
      lessThan(tester.getTopLeft(find.text('2024')).dy),
      reason: 'newest year first',
    );

    await tester.tap(find.text('2024'));
    await tester.pumpAndSettle();
    expect(tester.widget<TextButton>(find.widgetWithText(TextButton, 'Feb')).enabled, isFalse);

    await tester.tap(find.widgetWithText(TextButton, 'Mar'));
    await tester.pumpAndSettle();
    expect(find.byType(JumpToDateSheet), findsNothing);
    expect(events.map((event) => event.date), [DateTime(2024, 3, 20)]);
  });

  testWidgets('with jump to month switched off, there is no button', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          personalSettingsProvider.overrideWithValue(.off([.jumpToMonth])),
        ],
        child: const MaterialApp(home: Scaffold(body: JumpToDateButton())),
      ),
    );

    expect(find.byType(IconButton), findsNothing);
  });
}
