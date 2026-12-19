import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/utils/lightroom_target.dart';

import '../factories/local_asset_factory.dart';
import '../factories/remote_asset_factory.dart';

const _cover = 'PXL_20250101_120000000.RAW-01.COVER.jpg';
const _raw = 'PXL_20250101_120000000.RAW-02.ORIGINAL.dng';
const _export = 'PXL_20250101_120000000.RAW-02.ORIGINAL.jpg';
const _secondExport = 'PXL_20250101_120000000.RAW-02.ORIGINAL (1).jpg';
const _otherShotRaw = 'PXL_20250101_120000001.RAW-02.ORIGINAL.dng';

void main() {
  group('lightroomTarget', () {
    test('opens the RAW of the stack whichever member is on screen', () {
      final raw = RemoteAssetFactory.create(name: _raw, stackId: 'stack');
      final cover = RemoteAssetFactory.create(name: _cover, stackId: 'stack');
      final export = RemoteAssetFactory.create(name: _export, stackId: 'stack');
      final stack = [cover, export, raw];

      expect(lightroomTarget(cover, stack: stack), same(raw));
      expect(lightroomTarget(export, stack: stack), same(raw));
      expect(lightroomTarget(raw, stack: stack), same(raw));
    });

    test('recognises a RAW by its extension in any case', () {
      final cover = RemoteAssetFactory.create(name: 'P1000001.JPG', stackId: 'stack');
      final upperDng = RemoteAssetFactory.create(name: 'IMG_0001.DNG', stackId: 'stack');
      final rw2 = RemoteAssetFactory.create(name: 'P1000001.Rw2', stackId: 'stack');

      expect(lightroomTarget(cover, stack: [cover, upperDng]), same(upperDng));
      expect(lightroomTarget(cover, stack: [cover, rw2]), same(rw2));
    });

    test('opens the RAW of the same shot on the device for a photo not yet stacked', () {
      final raw = LocalAssetFactory.create(name: _raw);
      final deviceAssets = [LocalAssetFactory.create(name: _otherShotRaw), LocalAssetFactory.create(name: _cover), raw];

      expect(lightroomTarget(LocalAssetFactory.create(name: _cover), deviceAssets: deviceAssets), same(raw));
      expect(lightroomTarget(RemoteAssetFactory.create(name: _secondExport), deviceAssets: deviceAssets), same(raw));
    });

    test('leaves a stack without a RAW alone, even with the RAW on the device', () {
      final cover = RemoteAssetFactory.create(name: _cover, stackId: 'stack');
      final export = RemoteAssetFactory.create(name: _export, stackId: 'stack');

      final target = lightroomTarget(
        cover,
        stack: [cover, export],
        deviceAssets: [LocalAssetFactory.create(name: _raw)],
      );

      expect(target, same(cover));
    });

    test('opens the photo itself when the device holds no RAW of its shot', () {
      final cover = LocalAssetFactory.create(name: _cover);
      final motion = LocalAssetFactory.create(name: 'PXL_20250101_120000000.MP.jpg');
      final deviceAssets = [LocalAssetFactory.create(name: _otherShotRaw), LocalAssetFactory.create(name: _export)];

      expect(lightroomTarget(cover, deviceAssets: deviceAssets), same(cover));
      expect(lightroomTarget(motion, deviceAssets: [LocalAssetFactory.create(name: _raw)]), same(motion));
    });

    test('offers nothing for a video', () {
      final video = RemoteAssetFactory.create(name: 'PXL_20250101_120000000.mp4', type: .video, stackId: 'stack');
      final raw = RemoteAssetFactory.create(name: _raw, stackId: 'stack');

      expect(lightroomTarget(video, stack: [video, raw]), isNull);
    });
  });

  group('imageMimeType', () {
    test('names the RAW formats the mime package does not know', () {
      expect(imageMimeType(_raw), 'image/x-adobe-dng');
      expect(imageMimeType('P1000001.RW2'), 'image/x-panasonic-rw2');
    });

    test('reads the extension after the last dot, in any case', () {
      expect(imageMimeType(_secondExport), 'image/jpeg');
      expect(imageMimeType('IMG_0001.JPEG'), 'image/jpeg');
      expect(imageMimeType('IMG_0001.HEIC'), 'image/heic');
    });

    test('falls back to any image for an unknown or missing extension', () {
      expect(imageMimeType('IMG_0001.xyz'), 'image/*');
      expect(imageMimeType('IMG_0001'), 'image/*');
    });
  });
}
