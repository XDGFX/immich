import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/config/app_config.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/presentation/widgets/images/thumbnail_tile.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.widget.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/routing/app_navigation_observer.dart';

import '../../../fixtures/asset.stub.dart';

void main() {
  late StreamController<List<Bucket>> buckets;
  late List<BaseAsset> assets;

  List<BaseAsset> day(String name, int count) => [
    for (var i = 0; i < count; i++) LocalAssetStub.image1.copyWith(id: '$name-$i'),
  ];

  TileBucket bucket(DateTime date, List<BaseAsset> tiles) =>
      TileBucket(date: date, assetCount: tiles.length, lines: tiles.map((tile) => 'l${tile.localId}:').join('\n'));

  Future<void> show(WidgetTester tester, List<(DateTime, List<BaseAsset>)> days) async {
    assets = [for (final (_, tiles) in days) ...tiles];
    buckets.add([for (final (date, tiles) in days) bucket(date, tiles)]);
    await tester.pump();
    await tester.pump();
    tester.takeException();
  }

  Future<ScrollPosition> pumpTimeline(WidgetTester tester) async {
    buckets = StreamController();
    assets = [];
    final service = TimelineService((
      assetSource: (index, count) async => assets.skip(index).take(count).toList(),
      bucketSource: () => buckets.stream,
      origin: TimelineOrigin.main,
    ));
    addTearDown(service.dispose);
    addTearDown(buckets.close);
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
    await show(tester, [(DateTime(2025, 3, 20), day('march', 60)), (DateTime(2025, 2, 18), day('february', 200))]);
    return tester
        .state<ScrollableState>(find.descendant(of: find.byType(Timeline), matching: find.byType(Scrollable)).first)
        .position;
  }

  Finder tile(String id) => find.byWidgetPredicate((widget) => widget is ThumbnailTile && widget.asset?.localId == id);

  testWidgets('photos arriving above do not move what is on screen', (tester) async {
    final position = await pumpTimeline(tester);
    position.jumpTo(3500);
    await tester.pump(const Duration(milliseconds: 200));
    await tester.pump();
    tester.takeException();
    final onScreen = find
        .byType(ThumbnailTile)
        .evaluate()
        .map((element) => element.widget as ThumbnailTile)
        .firstWhere((widget) => tester.getRect(tile(widget.asset!.localId!)).top > 100)
        .asset!
        .localId!;
    final before = tester.getRect(tile(onScreen));

    await show(tester, [
      (DateTime(2025, 4, 1), day('april', 30)),
      (DateTime(2025, 3, 20), day('march', 60)),
      (DateTime(2025, 2, 18), day('february', 200)),
    ]);

    expect(tester.getRect(tile(onScreen)), before);
  });

  testWidgets('at the top, photos that arrive show', (tester) async {
    final position = await pumpTimeline(tester);

    await show(tester, [(DateTime(2025, 4, 1), day('april', 3)), (DateTime(2025, 3, 20), day('march', 60))]);

    expect(position.pixels, 0);
    expect(tile('april-0'), findsOneWidget);
  });
}
