import 'package:drift/drift.dart' hide isNull;
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/album/local_album.model.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/infrastructure/repositories/local_album.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/local_asset.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/personal_settings.repository.dart';

import '../repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;
  late LocalAlbumRepository sut;

  setUp(() {
    ctx = MediumRepositoryContext();
    sut = LocalAlbumRepository(ctx.db);
  });

  tearDown(() async {
    debugDefaultTargetPlatformOverride = null;
    await ctx.dispose();
  });

  group('upsert', () {
    final album = LocalAlbum(id: 'album', name: 'Camera', updatedAt: DateTime(2024));

    Future<({String? checksum, String? previousChecksum})> row(String id) async {
      final data = await ctx.db.managers.localAssetEntity.filter((row) => row.id.equals(id)).getSingle();
      return (checksum: data.checksum, previousChecksum: data.previousChecksum);
    }

    for (final (platform, scenario, before, edited, after) in [
      (
        TargetPlatform.android,
        'updatedAt changed clears the checksum and remembers it',
        (checksum: 'a', previousChecksum: null),
        _localAsset('edited', updatedAt: DateTime(2025)),
        (checksum: null, previousChecksum: 'a'),
      ),
      (
        TargetPlatform.android,
        'adjustmentTime changed keeps the checksum',
        (checksum: 'a', previousChecksum: null),
        _localAsset('edited', adjustmentTime: DateTime(2025)),
        (checksum: 'a', previousChecksum: null),
      ),
      (
        TargetPlatform.android,
        'updatedAt changed again before the upload keeps the uploaded checksum',
        (checksum: 'b', previousChecksum: 'a'),
        _localAsset('edited', updatedAt: DateTime(2025)),
        (checksum: null, previousChecksum: 'a'),
      ),
      (
        TargetPlatform.iOS,
        'adjustmentTime changed clears the checksum and remembers it',
        (checksum: 'a', previousChecksum: null),
        _localAsset('edited', adjustmentTime: DateTime(2025)),
        (checksum: null, previousChecksum: 'a'),
      ),
      (
        TargetPlatform.iOS,
        'updatedAt changed keeps the checksum',
        (checksum: 'a', previousChecksum: null),
        _localAsset('edited', updatedAt: DateTime(2025)),
        (checksum: 'a', previousChecksum: null),
      ),
      (
        TargetPlatform.iOS,
        'adjustmentTime changed again before the upload keeps the uploaded checksum',
        (checksum: 'b', previousChecksum: 'a'),
        _localAsset('edited', adjustmentTime: DateTime(2025)),
        (checksum: null, previousChecksum: 'a'),
      ),
    ]) {
      test('${platform.name}: $scenario', () async {
        debugDefaultTargetPlatformOverride = platform;
        await ctx.newLocalAsset(
          id: 'edited',
          checksum: before.checksum,
          previousChecksum: before.previousChecksum,
          updatedAt: DateTime(2024),
          adjustmentTime: DateTime(2024),
        );

        await sut.upsert(album, toUpsert: [edited]);

        expect(await row('edited'), after);
      });
    }

    test('android: previous follows the uploads across two edits', () async {
      debugDefaultTargetPlatformOverride = TargetPlatform.android;
      final assets = LocalAssetRepository(ctx.db);
      await ctx.newLocalAsset(id: 'edited', checksum: 'a', updatedAt: DateTime(2024), adjustmentTime: DateTime(2024));

      await assets.updatePreviousChecksum('edited', 'a');
      await sut.upsert(album, toUpsert: [_localAsset('edited', updatedAt: DateTime(2025))]);
      expect(await row('edited'), (checksum: null, previousChecksum: 'a'));

      await assets.updateHashes({'edited': 'b'});
      await assets.updatePreviousChecksum('edited', 'b');
      await sut.upsert(album, toUpsert: [_localAsset('edited', updatedAt: DateTime(2026))]);
      expect(await row('edited'), (checksum: null, previousChecksum: 'b'));
    });
  });

  group('hearts on arrival', () {
    final album = LocalAlbum(id: 'album', name: 'AdobeLightroom', updatedAt: DateTime(2024));
    const lightroom = 'Adobe Lightroom 9.4.3 (Android)';

    setUp(() => debugDefaultTargetPlatformOverride = TargetPlatform.android);
    tearDown(PersonalSettingsRepository.reset);

    Future<Map<String, bool>> hearts() async => {
      for (final row in await ctx.db.managers.localAssetEntity.get()) row.id: row.isFavorite,
    };

    test('hearts a new file Lightroom saved, whatever its name, and nothing else', () async {
      await sut.upsert(
        album,
        toUpsert: [
          _localAsset('cover', name: 'PXL_20261215_082105532.RAW-02.ORIGINAL.COVER.jpg', software: lightroom),
          _localAsset('renamed', name: 'PXL_20261215_082120703.RAW-01.jpg', software: lightroom),
          _localAsset('camera', name: 'PXL_20261215_082120603.RAW-01.jpg', software: 'HDR+ 1.0.888945374zd'),
          _localAsset('raw copy', name: 'PXL_20261215_082120603.RAW-02.ORIGINAL.dng', software: lightroom),
          _localAsset('unread', name: 'PXL_20261215_082120603.RAW-02.ORIGINAL.jpg'),
        ],
      );

      expect(await hearts(), {'cover': true, 'renamed': true, 'camera': false, 'raw copy': false, 'unread': false});
    });

    test('never hearts a file already on the phone, even once it is known to be from Lightroom', () async {
      await sut.upsert(album, toUpsert: [_localAsset('known')]);

      await sut.upsert(album, toUpsert: [_localAsset('known', software: lightroom, updatedAt: DateTime(2025))]);

      expect(await hearts(), {'known': false});
    });

    test('a heart taken off stays off when the file changes', () async {
      await sut.upsert(album, toUpsert: [_localAsset('export', software: lightroom)]);
      await ctx.db.managers.localAssetEntity.update((row) => row(isFavorite: const Value(false)));

      await sut.upsert(album, toUpsert: [_localAsset('export', software: lightroom, updatedAt: DateTime(2025))]);

      expect(await hearts(), {'export': false});
    });

    test('hearts nothing with the setting off', () async {
      await (await PersonalSettingsRepository.ensureInitialized(ctx.db)).write(.starLightroomExports, false);

      await sut.upsert(album, toUpsert: [_localAsset('export', software: lightroom)]);

      expect(await hearts(), {'export': false});
    });
  });

  group('processDelta', () {
    test('clears the unsupported mark of a reported asset even when its updatedAt is the same', () async {
      debugDefaultTargetPlatformOverride = TargetPlatform.android;
      await ctx.newLocalAsset(id: 'renamed', updatedAt: DateTime(2024), unsupported: true);
      await ctx.newLocalAsset(id: 'unreported', updatedAt: DateTime(2024), unsupported: true);

      await sut.processDelta(updates: [_localAsset('renamed')], deletes: [], assetAlbums: {});

      final rows = await ctx.db.managers.localAssetEntity.get();
      expect({for (final row in rows) row.id: row.unsupported}, {'renamed': false, 'unreported': true});
    });
  });
}

LocalAsset _localAsset(String id, {String? name, String? software, DateTime? updatedAt, DateTime? adjustmentTime}) =>
    LocalAsset(
  id: id,
  name: name ?? '$id.jpg',
  software: software,
  type: AssetType.image,
  createdAt: DateTime(2024),
  updatedAt: updatedAt ?? DateTime(2024),
  adjustmentTime: adjustmentTime ?? DateTime(2024),
  playbackStyle: AssetPlaybackStyle.image,
  isEdited: false,
);
