import 'dart:math' as math;

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/config/app_config.dart';
import 'package:immich_mobile/domain/models/events.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/utils/event_stream.dart';
import 'package:immich_mobile/presentation/widgets/images/thumbnail_tile.widget.dart';
import 'package:immich_mobile/presentation/widgets/navigation/floating_tab_bar.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.widget.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:mocktail/mocktail.dart';

import '../../../fixtures/asset.stub.dart';
import '../../../unit/presentation/presentation_context.dart';

void main() {
  final assets = List<BaseAsset>.generate(200, (i) => LocalAssetStub.image1.copyWith(id: 'a$i'));

  setUpAll(() => registerFallbackValue(LocalAssetStub.image1));

  testWidgets('a closed viewer brings its photo into view above the floating tab bar', (tester) async {
    final context = await PresentationContext.create();
    addTearDown(context.dispose);
    when(() => context.service.asset.service.watchAsset(any())).thenAnswer((_) => const Stream.empty());
    tester.view.devicePixelRatio = 3.0;
    tester.view.physicalSize = const Size(1206, 2622);
    tester.view.padding = const FakeViewPadding(top: 90, bottom: 72);
    tester.view.viewPadding = const FakeViewPadding(top: 90, bottom: 72);
    addTearDown(tester.view.reset);

    final service = TimelineService((
      assetSource: (i, n) async => assets.sublist(i, math.min(i + n, assets.length)),
      bucketSource: () => Stream.value([TimeBucket(date: DateTime(2025), assetCount: assets.length)]),
      origin: TimelineOrigin.main,
    ));
    addTearDown(service.dispose);

    // The tab shell's scaffold: the body runs behind the bar and is told its height as bottom padding.
    final router = RootStackRouter.build(
      routes: [
        AutoRoute(
          initial: true,
          page: PageInfo(
            'Timeline',
            builder: (_) => Scaffold(
              resizeToAvoidBottomInset: false,
              extendBody: true,
              body: const Timeline(
                withScrubber: false,
                groupBy: GroupAssetsBy.none,
                appBar: SliverAppBar(floating: true, title: Text('photos')),
              ),
              bottomNavigationBar: FloatingTabBar(
                destinations: const [
                  NavigationDestination(icon: Icon(Icons.photo), label: 'photos'),
                  NavigationDestination(icon: Icon(Icons.search), label: 'search'),
                ],
                selectedIndex: 0,
                detachedIndex: 1,
                onDestinationSelected: (_) {},
              ),
            ),
          ),
        ),
      ],
    );

    await tester.pumpTestWidget(
      context,
      Router.withConfig(config: router.config()),
      overrides: [
        timelineServiceProvider.overrideWithValue(service),
        appConfigProvider.overrideWithValue(const AppConfig()),
      ],
      expectSettle: false,
    );
    // Segment stream resolves, then the first buffer
    await tester.pump();
    await tester.pump();

    final barTop = tester.getRect(find.byType(FloatingTabBar)).top;
    expect(tester.getRect(find.byType(Timeline)).bottom, greaterThan(barTop), reason: 'runs behind the bar');

    EventStream.shared.emit(ViewerClosedEvent(assets[150]));
    await tester.pumpAndSettle();

    final tile = find.byWidgetPredicate((w) => w is ThumbnailTile && w.asset?.id == 'a150');
    expect(tester.getRect(tile).bottom, lessThanOrEqualTo(barTop), reason: 'not behind the bar');
  });
}
