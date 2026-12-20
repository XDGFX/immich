import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/album/local_album.model.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/local_sync.service.dart';
import 'package:immich_mobile/infrastructure/repositories/lightroom_export_shot.dart';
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

  Future<void> switchOff(PersonalSetting setting) async =>
      (await PersonalSettingsRepository.ensureInitialized(ctx.db)).write(setting, false);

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

  test('with exports in the timeline switched off, Lightroom\'s album shows only when backed up, as stock', () async {
    await switchOff(.lightroomExportsInTimeline);
    await addFile(album: lightroomExportAlbumName);
    final selected = await addFile(album: lightroomExportAlbumName, selection: .selected);

    await expectTiles({selected});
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

  group('an export only on the phone sits with its shot', () {
    const shot = 'PXL_20250101_153000123';
    const export = '$shot.RAW-02.ORIGINAL.jpg';
    // 15:30 UTC, 23:30 where it was taken (UTC+8); Android dated the export three hours later
    final takenAt = DateTime.utc(2025, 1, 1, 15, 30, 0, 123);
    final wallClock = DateTime.utc(2025, 1, 1, 23, 30, 0, 123);
    final androidDate = DateTime.utc(2025, 1, 1, 18, 30);

    Future<String> addPhoneFile(
      String name, {
      required DateTime createdAt,
      String album = lightroomExportAlbumName,
    }) async {
      final localAlbum = await ctx.newLocalAlbum(name: album, backupSelection: album == 'Camera' ? .selected : .none);
      final file = await ctx.newLocalAsset(
        name: name,
        createdAt: createdAt,
        checksumOption: const Option.none(),
        software: album == lightroomExportAlbumName ? 'Adobe Lightroom 9.4.3 (Android)' : null,
      );
      await ctx.newLocalAlbumAsset(albumId: localAlbum.id, assetId: file.id);
      return file.id;
    }

    Future<String> addServerPhoto(String name, DateTime createdAt, DateTime wallClock) async =>
        (await ctx.newRemoteAsset(ownerId: userId, name: name, createdAt: createdAt, localDateTime: wallClock)).id;

    // Each tile with the day header it sits under, newest first, as the timeline pairs them by running offset.
    Future<List<(String, DateTime, String)>> tiles() async {
      final query = sut.main([userId], .day);
      final assets = await query.assetSource(0, 100);
      final buckets = await query.bucketSource().first;
      expect(buckets.fold(0, (count, bucket) => count + bucket.assetCount), assets.length);

      final days = [
        for (final bucket in buckets) ...List.filled(bucket.assetCount, (bucket as TimeBucket).date.toString()),
      ];
      return [
        for (final (i, asset) in assets.indexed)
          (asset is RemoteAsset ? asset.id : asset.localId!, asset.createdAt, days[i].substring(0, 10)),
      ];
    }

    Future<void> expectBeside(String id, String shotId, {required DateTime at}) async {
      final all = await tiles();
      final ids = all.map((tile) => tile.$1).toList();
      final tile = all[ids.indexOf(id)];
      final shotTile = all[ids.indexOf(shotId)];

      expect((ids.indexOf(id) - ids.indexOf(shotId)).abs(), 1);
      expect(tile.$3, shotTile.$3);
      expect(tile.$2.isAtSameMomentAs(at), isTrue);
    }

    test('beside the server\'s copy, under the day it was taken there', () async {
      await addServerPhoto(
        'before.jpg',
        takenAt.subtract(const Duration(minutes: 1)),
        DateTime.utc(2025, 1, 1, 23, 29),
      );
      await addServerPhoto('after.jpg', takenAt.add(const Duration(minutes: 1)), DateTime.utc(2025, 1, 1, 23, 31));
      await addServerPhoto('next-day.jpg', androidDate, DateTime.utc(2025, 1, 2, 2, 30));
      final original = await addServerPhoto('$shot.RAW-01.COVER.jpg', takenAt, wallClock);
      final exportId = await addPhoneFile(export, createdAt: androidDate);

      await expectBeside(exportId, original, at: takenAt);
      expect((await tiles()).firstWhere((tile) => tile.$1 == exportId).$3, '2025-01-01');
    });

    test('beside the phone\'s copy when the server has none', () async {
      final original = await addPhoneFile('$shot.RAW-02.ORIGINAL.dng', createdAt: takenAt, album: 'Camera');
      await addPhoneFile('before.jpg', createdAt: takenAt.subtract(const Duration(minutes: 1)), album: 'Camera');
      final exportId = await addPhoneFile(export, createdAt: androidDate);

      await expectBeside(exportId, original, at: takenAt);
    });

    test('at the time in its name when no copy of the shot is found', () async {
      final exportId = await addPhoneFile('$shot.RAW-02.ORIGINAL (1).jpg', createdAt: androidDate);

      final tile = (await tiles()).single;
      expect(tile.$1, exportId);
      expect(tile.$2.isAtSameMomentAs(takenAt), isTrue);
      expect(tile.$3, timelineGroupDate(takenAt.toLocal()));
    });

    test('with shot times switched off, an export keeps Android\'s date', () async {
      await switchOff(.lightroomExportsAtShotTime);
      await addServerPhoto('$shot.RAW-01.COVER.jpg', takenAt, wallClock);
      final exportId = await addPhoneFile(export, createdAt: androidDate);

      final tile = (await tiles()).firstWhere((tile) => tile.$1 == exportId);
      expect(tile.$2.isAtSameMomentAs(androidDate), isTrue);
    });

    test('beside its shot under any name Lightroom gave it, even one a few milliseconds off', () async {
      final original = await addServerPhoto('$shot.RAW-01.COVER.jpg', takenAt, wallClock);
      await addServerPhoto('next-day.jpg', androidDate, DateTime.utc(2025, 1, 2, 2, 30));

      for (final name in ['$shot.RAW-02.ORIGINAL.COVER.jpg', 'PXL_20250101_153000223.RAW-01.jpg']) {
        final exportId = await addPhoneFile(name, createdAt: androidDate);
        final tile = (await tiles()).firstWhere((tile) => tile.$1 == exportId);
        final shotTile = (await tiles()).firstWhere((tile) => tile.$1 == original);
        expect(tile.$3, shotTile.$3, reason: name);
        expect(tile.$2.isAtSameMomentAs(takenAt), isTrue, reason: name);
      }
    });

    test('a file with an export\'s name that Lightroom did not write keeps Android\'s date', () async {
      await addServerPhoto('$shot.RAW-01.COVER.jpg', takenAt, wallClock);
      final lookAlike = await addPhoneFile(export, createdAt: androidDate, album: 'Camera');

      final tile = (await tiles()).firstWhere((tile) => tile.$1 == lookAlike);
      expect(tile.$2.isAtSameMomentAs(androidDate), isTrue);
    });

    test('the detail sheet shows the wall clock where the shot was taken', () async {
      await addServerPhoto('$shot.RAW-01.COVER.jpg', takenAt, wallClock);
      final exportId = await addPhoneFile(export, createdAt: androidDate);
      final asset = (await sut.main([userId], .day).assetSource(0, 10)).whereType<LocalAsset>().single;
      expect(asset.id, exportId);

      expect(await sut.shotTimeOfExport(asset, userId: userId), (wallClock, const Duration(hours: 8)));
    });
  });

  test('an export that is also on the server is one tile, the server\'s', () async {
    final onServer = await ctx.newRemoteAsset(ownerId: userId, checksum: 'export-checksum');
    await addFile(album: lightroomExportAlbumName, checksum: 'export-checksum');

    await expectTiles({onServer.id});
  });
}
