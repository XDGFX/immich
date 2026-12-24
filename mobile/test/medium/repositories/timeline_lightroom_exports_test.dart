import 'package:drift/drift.dart' hide isNull;
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/table/local/asset.drift.dart';
import 'package:immich_mobile/domain/models/album/local_album.model.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/local_sync.service.dart';
import 'package:immich_mobile/infrastructure/repositories/local_asset.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/personal_settings.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';
import 'package:immich_mobile/utils/datetime_helpers.dart';
import 'package:immich_mobile/utils/option.dart';
import 'package:intl/date_symbol_data_local.dart';

import '../repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;
  late TimelineRepository sut;
  late String userId;

  setUpAll(() async {
    await initializeDateFormatting();
  });

  setUp(() async {
    ctx = MediumRepositoryContext();
    sut = TimelineRepository(ctx.db);
    userId = (await ctx.newUser()).id;
  });

  tearDown(() async {
    PersonalSettingsRepository.reset();
    await ctx.dispose();
  });

  Future<String> addFile({
    required String album,
    BackupSelection selection = .none,
    String? checksum,
    String? name,
  }) async {
    final localAlbum = await ctx.newLocalAlbum(name: album, backupSelection: selection);
    final file = await ctx.newLocalAsset(name: name, checksum: checksum, checksumOption: const Option.none());
    await ctx.newLocalAlbumAsset(albumId: localAlbum.id, assetId: file.id);
    return file.id;
  }

  // The day headers count their tiles with a query of their own, which has to agree with the tiles.
  Future<void> expectTiles(Set<String> ids) async {
    final query = sut.main([userId], .day);
    final assets = await query.assetSource(0, 100);
    final buckets = await query.bucketSource().first;

    expect({for (final asset in assets) asset is RemoteAsset ? asset.id : asset.localId}, ids);
    expect(buckets.fold(0, (count, bucket) => count + bucket.assetCount), ids.length);
  }

  test('an unhashed file in Lightroom\'s album shows without the album being backed up', () async {
    final export = await addFile(album: lightroomExportAlbumName);

    await expectTiles({export});
  });

  test('a file in any other album that is not backed up stays out', () async {
    await addFile(album: 'Screenshots');
    await addFile(album: '$lightroomExportAlbumName (1)');
    final selected = await addFile(album: 'Camera', selection: .selected);

    await expectTiles({selected});
  });

  test('a file in Lightroom\'s album stays out when the album is excluded from backup', () async {
    await addFile(album: lightroomExportAlbumName, selection: .excluded);

    await expectTiles({});
  });

  test('Lightroom\'s copies of RAW originals stay out, backed up or not; the camera\'s RAW files show', () async {
    const raw = 'PXL_20261201_101010123.RAW-02.ORIGINAL.dng';
    await addFile(album: lightroomExportAlbumName, name: raw);
    await addFile(album: lightroomExportAlbumName, name: 'IMG_0001.DNG', selection: .selected);
    final export = await addFile(album: lightroomExportAlbumName, name: 'PXL_20261201_101010123.RAW-02.ORIGINAL.jpg');
    final cameraRaw = await addFile(album: 'Camera', name: raw, selection: .selected);

    await expectTiles({export, cameraRaw});
  });

  test('an export only on the phone sits at the time its file says it was taken, not the day Android gave it', () async {
    final takenAt = DateTime.utc(2025, 1, 1, 15, 30);
    final androidDate = DateTime.utc(2025, 1, 3, 18, 30);
    final exportId = await addFile(album: lightroomExportAlbumName, name: 'PXL_20250101_153000123.RAW-02.ORIGINAL.jpg');
    await ctx.db.localAssetEntity.update().write(
      LocalAssetEntityCompanion(createdAt: Value(androidDate), groupDate: Value(timelineGroupDate(androidDate))),
    );

    await LocalAssetRepository(ctx.db).updateMadeBy({
      exportId: (software: 'Adobe Lightroom 9.4.3 (Android)', takenAt: takenAt),
    });

    final tile = (await sut.main([userId], .day).assetSource(0, 10)).single;
    final day = (await sut.main([userId], .day).bucketSource().first).single as TimeBucket;
    expect(tile.createdAt.isAtSameMomentAs(takenAt), isTrue);
    expect(day.date.toString().substring(0, 10), timelineGroupDate(takenAt.toLocal()));
  });

  test('an export that is also on the server is one tile, the server\'s', () async {
    final onServer = await ctx.newRemoteAsset(ownerId: userId, checksum: 'export-checksum');
    await addFile(album: lightroomExportAlbumName, checksum: 'export-checksum');

    await expectTiles({onServer.id});
  });

  test('a backed-up export\'s tile carries what wrote its phone copy', () async {
    final onServer = await ctx.newRemoteAsset(ownerId: userId, checksum: 'export-checksum', name: 'P1000123.jpg');
    final exportId = await addFile(album: lightroomExportAlbumName, checksum: 'export-checksum');
    const lightroom = 'Adobe Lightroom 9.4.3 (Android)';
    await LocalAssetRepository(ctx.db).updateMadeBy({exportId: (software: lightroom, takenAt: null)});

    final tile = (await sut.main([userId], .day).assetSource(0, 10)).single as RemoteAsset;

    expect(tile.id, onServer.id);
    expect(tile.software, lightroom);
  });

  test('a tile says what wrote its file, from the server or, until the server has read it, the phone', () async {
    const lightroom = 'Adobe Lightroom 9.4.3 (Android)';
    final onServer = await ctx.newRemoteAsset(ownerId: userId, software: lightroom);
    final unread = await ctx.newRemoteAsset(ownerId: userId);
    await ctx.newLocalAsset(checksum: unread.checksum, software: lightroom);
    final unknown = await ctx.newRemoteAsset(ownerId: userId);

    final assets = await sut.main([userId], .day).assetSource(0, 100);

    expect(
      {for (final asset in assets.cast<RemoteAsset>()) asset.id: asset.software},
      {onServer.id: lightroom, unread.id: lightroom, unknown.id: null},
    );
  });
}
