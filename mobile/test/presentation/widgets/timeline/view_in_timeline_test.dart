import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/enums.dart';
import 'package:immich_mobile/domain/models/events.model.dart';
import 'package:immich_mobile/domain/utils/event_stream.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';
import 'package:immich_mobile/presentation/widgets/action_buttons/base_action_button.widget.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/routing/router.dart';
import 'package:immich_mobile/utils/action_button.utils.dart';
import 'package:intl/date_symbol_data_local.dart';

import '../../../medium/repository_context.dart';

void main() {
  setUpAll(() async {
    await initializeDateFormatting();
  });

  testWidgets('"view in timeline" in the viewer sends the timeline to the day the photo is under there', (
    tester,
  ) async {
    final ctx = MediumRepositoryContext();
    addTearDown(ctx.dispose);
    final asset = (await tester.runAsync(() async {
      final user = await ctx.newUser();
      // 08:30 on 5 March, eleven hours ahead of UTC
      await ctx.newRemoteAsset(
        ownerId: user.id,
        createdAt: DateTime.utc(2025, 3, 4, 21, 30),
        localDateTime: DateTime.utc(2025, 3, 5, 8, 30),
      );
      return (await TimelineRepository(ctx.db).main([user.id], .day).assetSource(0, 1)).single;
    }))!;
    final events = <ScrollToDateEvent>[];
    final subscription = EventStream.shared.listen<ScrollToDateEvent>(events.add);
    addTearDown(subscription.cancel);

    late BuildContext viewer;
    final router = RootStackRouter.build(
      routes: [
        AutoRoute(
          initial: true,
          page: PageInfo(
            'Viewer',
            builder: (_) => Builder(
              builder: (context) {
                viewer = context;
                return const SizedBox.shrink();
              },
            ),
          ),
        ),
        AutoRoute(
          page: PageInfo(TabShellRoute.name, builder: (_) => const AutoRouter()),
          children: [AutoRoute(page: PageInfo(MainTimelineRoute.name, builder: (_) => const SizedBox.shrink()))],
        ),
      ],
    );
    await tester.pumpWidget(
      ProviderScope(
        overrides: [driftProvider.overrideWithValue(ctx.db)],
        child: MaterialApp.router(routerConfig: router.config()),
      ),
    );
    await tester.pumpAndSettle();

    final button =
        ActionButtonType.viewInTimeline.buildButton(
              ActionButtonContext(
                asset: asset,
                isOwner: true,
                isArchived: false,
                isStacked: false,
                isInLockedView: false,
                currentAlbum: null,
                advancedTroubleshooting: false,
                source: ActionSource.viewer,
              ),
              viewer,
            )
            as BaseActionButton;
    button.onPressed!();
    await tester.pumpAndSettle();

    expect(events.map((event) => (event.date.year, event.date.month, event.date.day)), [(2025, 3, 5)]);
  });
}
