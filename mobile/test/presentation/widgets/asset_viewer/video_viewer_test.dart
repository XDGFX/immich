import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/video_viewer.widget.dart';
import 'package:immich_mobile/providers/infrastructure/storage.provider.dart';
import 'package:mocktail/mocktail.dart';
import 'package:native_video_player/native_video_player.dart';

import '../../../infrastructure/repository.mock.dart';
import '../../../unit/factories/local_asset_factory.dart';
import '../../../unit/factories/remote_asset_factory.dart';
import '../../../unit/presentation/presentation_context.dart';

void main() {
  late PresentationContext context;
  late MockStorageRepository storage;

  final local = LocalAssetFactory.create(id: 'local-1').copyWith(type: .video, playbackStyle: .video);
  final remote = RemoteAssetFactory.create(type: .video, localId: local.id);

  setUp(() async {
    context = await PresentationContext.create();
    storage = MockStorageRepository();
    final assets = context.service.asset.service;
    when(() => assets.getAsset(remote)).thenAnswer((_) async => remote);
    when(() => assets.getAsset(local)).thenAnswer((_) async => local);
    when(() => assets.getLocalAsset(local.id)).thenAnswer((_) async => local);
  });

  tearDown(() async {
    await context.dispose();
  });

  Future<VideoSource?> pumpViewer(WidgetTester tester, BaseAsset asset) async {
    await tester.pumpTestWidget(
      context,
      NativeVideoViewer(asset: asset, image: const SizedBox()),
      overrides: [storageRepositoryProvider.overrideWithValue(storage)],
      expectSettle: false,
    );
    return tester.state<NativeVideoViewerState>(find.byType(NativeVideoViewer)).videoSource;
  }

  testWidgets('plays the local file when it exists', (tester) async {
    final file = File('/videos/local-1.mp4');
    when(() => storage.getFileForAsset(local.id)).thenAnswer((_) async => file);

    final source = await pumpViewer(tester, remote);

    expect(source?.type, VideoSourceType.file);
    expect(source?.path, endsWith(file.path));
  });

  testWidgets('plays the server copy when the local file cannot be read', (tester) async {
    when(() => storage.getFileForAsset(local.id)).thenAnswer((_) async => null);

    final source = await pumpViewer(tester, remote);

    expect(source?.type, VideoSourceType.network);
    expect(source?.path, contains('/assets/${remote.id}/video/playback?'));
  });

  testWidgets("plays the server's copy of a rotated video, whose file on the phone is not", (tester) async {
    final rotated = remote.copyWith(isEdited: true);
    when(() => context.service.asset.service.getAsset(rotated)).thenAnswer((_) async => rotated);
    when(() => storage.getFileForAsset(local.id)).thenAnswer((_) async => File('/videos/local-1.mp4'));

    final source = await pumpViewer(tester, rotated);

    expect(source?.type, VideoSourceType.network);
  });

  testWidgets('gives up when a local only asset has no file', (tester) async {
    when(() => storage.getFileForAsset(local.id)).thenAnswer((_) async => null);

    final source = await pumpViewer(tester, local);

    expect(source, isNull);
  });

  group('a motion photo whose file on the phone is not hashed', () {
    final still = RemoteAssetFactory.create().copyWith(livePhotoVideoId: 'clip');
    final onPhone = LocalAssetFactory.create(id: 'motion-1').copyWith(playbackStyle: .livePhoto);

    setUp(() {
      when(() => context.service.asset.service.getAsset(still)).thenAnswer((_) async => still);
    });

    void fileOfThatNameIs(LocalAsset? file) =>
        when(() => context.service.asset.service.getLocalCopyByName(still)).thenAnswer((_) async => file);

    testWidgets('plays the clip from the file of its name', (tester) async {
      final file = File('/photos/motion-1.jpg');
      fileOfThatNameIs(onPhone);
      when(() => storage.getMotionFileForAsset(onPhone)).thenAnswer((_) async => file);

      final source = await pumpViewer(tester, still);

      expect(source?.type, VideoSourceType.file);
      expect(source?.path, endsWith(file.path));
    });

    testWidgets('streams the clip when the phone has no file of its name', (tester) async {
      fileOfThatNameIs(null);

      final source = await pumpViewer(tester, still);

      expect(source?.type, VideoSourceType.network);
      expect(source?.path, contains('/assets/${still.livePhotoVideoId}/video/playback?'));
    });

    testWidgets('streams the clip when the phone does not see a motion photo in that file', (tester) async {
      fileOfThatNameIs(LocalAssetFactory.create(id: 'plain-1'));

      final source = await pumpViewer(tester, still);

      expect(source?.type, VideoSourceType.network);
    });
  });
}
