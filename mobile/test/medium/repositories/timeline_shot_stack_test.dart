import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/table/local/asset.dart';
import 'package:immich_mobile/data/db/main/table/remote/stack.drift.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/services/local_sync.service.dart';
import 'package:immich_mobile/infrastructure/repositories/personal_settings.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';
import 'package:immich_mobile/utils/option.dart';
import 'package:intl/date_symbol_data_local.dart';

import '../repository_context.dart';

const _shot = 'PXL_20261220_013000123';
const _jpg = '$_shot.RAW-01.COVER.jpg';
const _raw = '$_shot.RAW-02.ORIGINAL.dng';
const _export = '$_shot.RAW-02.ORIGINAL.jpg';

void main() {
  late MediumRepositoryContext ctx;
  late TimelineRepository sut;
  late String userId;
  late String cameraId;
  final shotAt = DateTime.utc(2026, 12, 20, 1, 30);

  setUpAll(() async {
    await initializeDateFormatting();
  });

  setUp(() async {
    ctx = MediumRepositoryContext();
    sut = TimelineRepository(ctx.db);
    userId = (await ctx.newUser()).id;
    cameraId = (await ctx.newLocalAlbum(name: 'Camera', backupSelection: .selected)).id;
  });

  tearDown(() async {
    PersonalSettingsRepository.reset();
    await ctx.dispose();
  });

  Future<String> onPhone(String name, {String? albumId, String? checksum}) async {
    final file = await ctx.newLocalAsset(
      name: name,
      createdAt: shotAt,
      checksum: checksum,
      checksumOption: checksum == null ? const Option.none() : null,
    );
    await ctx.newLocalAlbumAsset(albumId: albumId ?? cameraId, assetId: file.id);
    return file.id;
  }

  Future<String> onServer(String name) async =>
      (await ctx.newRemoteAsset(name: name, ownerId: userId, createdAt: shotAt)).id;

  Future<Set<String>> tiles() async {
    final query = sut.main([userId], .day);
    final assets = await query.assetSource(0, 100);
    final buckets = await query.bucketSource().first;
    expect(buckets.fold(0, (count, bucket) => count + bucket.assetCount), assets.length);
    return {for (final asset in assets) _id(asset)};
  }

  Future<BaseAsset> tileNamed(String name) async =>
      (await sut.main([userId], .day).assetSource(0, 100)).firstWhere((asset) => asset.name == name);

  group('the main timeline shows a shot as one tile', () {
    test('with both files only on the phone, its JPG', () async {
      final jpg = await onPhone(_jpg);
      await onPhone(_raw);

      expect(await tiles(), {jpg});
    });

    test('with the JPG uploaded and the RAW not, the uploaded JPG', () async {
      final jpg = await onServer(_jpg);
      await onPhone(_raw);

      expect(await tiles(), {jpg});
    });

    test('with the RAW uploaded and the JPG not, the phone\'s JPG', () async {
      await onServer(_raw);
      final jpg = await onPhone(_jpg);

      expect(await tiles(), {jpg});
    });

    test('once the server stack has synced, its primary', () async {
      await ctx.db.into(ctx.db.stackEntity).insert(
        StackEntityCompanion.insert(id: 'stack', ownerId: userId, primaryAssetId: 'server-jpg'),
      );
      await ctx.newRemoteAsset(id: 'server-jpg', name: _jpg, ownerId: userId, createdAt: shotAt, stackId: 'stack', checksum: 'jpg');
      await ctx.newRemoteAsset(id: 'server-raw', name: _raw, ownerId: userId, createdAt: shotAt, stackId: 'stack', checksum: 'raw');
      await onPhone(_jpg, checksum: 'jpg');
      await onPhone(_raw, checksum: 'raw');

      expect(await tiles(), {'server-jpg'});
    });
  });

  test('a server stack whose primary is the RAW keeps its tile beside an unstacked JPG', () async {
    await ctx.db.into(ctx.db.stackEntity).insert(
      StackEntityCompanion.insert(id: 'stack', ownerId: userId, primaryAssetId: 'server-raw'),
    );
    await ctx.newRemoteAsset(id: 'server-raw', name: _raw, ownerId: userId, createdAt: shotAt, stackId: 'stack');
    await ctx.newRemoteAsset(id: 'server-other', name: _export, ownerId: userId, createdAt: shotAt, stackId: 'stack');
    final jpg = await onServer(_jpg);

    expect(await tiles(), {'server-raw', jpg});
  });

  test('a RAW whose JPG stays out of the timeline shows on its own', () async {
    final excluded = await ctx.newLocalAlbum(name: 'Hidden', backupSelection: .excluded);
    await onPhone(_jpg, albumId: excluded.id);
    final raw = await onPhone(_raw);

    expect(await tiles(), {raw});
  });

  test('with phone-side stacks switched off, the RAW keeps its own tile and no stack', () async {
    await (await PersonalSettingsRepository.ensureInitialized(ctx.db)).write(PersonalSetting.stackRawWithJpg, false);
    final jpg = await onPhone(_jpg);
    final raw = await onPhone(_raw);
    final tile = await tileNamed(_jpg);

    expect(await tiles(), {jpg, raw});
    expect(await sut.phoneShotStack([userId], tile), isEmpty);
  });

  test('a Lightroom export of the shot keeps its own tile', () async {
    final lightroom = await ctx.newLocalAlbum(name: lightroomExportAlbumName);
    final jpg = await onPhone(_jpg);
    await onPhone(_raw);
    final export = await onPhone(_export, albumId: lightroom.id);

    expect(await tiles(), {jpg, export});
  });

  group('the phone-side stack of a tile', () {
    test('is its JPG then its RAW, wherever each file is', () async {
      final raw = await onServer(_raw);
      final jpg = await onPhone(_jpg);
      await onPhone(_export, albumId: (await ctx.newLocalAlbum(name: lightroomExportAlbumName)).id);
      final tile = await tileNamed(_jpg);

      final stack = await sut.phoneShotStack([userId], tile);

      expect(stack.map(_id), [jpg, raw]);
    });

    test('opened from its RAW, lists the RAW first, as a server stack lists its tile first', () async {
      final jpg = await onPhone(_jpg);
      final raw = await onPhone(_raw);
      final rawFile = (await ctx.db.select(ctx.db.localAssetEntity).get()).firstWhere((row) => row.id == raw);

      final stack = await sut.phoneShotStack([userId], rawFile.toDto());

      expect(stack.map(_id), [raw, jpg]);
    });

    test('is empty for a file with no RAW beside it', () async {
      await onPhone(_jpg);
      final tile = await tileNamed(_jpg);

      expect(await sut.phoneShotStack([userId], tile), isEmpty);
    });
  });
}

String _id(BaseAsset asset) => asset is RemoteAsset ? asset.id : asset.localId!;
