import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/services/lightroom.service.dart';
import 'package:immich_mobile/infrastructure/repositories/lightroom.repository.dart';
import 'package:immich_mobile/platform/connectivity_api.g.dart';
import 'package:immich_mobile/platform/lightroom_api.g.dart';
import 'package:mocktail/mocktail.dart';

import '../../api.mocks.dart';
import '../../service.mocks.dart';
import '../factories/local_asset_factory.dart';
import '../factories/remote_asset_factory.dart';

class _MockLightroomRepository extends Mock implements LightroomRepository {}

const _dng = 'image/x-adobe-dng';
const _jpeg = 'image/jpeg';

void main() {
  late MockAssetService assetService;
  late _MockLightroomRepository repository;
  late MockConnectivityApi connectivityApi;
  late LightroomService sut;

  late RemoteAsset cover;
  late RemoteAsset raw;
  late List<(BaseAsset, String)> downloads;
  File? downloaded;

  Future<File?> download(BaseAsset target, String remoteId) async {
    downloads.add((target, remoteId));
    return downloaded;
  }

  void stackIs(List<RemoteAsset> members) => when(() => assetService.getStack(cover)).thenAnswer((_) async => members);

  void deviceHolds(RemoteAsset asset, {required String as}) =>
      when(() => assetService.getLocalAssetsByChecksum(asset.checksum!))
          .thenAnswer((_) async => [LocalAssetFactory.create(id: as)]);

  setUpAll(() => registerFallbackValue(RemoteAssetFactory.create()));

  setUp(() {
    assetService = MockAssetService();
    repository = _MockLightroomRepository();
    connectivityApi = MockConnectivityApi();
    sut = LightroomService(assetService, repository, connectivityApi);

    cover = RemoteAssetFactory.create(name: 'PXL_20250101_120000000.RAW-01.COVER.jpg', stackId: 'stack');
    raw = RemoteAssetFactory.create(name: 'PXL_20250101_120000000.RAW-02.ORIGINAL.dng', stackId: 'stack');
    downloads = [];
    downloaded = null;

    when(() => assetService.getLocalAssetsByChecksum(any())).thenAnswer((_) async => []);
    when(() => assetService.getLocalCopyByName(any())).thenAnswer((_) async => null);
    when(() => repository.openDeviceImage(any(), any())).thenAnswer((_) async => LightroomOpenResult.opened);
    when(() => repository.openCachedFile(any(), any())).thenAnswer((_) async => LightroomOpenResult.opened);
    when(() => connectivityApi.getCapabilities()).thenAnswer((_) async => [NetworkCapability.wifi]);
  });

  group('with a copy on the phone', () {
    test('opens the RAW of the stack, found by its checksum', () async {
      stackIs([cover, raw]);
      deviceHolds(cover, as: 'cover-on-device');
      deviceHolds(raw, as: 'raw-on-device');

      final outcome = await sut.open(cover, download: download);

      expect(outcome, LightroomOutcome.opened);
      verify(() => repository.openDeviceImage('raw-on-device', _dng)).called(1);
      expect(downloads, isEmpty);
      verifyNever(() => assetService.getLocalCopyByName(any()));
    });

    test('opens the RAW found by its name when the phone has not hashed it', () async {
      stackIs([cover, raw]);
      when(() => assetService.getLocalCopyByName(raw))
          .thenAnswer((_) async => LocalAssetFactory.create(id: 'raw-by-name'));

      final outcome = await sut.open(cover, download: download);

      expect(outcome, LightroomOutcome.opened);
      verify(() => repository.openDeviceImage('raw-by-name', _dng)).called(1);
      expect(downloads, isEmpty);
    });

    test('opens the JPEG on screen when its stack has no RAW', () async {
      final export = RemoteAssetFactory.create(name: 'PXL_20250101_120000000.RAW-02.ORIGINAL.jpg', stackId: 'stack');
      stackIs([cover, export]);
      deviceHolds(cover, as: 'cover-on-device');
      deviceHolds(export, as: 'export-on-device');

      await sut.open(cover, download: download);

      verify(() => repository.openDeviceImage('cover-on-device', _jpeg)).called(1);
    });

    test('ignores a RAW that is in the trash', () async {
      final trashedRaw = raw.copyWith(deletedAt: DateTime(2026));
      stackIs([cover, trashedRaw]);
      deviceHolds(cover, as: 'cover-on-device');
      deviceHolds(trashedRaw, as: 'raw-on-device');

      await sut.open(cover, download: download);

      verify(() => repository.openDeviceImage('cover-on-device', _jpeg)).called(1);
    });
  });

  group('with no copy on the phone', () {
    setUp(() => stackIs([cover, raw]));

    test('downloads the original of the RAW and opens that', () async {
      downloaded = File('/cache/original.dng');

      final outcome = await sut.open(cover, download: download);

      expect(outcome, LightroomOutcome.opened);
      expect(downloads, [(raw, raw.id)]);
      verify(() => repository.openCachedFile('/cache/original.dng', _dng)).called(1);
      verifyNever(() => repository.openDeviceImage(any(), any()));
    });

    test('downloads when the gallery has lost the file the local table lists', () async {
      deviceHolds(raw, as: 'raw-on-device');
      when(() => repository.openDeviceImage('raw-on-device', _dng))
          .thenAnswer((_) async => LightroomOpenResult.fileMissing);
      downloaded = File('/cache/original.dng');

      await sut.open(cover, download: download);

      verify(() => repository.openCachedFile('/cache/original.dng', _dng)).called(1);
    });

    test('starts no download without a network', () async {
      when(() => connectivityApi.getCapabilities()).thenAnswer((_) async => []);

      final outcome = await sut.open(cover, download: download);

      expect(outcome, LightroomOutcome.noNetwork);
      expect(downloads, isEmpty);
    });

    test('reports a download that gave no file', () async {
      final outcome = await sut.open(cover, download: download);

      expect(outcome, LightroomOutcome.downloadFailed);
      verifyNever(() => repository.openCachedFile(any(), any()));
    });
  });
}
