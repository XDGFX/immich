import 'package:fake_async/fake_async.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_viewer.provider.dart';
import 'package:immich_mobile/providers/asset_viewer/is_motion_video_playing.provider.dart';
import 'package:immich_mobile/providers/infrastructure/asset.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:mocktail/mocktail.dart';

import '../../service.mocks.dart';
import '../../unit/factories/remote_asset_factory.dart';

void main() {
  late IsPlayingMotionVideo sut;

  setUp(() {
    sut = IsPlayingMotionVideo();
  });

  tearDown(() {
    sut.dispose();
  });

  test('a motion photo coming on screen plays without sound', () {
    sut.onShown(isMotionPhoto: true);

    expect((playing: sut.playing, muted: sut.muted), (playing: true, muted: true));
  });

  test('anything else coming on screen stops the play in progress', () {
    sut.onShown(isMotionPhoto: true);

    sut.onShown(isMotionPhoto: false);

    expect(sut.playing, isFalse);
  });

  test('a play started with the button has sound, also after an automatic one', () {
    sut.onShown(isMotionPhoto: true);
    sut.toggle();

    sut.toggle();

    expect((playing: sut.playing, muted: sut.muted), (playing: true, muted: false));
  });

  test('a play started with a long press has sound, also after an automatic one', () {
    sut.onShown(isMotionPhoto: true);
    sut.playing = false;

    sut.playing = true;

    expect((playing: sut.playing, muted: sut.muted), (playing: true, muted: false));
  });

  test('an automatic play that does not finish gives way to the still', () {
    fakeAsync((async) {
      sut.onShown(isMotionPhoto: true);

      async.elapse(IsPlayingMotionVideo.automaticPlayLimit);

      expect(sut.playing, isFalse);
    });
  });

  test('a play started by hand outlasts the limit of the automatic one before it', () {
    fakeAsync((async) {
      sut.onShown(isMotionPhoto: true);
      sut.toggle();
      sut.toggle();

      async.elapse(IsPlayingMotionVideo.automaticPlayLimit);

      expect(sut.playing, isTrue);
    });
  });

  test('a motion photo becoming the current asset of the viewer starts a silent play', () {
    final assetService = MockAssetService();
    final motionPhoto = RemoteAssetFactory.create().copyWith(livePhotoVideoId: 'clip');
    when(() => assetService.watchAsset(motionPhoto)).thenAnswer((_) => const Stream.empty());
    final container = ProviderContainer(overrides: [assetServiceProvider.overrideWithValue(assetService)]);
    addTearDown(container.dispose);

    container.read(assetViewerProvider.notifier).setAsset(motionPhoto);

    final motionPlay = container.read(isPlayingMotionVideoProvider.notifier);
    expect((playing: motionPlay.playing, muted: motionPlay.muted), (playing: true, muted: true));
  });

  test('with play on open switched off, a motion photo becoming the current asset stays on its still', () {
    final assetService = MockAssetService();
    final motionPhoto = RemoteAssetFactory.create().copyWith(livePhotoVideoId: 'clip');
    when(() => assetService.watchAsset(motionPhoto)).thenAnswer((_) => const Stream.empty());
    final container = ProviderContainer(
      overrides: [
        assetServiceProvider.overrideWithValue(assetService),
        personalSettingsProvider.overrideWithValue(.off([.playMotionPhotosOnOpen])),
      ],
    );
    addTearDown(container.dispose);

    container.read(assetViewerProvider.notifier).setAsset(motionPhoto);

    expect(container.read(isPlayingMotionVideoProvider), isFalse);
  });
}
