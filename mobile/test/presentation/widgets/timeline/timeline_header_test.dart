import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/presentation/widgets/timeline/header.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/segment_builder.dart';
import 'package:immich_mobile/providers/infrastructure/readonly_mode.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';

class _ReadOnlyModeOff extends ReadOnlyModeNotifier {
  @override
  bool build() => false;
}

void main() {
  for (final header in [HeaderType.month, HeaderType.day, HeaderType.monthAndDay]) {
    testWidgets('a $header header given room to grow is as tall as the extent its segment reserves', (tester) async {
      final bucket = TimeBucket(date: DateTime(2025, 1, 1), assetCount: 3);
      final service = TimelineService((
        assetSource: (_, _) async => const [],
        bucketSource: () => Stream.value([bucket]),
        origin: TimelineOrigin.main,
      ));
      addTearDown(service.dispose);
      final extent = SegmentBuilder.headerExtent(header);

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            timelineServiceProvider.overrideWithValue(service),
            readonlyModeProvider.overrideWith(_ReadOnlyModeOff.new),
          ],
          child: MaterialApp(
            home: Scaffold(
              body: Align(
                alignment: Alignment.topLeft,
                child: TimelineHeader(bucket: bucket, header: header, height: extent, assetOffset: 0),
              ),
            ),
          ),
        ),
      );

      expect(find.byType(IconButton), findsOneWidget);
      expect(tester.getSize(find.byType(TimelineHeader)).height, extent);
    });
  }
}
