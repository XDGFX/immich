import 'dart:math' as math;

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/config/app_config.dart';
import 'package:immich_mobile/domain/models/events.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/utils/event_stream.dart';
import 'package:immich_mobile/presentation/widgets/timeline/header.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.widget.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/routing/app_navigation_observer.dart';

import '../../../fixtures/asset.stub.dart';

void main() {
  testWidgets('a scroll-to-date event puts the date\'s header right under the status bar, without animating', (
    tester,
  ) async {
    const statusBarHeight = 30.0;
    tester.view.devicePixelRatio = 3.0;
    tester.view.physicalSize = const Size(1206, 2622);
    tester.view.padding = const FakeViewPadding(top: statusBarHeight * 3);
    addTearDown(tester.view.reset);

    final buckets = [
      TimeBucket(date: DateTime(2025, 3, 20), assetCount: 60),
      TimeBucket(date: DateTime(2025, 3, 5), assetCount: 60),
      TimeBucket(date: DateTime(2025, 2, 18), assetCount: 60),
      TimeBucket(date: DateTime(2025, 2, 2), assetCount: 60),
      TimeBucket(date: DateTime(2025, 1, 10), assetCount: 60),
    ];
    final assets = List<BaseAsset>.generate(300, (i) => LocalAssetStub.image1.copyWith(id: 'a$i'));
    final service = TimelineService((
      assetSource: (i, n) async => assets.sublist(i, math.min(i + n, assets.length)),
      bucketSource: () => Stream.value(buckets),
      origin: TimelineOrigin.main,
    ));
    addTearDown(service.dispose);

    final router = RootStackRouter.build(
      routes: [
        AutoRoute(
          initial: true,
          page: PageInfo(
            'Timeline',
            builder: (_) => const Timeline(
              withScrubber: false,
              readOnly: true,
              groupBy: GroupAssetsBy.day,
              appBar: SliverAppBar(floating: true, title: Text('photos')),
            ),
          ),
        ),
      ],
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          timelineServiceProvider.overrideWithValue(service),
          appConfigProvider.overrideWithValue(const AppConfig()),
        ],
        child: MaterialApp.router(
          routerConfig: router.config(navigatorObservers: () => [TransitioningRouteObserver()]),
        ),
      ),
    );
    // Segment stream resolves
    await tester.pump();
    // Asset buffer settles
    await tester.pump();
    // Thumbnails will fail to load
    tester.takeException();

    Finder headerOf(DateTime date) =>
        find.byWidgetPredicate((widget) => widget is TimelineHeader && (widget.bucket as TimeBucket).date == date);

    EventStream.shared.emit(ScrollToDateEvent(DateTime(2025, 2, 18)));
    // The event arrives, then one frame is drawn. No time passes, so an animated scroll would not have moved.
    await tester.pump();
    await tester.pump();
    tester.takeException();

    expect(tester.getRect(headerOf(DateTime(2025, 2, 18))).top, statusBarHeight);
  });
}
