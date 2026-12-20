import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/config/app_config.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.widget.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';

void main() {
  testWidgets('the timeline reports itself shown once, after the first frame that has its data', (tester) async {
    final buckets = StreamController<List<Bucket>>.broadcast();
    addTearDown(buckets.close);
    final service = TimelineService((
      assetSource: (_, _) async => const <BaseAsset>[],
      bucketSource: () => buckets.stream,
      origin: TimelineOrigin.main,
    ));
    addTearDown(service.dispose);
    var shown = 0;

    final router = RootStackRouter.build(
      routes: [
        AutoRoute(
          initial: true,
          page: PageInfo(
            'Timeline',
            builder: (_) => Timeline(
              withScrubber: false,
              readOnly: true,
              groupBy: GroupAssetsBy.none,
              appBar: const SliverToBoxAdapter(child: SizedBox.shrink()),
              onShown: () => shown++,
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
        child: MaterialApp.router(routerConfig: router.config()),
      ),
    );
    await tester.pump();
    expect(shown, 0, reason: 'still loading');

    buckets.add(const []);
    await tester.pump();
    await tester.pump();
    buckets.add(const []);
    await tester.pump();
    await tester.pump();

    expect(shown, 1);
  });
}
