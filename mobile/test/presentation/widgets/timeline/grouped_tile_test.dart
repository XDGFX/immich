import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/config/app_config.dart';
import 'package:immich_mobile/domain/models/events.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/utils/asset_groups.dart';
import 'package:immich_mobile/domain/utils/event_stream.dart';
import 'package:immich_mobile/presentation/widgets/images/thumbnail_tile.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.widget.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/routing/router.dart';
import 'package:mocktail/mocktail.dart';

import '../../../fixtures/asset.stub.dart';
import '../../../unit/presentation/presentation_context.dart';

void main() {
  setUpAll(() => registerFallbackValue(LocalAssetStub.image1));

  // Bursts of three, far apart: tile n stands for 'n-0', 'n-1' and 'n-2'.
  final photos = [
    for (var burst = 0; burst < 200; burst++)
      for (var i = 0; i < 3; i++)
        LocalAssetStub.image1.copyWith(id: '$burst-$i', createdAt: DateTime(2025).add(burstGap * (burst * 3))),
  ];
  final groups = AssetGroups.byShot(photos);

  Finder tile(int burst) => find.byWidgetPredicate((w) => w is ThumbnailTile && w.asset?.id == '$burst-0');

  Future<StackRouter> pumpGrid(WidgetTester tester) async {
    final context = await PresentationContext.create();
    addTearDown(context.dispose);
    when(() => context.service.asset.service.watchAsset(any())).thenAnswer((_) => const Stream.empty());

    TimelineService timelineOf(List<BaseAsset> assets) {
      final service = TimelineService((
        assetSource: (i, n) async => assets.skip(i).take(n).toList(),
        bucketSource: () => Stream.value([Bucket(assetCount: assets.length)]),
        origin: TimelineOrigin.search,
      ));
      addTearDown(service.dispose);
      return service;
    }

    final router = RootStackRouter.build(
      routes: [
        AutoRoute(
          initial: true,
          page: PageInfo(
            'Timeline',
            builder: (_) =>
                const Scaffold(body: Timeline(withScrubber: false, groupBy: GroupAssetsBy.none, appBar: null)),
          ),
        ),
        AutoRoute(page: AssetViewerRoute.page),
      ],
    );
    await tester.pumpTestWidget(
      context,
      Router.withConfig(config: router.config()),
      overrides: [
        timelineServiceProvider.overrideWithValue(timelineOf(groups.covers)),
        groupedTimelineProvider.overrideWithValue((everyPhoto: timelineOf(groups.all), groups: () => groups)),
        appConfigProvider.overrideWithValue(const AppConfig()),
      ],
      expectSettle: false,
    );
    await tester.pump();
    await tester.pump();
    return router;
  }

  testWidgets('tapping a tile opens its photo among all of them, with the rest of its burst next', (tester) async {
    final router = await pumpGrid(tester);
    expect(tester.widget<ThumbnailTile>(tile(2)).groupSize, 3);

    await tester.tap(tile(2));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 600));

    final args = router.current.argsAs<AssetViewerRouteArgs>();
    final viewed = args.timelineService.getAssets(args.initialIndex, 4).map((asset) => asset.id);
    expect(viewed, ['2-0', '2-1', '2-2', '3-0']);
  });

  testWidgets('closing the viewer on another photo of a burst brings the tile of that burst into view', (tester) async {
    await pumpGrid(tester);
    expect(tile(150), findsNothing);

    EventStream.shared.emit(ViewerClosedEvent(photos.firstWhere((photo) => photo.id == '150-2')));
    await tester.pumpAndSettle();

    expect(tile(150), findsOneWidget);
  });
}
