import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/album/local_album.model.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/services/local_sync.service.dart';
import 'package:immich_mobile/platform/native_sync_api.g.dart';
import 'package:mocktail/mocktail.dart';

import '../../infrastructure/repository.mock.dart';
import '../../repository.mocks.dart';
import '../../service.mocks.dart';

const _album = 'Exports';
final _lastSync = DateTime.utc(2025, 1, 1, 12);
final _lastSyncSeconds = _lastSync.millisecondsSinceEpoch ~/ 1000;

PlatformAsset _file(String id) => PlatformAsset(
  id: id,
  name: '$id.jpg',
  type: AssetType.image.index,
  durationMs: 0,
  orientation: 0,
  isFavorite: false,
  playbackStyle: PlatformAssetPlaybackStyle.image,
);

void main() {
  late MockNativeSyncApi nativeSyncApi;
  late MockLocalAlbumRepository localAlbumRepository;
  late LocalSyncService sut;

  setUpAll(() => registerFallbackValue(LocalAlbum(id: 'fallback', name: 'fallback', updatedAt: _lastSync)));

  setUp(() {
    nativeSyncApi = MockNativeSyncApi();
    localAlbumRepository = MockLocalAlbumRepository();
    sut = LocalSyncService(
      localAlbumRepository: localAlbumRepository,
      nativeSyncApi: nativeSyncApi,
      trashedLocalAssetRepository: MockTrashedLocalAssetRepository(),
      assetMediaRepository: MockAssetMediaRepository(),
      permissionRepository: MockPermissionRepository(),
    );

    when(() => nativeSyncApi.getAlbums()).thenAnswer(
      (_) async => [
        PlatformAlbum(id: 'exports', name: _album, updatedAt: _lastSyncSeconds + 60, isCloud: false, assetCount: 2),
        PlatformAlbum(id: 'camera', name: 'Camera', updatedAt: _lastSyncSeconds + 60, isCloud: false, assetCount: 2),
      ],
    );
    when(() => localAlbumRepository.upsert(any(), toUpsert: any(named: 'toUpsert'))).thenAnswer((_) async {});
  });

  void databaseHolds(List<LocalAlbum> albums) =>
      when(() => localAlbumRepository.getAll(sortBy: any(named: 'sortBy'))).thenAnswer((_) async => albums);

  List<String> upsertedInto(String albumId) {
    final upserts = verify(
      () => localAlbumRepository.upsert(captureAny(), toUpsert: captureAny(named: 'toUpsert')),
    ).captured;
    expect((upserts[0] as LocalAlbum).id, albumId);
    expect(upserts, hasLength(2));
    return [for (final asset in upserts[1] as Iterable<LocalAsset>) asset.id];
  }

  test('adds the new file of the album of that name and leaves the other changed album alone', () async {
    databaseHolds([
      LocalAlbum(id: 'exports', name: _album, updatedAt: _lastSync, assetCount: 1),
      LocalAlbum(id: 'camera', name: 'Camera', updatedAt: _lastSync, assetCount: 1),
    ]);
    when(() => nativeSyncApi.getAssetsCountSince('exports', any())).thenAnswer((_) async => 1);
    when(
      () => nativeSyncApi.getAssetsForAlbum('exports', updatedTimeCond: any(named: 'updatedTimeCond')),
    ).thenAnswer((_) async => [_file('new')]);

    await sut.syncAlbumsNamed(_album);

    expect(upsertedInto('exports'), ['new']);
    verifyNever(() => nativeSyncApi.getAssetsCountSince('camera', any()));
  });

  test('adds an album of that name the database has not seen', () async {
    databaseHolds(const []);
    when(() => nativeSyncApi.getAssetsForAlbum('exports')).thenAnswer((_) async => [_file('first'), _file('second')]);

    await sut.syncAlbumsNamed(_album);

    expect(upsertedInto('exports'), ['first', 'second']);
  });
}
