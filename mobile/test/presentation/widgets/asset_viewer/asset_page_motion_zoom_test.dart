import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/locales.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/generated/codegen_loader.g.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/asset_page.widget.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_viewer.provider.dart';
import 'package:immich_mobile/providers/asset_viewer/is_motion_video_playing.provider.dart';
import 'package:immich_mobile/providers/infrastructure/storage.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/widgets/photo_view/photo_view.dart';
import 'package:mocktail/mocktail.dart';

import '../../../fixtures/asset.stub.dart';
import '../../../infrastructure/repository.mock.dart';
import '../../../unit/presentation/presentation_context.dart';

final _motionPhoto = LocalAssetStub.image1.copyWith(playbackStyle: AssetPlaybackStyle.livePhoto);

class _SingleAssetTimelineService extends TimelineService {
  _SingleAssetTimelineService()
    : super((
        assetSource: (_, _) async => [],
        bucketSource: () => Stream.value(const [Bucket(assetCount: 1)]),
        origin: TimelineOrigin.main,
      ));

  @override
  int get totalAssets => 1;

  @override
  BaseAsset? getAssetSafe(int index) => index == 0 ? _motionPhoto : null;
}

class _MotionPhotoOnScreenNotifier extends AssetViewerStateNotifier {
  @override
  AssetViewerState build() {
    super.build();
    return AssetViewerState(currentAsset: _motionPhoto);
  }
}

void main() {
  late PresentationContext context;

  setUp(() async {
    context = await PresentationContext.create();
  });

  tearDown(() async {
    await context.dispose();
  });

  testWidgets('a zoom into the playing clip does not outlast the clip', (tester) async {
    final storage = MockStorageRepository();
    when(() => storage.getMotionFileForAsset(_motionPhoto)).thenAnswer((_) async => null);
    final container = ProviderContainer(
      overrides: [
        ...context.overrides,
        timelineServiceProvider.overrideWithValue(_SingleAssetTimelineService()),
        assetViewerProvider.overrideWith(_MotionPhotoOnScreenNotifier.new),
        storageRepositoryProvider.overrideWithValue(storage),
      ],
    );
    addTearDown(container.dispose);
    final motionPlay = container.read(isPlayingMotionVideoProvider.notifier);
    motionPlay.playing = true;

    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: EasyLocalization(
          supportedLocales: locales.values.toList(),
          path: translationsPath,
          startLocale: locales.values.first,
          fallbackLocale: locales.values.first,
          saveLocale: false,
          useFallbackTranslations: true,
          assetLoader: const CodegenLoader(),
          child: Builder(
            builder: (context) => MaterialApp(
              localizationsDelegates: context.localizationDelegates,
              supportedLocales: context.supportedLocales,
              locale: context.locale,
              home: const Material(child: AssetPage(index: 0, heroOffset: 0)),
            ),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 600));

    tester.widget<PhotoView>(find.byType(PhotoView)).scaleStateChangedCallback!(PhotoViewScaleState.zoomedIn);
    await tester.pump();
    expect(container.read(assetViewerProvider).isZoomed, isTrue);

    motionPlay.playing = false;
    await tester.pump();

    expect(container.read(assetViewerProvider).isZoomed, isFalse);
  });
}
