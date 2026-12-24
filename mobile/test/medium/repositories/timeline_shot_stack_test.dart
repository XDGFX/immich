import 'package:drift/drift.dart' hide isNotNull, isNull;
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/database.dart';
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
  late _SelectRecorder selects;
  late TimelineRepository sut;
  late String userId;
  late String cameraId;
  final shotAt = DateTime.utc(2026, 12, 20, 1, 30);

  setUpAll(() async {
    await initializeDateFormatting();
  });

  setUp(() async {
    selects = _SelectRecorder();
    ctx = MediumRepositoryContext(interceptor: selects);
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
      await ctx.db
          .into(ctx.db.stackEntity)
          .insert(StackEntityCompanion.insert(id: 'stack', ownerId: userId, primaryAssetId: 'server-jpg'));
      await ctx.newRemoteAsset(
        id: 'server-jpg',
        name: _jpg,
        ownerId: userId,
        createdAt: shotAt,
        stackId: 'stack',
        checksum: 'jpg',
      );
      await ctx.newRemoteAsset(
        id: 'server-raw',
        name: _raw,
        ownerId: userId,
        createdAt: shotAt,
        stackId: 'stack',
        checksum: 'raw',
      );
      await onPhone(_jpg, checksum: 'jpg');
      await onPhone(_raw, checksum: 'raw');

      expect(await tiles(), {'server-jpg'});
    });
  });

  test('a server stack whose primary is the RAW keeps its tile beside an unstacked JPG', () async {
    await ctx.db
        .into(ctx.db.stackEntity)
        .insert(StackEntityCompanion.insert(id: 'stack', ownerId: userId, primaryAssetId: 'server-raw'));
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

  test('a file with an export\'s name that Lightroom did not write keeps its own tile', () async {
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

  group('with a Lightroom export only on the phone', () {
    const lightroomSoftware = 'Adobe Lightroom 9.4.3 (Android)';
    // Lightroom dates an export with its RAW's capture time, to the second on the phone
    final jpgAt = shotAt.add(const Duration(milliseconds: 603));
    final rawAt = shotAt.add(const Duration(milliseconds: 700));
    late String lightroomId;

    setUp(() async {
      lightroomId = (await ctx.newLocalAlbum(name: lightroomExportAlbumName)).id;
    });

    Future<String> cameraFile(String name, DateTime at) async {
      final file = await ctx.newLocalAsset(
        name: name,
        createdAt: at,
        checksumOption: const Option.none(),
        software: '',
      );
      await ctx.newLocalAlbumAsset(albumId: cameraId, assetId: file.id);
      return file.id;
    }

    Future<String> export(
      String name, {
      required DateTime savedAt,
      DateTime? takenAt,
      String software = lightroomSoftware,
    }) async {
      final file = await ctx.newLocalAsset(
        name: name,
        createdAt: takenAt ?? shotAt,
        updatedAt: savedAt,
        checksumOption: const Option.none(),
        software: software,
      );
      await ctx.newLocalAlbumAsset(albumId: lightroomId, assetId: file.id);
      return file.id;
    }

    test('is its shot\'s one tile, whatever Lightroom named it', () async {
      final jpg = await cameraFile(_jpg, jpgAt);
      final raw = await cameraFile(_raw, rawAt);
      final exported = await export('PXL_20261220_013000223.RAW-01.jpg', savedAt: DateTime.utc(2026, 12, 21));

      expect(await tiles(), {exported});
      final stack = await sut.phoneShotStack([userId], await tileNamed('PXL_20261220_013000223.RAW-01.jpg'));
      expect(stack.map(_id), [exported, jpg, raw]);
    });

    test('is its shot\'s one tile when Lightroom on a computer made it, over an older one from the phone', () async {
      const desktop = 'Adobe Photoshop Lightroom Classic 13.4 (Macintosh)';
      final jpg = await cameraFile(_jpg, jpgAt);
      final raw = await cameraFile(_raw, rawAt);
      final older = await export(_export, savedAt: DateTime.utc(2026, 12, 21));
      final newer = await export('edit.jpg', savedAt: DateTime.utc(2026, 12, 22), software: desktop);

      expect(await tiles(), {newer});
      final stack = await sut.phoneShotStack([userId], await tileNamed('edit.jpg'));
      expect(stack.map(_id), [newer, older, jpg, raw]);
    });

    test('puts the newest export on top and the older under it', () async {
      final jpg = await cameraFile(_jpg, jpgAt);
      final raw = await cameraFile(_raw, rawAt);
      final older = await export(_export, savedAt: DateTime.utc(2026, 12, 21));
      final newer = await export('$_shot.RAW-02.ORIGINAL.COVER.jpg', savedAt: DateTime.utc(2026, 12, 22));

      expect(await tiles(), {newer});
      final stack = await sut.phoneShotStack([userId], await tileNamed('$_shot.RAW-02.ORIGINAL.COVER.jpg'));
      expect(stack.map(_id), [newer, older, jpg, raw]);
    });

    test('covers the shot\'s files already on the server', () async {
      final jpg = await ctx.newRemoteAsset(name: _jpg, ownerId: userId, createdAt: jpgAt);
      final raw = await ctx.newRemoteAsset(name: _raw, ownerId: userId, createdAt: rawAt);
      final exported = await export(_export, savedAt: DateTime.utc(2026, 12, 21));

      expect(await tiles(), {exported});
      final stack = await sut.phoneShotStack([userId], await tileNamed(_export));
      expect(stack.map(_id), [exported, jpg.id, raw.id]);
    });

    group('of a camera shot without Pixel names', () {
      const gh5Jpg = 'P1000123.JPG';
      const gh5Raw = 'P1000123.RW2';
      const gh5Export = 'P1000123.jpg';

      test('is its shot\'s one tile', () async {
        final jpg = await ctx.newRemoteAsset(name: gh5Jpg, ownerId: userId, createdAt: shotAt);
        final raw = await ctx.newRemoteAsset(name: gh5Raw, ownerId: userId, createdAt: shotAt);
        final exported = await export(gh5Export, savedAt: DateTime.utc(2026, 12, 21));

        expect(await tiles(), {exported});
        final stack = await sut.phoneShotStack([userId], await tileNamed(gh5Export));
        expect(stack.map(_id), [exported, jpg.id, raw.id]);
      });

      test('covers the shot\'s server stack', () async {
        await ctx.db
            .into(ctx.db.stackEntity)
            .insert(StackEntityCompanion.insert(id: 'gh5', ownerId: userId, primaryAssetId: 'gh5-jpg'));
        await ctx.newRemoteAsset(id: 'gh5-jpg', name: gh5Jpg, ownerId: userId, createdAt: shotAt, stackId: 'gh5');
        await ctx.newRemoteAsset(id: 'gh5-raw', name: gh5Raw, ownerId: userId, createdAt: shotAt, stackId: 'gh5');
        final exported = await export(gh5Export, savedAt: DateTime.utc(2026, 12, 21));

        expect(await tiles(), {exported});
        final stack = await sut.phoneShotStack([userId], await tileNamed(gh5Export));
        expect(stack.map(_id), [exported, 'gh5-jpg', 'gh5-raw']);
      });

      test('leaves a shot from another second alone', () async {
        final jpg = await ctx.newRemoteAsset(name: gh5Jpg, ownerId: userId, createdAt: shotAt);
        final exported = await export(
          gh5Export,
          savedAt: DateTime.utc(2026, 12, 21),
          takenAt: shotAt.add(const Duration(seconds: 5)),
        );

        expect(await tiles(), {jpg.id, exported});
      });
    });

    test('leaves a shot from another second alone', () async {
      final jpg = await cameraFile(_jpg, jpgAt);
      await cameraFile(_raw, rawAt);
      final exported = await export(
        'PXL_20261220_013005000.RAW-01.jpg',
        savedAt: DateTime.utc(2026, 12, 21),
        takenAt: shotAt.add(const Duration(seconds: 5)),
      );

      expect(await tiles(), {jpg, exported});
    });

    test('loads a library of exported shots within a second', () async {
      const shots = 500;
      final exports = <String>{};
      for (var i = 0; i < shots; i++) {
        final at = shotAt.subtract(Duration(hours: 3 * i));
        final shot = 'PXL_${i.toString().padLeft(8, '0')}_013000123';
        await cameraFile('$shot.RAW-01.COVER.jpg', at.add(const Duration(milliseconds: 603)));
        await cameraFile('$shot.RAW-02.ORIGINAL.dng', at.add(const Duration(milliseconds: 700)));
        exports.add(await export('$shot.RAW-02.ORIGINAL.jpg', savedAt: at, takenAt: at));
        await ctx.newRemoteAsset(name: 'SRV_$i.jpg', ownerId: userId, createdAt: at.add(const Duration(minutes: 1)));
      }

      final timer = Stopwatch()..start();
      final query = sut.main([userId], .day);
      final buckets = await query.bucketSource().first;
      final assets = await query.assetSource(0, shots * 2);
      timer.stop();

      expect(buckets.fold(0, (count, bucket) => count + bucket.assetCount), shots * 2);
      expect(assets.whereType<LocalAsset>().map(_id).toSet(), exports);
      expect(timer.elapsed, lessThan(const Duration(seconds: 1)));
    });

    test('finds each tile\'s shot files through an index, in a library of mostly unhashed phone files', () async {
      final settings = await PersonalSettingsRepository.ensureInitialized(ctx.db);
      await settings.write(PersonalSetting.stackRawWithJpg, true);
      await settings.write(PersonalSetting.stackLightroomExports, true);
      await onPhone(_jpg, checksum: 'jpg');
      final notBackedUp = (await ctx.newLocalAlbum(name: 'Downloads', backupSelection: .none)).id;
      for (var i = 0; i < 100; i++) {
        await onPhone('IMG_$i.jpg', albumId: notBackedUp);
      }
      await ctx.db.customStatement('ANALYZE');
      selects.recorded.clear();

      final query = sut.main([userId], .day);
      await query.bucketSource().first;
      await query.assetSource(0, 100);
      final timelineSelects = selects.recorded.where((select) => select.sql.contains('local_asset_entity')).toList();

      expect(timelineSelects, hasLength(2));
      for (final select in timelineSelects) {
        expect(await _correlatedScans(ctx.db, select), isEmpty, reason: select.sql);
      }
    });

    test('finds a RAW\'s JPG by time, not among every unstacked asset', () async {
      for (var i = 0; i < 300; i++) {
        // Many small stacks make stack_id look selective, which it is not for NULL
        final stackId = i.isEven ? 'stack-$i' : null;
        if (stackId != null) {
          await ctx.db
              .into(ctx.db.stackEntity)
              .insert(StackEntityCompanion.insert(id: stackId, ownerId: userId, primaryAssetId: 'asset-$i'));
        }
        await ctx.newRemoteAsset(
          id: 'asset-$i',
          name: 'SRV_$i.jpg',
          ownerId: userId,
          createdAt: shotAt.subtract(Duration(minutes: i)),
          stackId: stackId,
        );
      }
      await ctx.db.customStatement('ANALYZE');
      selects.recorded.clear();

      await sut.main([userId], .day).bucketSource().first;
      final order = selects.recorded.singleWhere((select) => select.sql.contains('sibling'));
      final plan = await ctx.db.executor.runSelect('EXPLAIN QUERY PLAN ${order.sql}', order.args);
      final siblingLookups = plan.map((row) => row['detail']! as String).where((step) => step.contains('sibling'));

      expect(siblingLookups, isNotEmpty);
      expect(siblingLookups, everyElement(isNot(contains('stack_id'))));
    });

    test('keeps its own tile beside the shot when stacking exports is off', () async {
      await (await PersonalSettingsRepository.ensureInitialized(
        ctx.db,
      )).write(PersonalSetting.stackLightroomExports, false);
      final jpg = await cameraFile(_jpg, jpgAt);
      await cameraFile(_raw, rawAt);
      final exported = await export(_export, savedAt: DateTime.utc(2026, 12, 21));

      expect(await tiles(), {jpg, exported});
      expect(await sut.phoneShotStack([userId], await tileNamed(_export)), isEmpty);
    });
  });
}

String _id(BaseAsset asset) => asset is RemoteAsset ? asset.id : asset.localId!;

typedef _Select = ({String sql, List<Object?> args});

class _SelectRecorder extends QueryInterceptor {
  final recorded = <_Select>[];

  @override
  Future<List<Map<String, Object?>>> runSelect(QueryExecutor executor, String statement, List<Object?> args) {
    recorded.add((sql: statement, args: args));
    return super.runSelect(executor, statement, args);
  }
}

/// The full-table scans SQLite plans inside a per-row subquery: each one reads the whole table once for every row.
Future<List<String>> _correlatedScans(Drift db, _Select select) async {
  final plan = await db.executor.runSelect('EXPLAIN QUERY PLAN ${select.sql}', select.args);
  final steps = {
    for (final row in plan) row['id']! as int: (parent: row['parent']! as int, detail: row['detail']! as String),
  };
  bool insideCorrelatedSubquery(int id) {
    for (var parent = steps[id]?.parent; parent != null && parent != 0; parent = steps[parent]?.parent) {
      if (steps[parent]?.detail.startsWith('CORRELATED') ?? false) {
        return true;
      }
    }
    return false;
  }

  return [
    for (final MapEntry(key: id, value: step) in steps.entries)
      if (step.detail.startsWith('SCAN ') && step.detail != 'SCAN CONSTANT ROW' && insideCorrelatedSubquery(id))
        step.detail,
  ];
}
