import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/album/local_album.model.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/services/local_sync.service.dart';
import 'package:immich_mobile/platform/native_sync_api.g.dart';
import 'package:mocktail/mocktail.dart';

import '../../infrastructure/repository.mock.dart';
import '../../repository.mocks.dart';
import '../../service.mocks.dart';

const _shot = 'PXL_20250101_120000000';
const _export = '$_shot.RAW-02.ORIGINAL.jpg';

PlatformAsset _asset(String name, {String id = 'asset', bool onDevice = false}) => PlatformAsset(
  id: id,
  name: name,
  type: AssetType.image.index,
  durationMs: 0,
  orientation: 0,
  isFavorite: onDevice,
  playbackStyle: PlatformAssetPlaybackStyle.image,
);

bool _isFavourite(String name, {String? album = lightroomExportAlbumName, bool onDevice = false}) =>
    _asset(name, onDevice: onDevice).toLocalAsset(albumNames: [?album]).isFavorite;

void main() {
  test("a Lightroom export in Lightroom's album is a favourite", () {
    expect(_isFavourite(_export), isTrue);
  });

  test('with stars switched off an export is not starred, and a favourite on the device stays one', () {
    final settings = PersonalSettings.off([.starLightroomExports]);
    bool isFavourite({required bool onDevice}) => _asset(
      _export,
      onDevice: onDevice,
    ).toLocalAsset(albumNames: [lightroomExportAlbumName], settings: settings).isFavorite;

    expect(isFavourite(onDevice: false), isFalse);
    expect(isFavourite(onDevice: true), isTrue);
  });

  test('a file with an export name in any other album is not', () {
    final albums = [null, 'Takeout', lightroomExportAlbumName.toLowerCase(), '$lightroomExportAlbumName (1)'];

    for (final album in albums) {
      expect(_isFavourite(_export, album: album), isFalse, reason: '$album');
    }
  });

  test("the camera JPEG and its RAW in Lightroom's album are not", () {
    expect(_isFavourite('$_shot.RAW-01.COVER.jpg'), isFalse);
    expect(_isFavourite('$_shot.RAW-02.ORIGINAL.dng'), isFalse);
  });

  test('a favourite on the device stays one, whatever its name and album', () {
    expect(_isFavourite('$_shot.RAW-01.COVER.jpg', album: null, onDevice: true), isTrue);
    expect(_isFavourite(_export, album: 'Takeout', onDevice: true), isTrue);
  });

  test('a changed file is judged by the album the device reports for it', () {
    final delta = SyncDelta.decode(<Object?>[
      true,
      <Object?>[_asset(_export, id: 'in'), _asset(_export, id: 'elsewhere'), _asset(_export, id: 'unreported')],
      <Object?>[],
      <Object?, Object?>{
        'in': <Object?>['lightroom'],
        'elsewhere': <Object?>['takeout'],
      },
    ]);
    final albums = [
      PlatformAlbum(id: 'lightroom', name: lightroomExportAlbumName, isCloud: false, assetCount: 1),
      PlatformAlbum(id: 'takeout', name: 'Takeout', isCloud: false, assetCount: 1),
    ];

    expect(
      {for (final asset in delta.toLocalAssets(albums)) asset.id: asset.isFavorite},
      {'in': true, 'elsewhere': false, 'unreported': false},
    );
  });

  test("the first sync of Lightroom's album stars the exports already in it", () async {
    final nativeSyncApi = MockNativeSyncApi();
    final localAlbumRepository = MockLocalAlbumRepository();
    final sut = LocalSyncService(
      localAlbumRepository: localAlbumRepository,
      nativeSyncApi: nativeSyncApi,
      trashedLocalAssetRepository: MockTrashedLocalAssetRepository(),
      assetMediaRepository: MockAssetMediaRepository(),
      permissionRepository: MockPermissionRepository(),
    );
    final album = LocalAlbum(id: 'lightroom', name: lightroomExportAlbumName, updatedAt: DateTime(2025), assetCount: 1);
    when(() => nativeSyncApi.getAssetsForAlbum(album.id)).thenAnswer((_) async => [_asset(_export)]);
    when(() => localAlbumRepository.upsert(album, toUpsert: any(named: 'toUpsert'))).thenAnswer((_) async {});

    await sut.addAlbum(album);

    final upserted =
        verify(() => localAlbumRepository.upsert(album, toUpsert: captureAny(named: 'toUpsert'))).captured.single
            as Iterable<LocalAsset>;
    expect(upserted.single.isFavorite, isTrue);
  });
}
