import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/enums.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/presentation/actions/action.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/bottom_bar.widget.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_viewer.provider.dart';
import 'package:immich_mobile/providers/asset_viewer/video_player_provider.dart';
import 'package:immich_mobile/providers/infrastructure/asset.provider.dart';
import 'package:immich_mobile/providers/infrastructure/readonly_mode.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/providers/routes.provider.dart';
import 'package:immich_mobile/services/gcast.service.dart';
import 'package:immich_mobile/utils/asset_filter.dart';
import 'package:mocktail/mocktail.dart';
import 'package:native_video_player/native_video_player.dart';

import '../../../service.mocks.dart';
import '../../../unit/factories/remote_asset_factory.dart';
import '../../../widget_tester_extensions.dart';

class MockNativeVideoPlayerController extends Mock implements NativeVideoPlayerController {}

class MockTimelineService extends Mock implements TimelineService {}

class TestReadOnlyModeNotifier extends ReadOnlyModeNotifier {
  @override
  bool build() => true;
}

void main() {
  testWidgets('buttons of different widths have evenly spaced centres', (tester) async {
    const widths = [64.0, 84.0, 90.0, 64.0];
    await tester.pumpWidget(
      Directionality(
        textDirection: .ltr,
        child: Align(
          alignment: .topLeft,
          child: SizedBox(
            width: 411,
            child: EvenlySpacedRow(
              children: [
                for (final (index, width) in widths.indexed) SizedBox(key: ValueKey(index), width: width, height: 40),
              ],
            ),
          ),
        ),
      ),
    );

    final centres = [for (var i = 0; i < widths.length; i++) tester.getCenter(find.byKey(ValueKey(i))).dx];
    final gaps = [for (var i = 1; i < centres.length; i++) centres[i] - centres[i - 1]];
    expect(gaps, everyElement(moreOrLessEquals(411 / widths.length)));
    expect(tester.getSize(find.byType(EvenlySpacedRow)).height, 40);
  });

  testWidgets('player stays bound after local id arrives', (tester) async {
    final searchCopy = RemoteAssetFactory.create(type: .video);
    final mergedCopy = searchCopy.copyWith(localId: 'local-1', isFavorite: true);
    final assetService = MockAssetService();
    final controller = MockNativeVideoPlayerController();
    final timeline = MockTimelineService();
    final updates = StreamController<BaseAsset?>(sync: true);
    when(() => assetService.watchAsset(searchCopy)).thenAnswer((_) => updates.stream);
    when(controller.play).thenAnswer((_) async {});
    when(controller.pause).thenAnswer((_) async {});
    when(() => timeline.origin).thenReturn(.search);

    late WidgetRef ref;

    await tester.pumpConsumerWidget(
      Consumer(
        builder: (context, widgetRef, _) {
          ref = widgetRef;
          return const ViewerBottomBar();
        },
      ),
      overrides: [
        assetServiceProvider.overrideWithValue(assetService),
        assetsActionProvider(ActionSource.viewer).overrideWithValue(const AssetFilter<BaseAsset>({})),
        gCastServiceProvider.overrideWithValue(MockGCastService()),
        inLockedViewProvider.overrideWithValue(true),
        ownedAssetsActionProvider(ActionSource.viewer).overrideWithValue(const AssetFilter<RemoteAsset>({})),
        readonlyModeProvider.overrideWith(TestReadOnlyModeNotifier.new),
        timelineServiceProvider.overrideWithValue(timeline),
      ],
    );

    final viewer = ref.read(assetViewerProvider.notifier);
    viewer.setAsset(searchCopy);
    await tester.pump();
    ref.read(videoPlayerProvider(searchCopy.id).notifier).attachController(controller);
    updates.add(mergedCopy);
    await tester.pump();
    await tester.tap(find.byType(IconButton));
    await tester.pump();

    verify(controller.play).called(1);
    viewer.setShowingDetails(true);
    await tester.pump();
    verify(controller.pause).called(1);

    await tester.pumpWidget(const SizedBox.shrink());
    unawaited(updates.close());
  });
}
