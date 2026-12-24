import 'package:drift/drift.dart' hide isNull;
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/table/remote/asset.drift.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/infrastructure/repositories/export_shot.repository.dart';
import 'package:immich_mobile/utils/datetime_helpers.dart';

import '../repository_context.dart';

const _lightroom = 'Adobe Lightroom 9.4.3 (Android)';
const _china = Duration(hours: 8);

void main() {
  late MediumRepositoryContext ctx;
  late ExportShotRepository sut;
  late String userId;

  // Late evening in UTC is the next morning in China, so the two zones disagree on the day.
  final takenAt = DateTime.utc(2026, 12, 14, 23, 12, 38, 998);
  final inExportSecond = DateTime.utc(2026, 12, 14, 23, 12, 38);
  final shotDay = timelineGroupDate(takenAt.add(_china));

  setUp(() async {
    ctx = MediumRepositoryContext();
    sut = ExportShotRepository(ctx.db);
    userId = (await ctx.newUser()).id;
    await ctx.newAuthUser(id: userId);
  });

  tearDown(() async {
    await ctx.dispose();
  });

  Future<RemoteAssetEntityData> onServer(
    String name, {
    Duration offset = _china,
    String? checksum,
    String? ownerId,
    DateTime? at,
  }) => ctx.newRemoteAsset(
    name: name,
    checksum: checksum,
    ownerId: ownerId ?? userId,
    createdAt: at ?? takenAt,
    localDateTime: (at ?? takenAt).add(offset),
  );

  Future<String> exportOnPhone({String? checksum}) async {
    final export = await ctx.newLocalAsset(
      name: 'edit.jpg',
      checksum: checksum ?? 'export-sum',
      createdAt: inExportSecond,
      software: _lightroom,
    );
    return export.id;
  }

  Future<String?> dayOf(String localId) async =>
      (await (ctx.db.localAssetEntity.select()..where((row) => row.id.equals(localId))).getSingle()).groupDate;

  Future<void> setDay(String localId, String day) =>
      ctx.db.customStatement('UPDATE local_asset_entity SET group_date = ? WHERE id = ?', [day, localId]);

  group('placeOnShotDay', () {
    test("puts a phone-only export under its shot's day where it was taken", () async {
      await onServer('P1000123.RW2');
      final export = await exportOnPhone();
      await setDay(export, '2026-12-14');

      await sut.placeOnShotDay();

      expect(await dayOf(export), shotDay);
    });

    test('takes the day of the phone file when the shot is not on the server', () async {
      final raw = await ctx.newLocalAsset(name: 'shot.dng', createdAt: takenAt, software: '');
      await setDay(raw.id, shotDay);
      final export = await exportOnPhone();
      await setDay(export, '2026-12-14');

      await sut.placeOnShotDay();

      expect(await dayOf(export), shotDay);
    });

    test('leaves a file Lightroom did not write', () async {
      await onServer('P1000123.RW2');
      final other = await ctx.newLocalAsset(name: 'edit.jpg', createdAt: inExportSecond, software: 'Snapseed 2.0');
      await setDay(other.id, '2026-12-14');

      await sut.placeOnShotDay();

      expect(await dayOf(other.id), '2026-12-14');
    });
  });

  group('misplacedOnServer', () {
    test("finds an export in another zone than its shot's RAW, and keeps its instant", () async {
      await exportOnPhone(checksum: 'export-sum');
      final export = await onServer('edit.jpg', checksum: 'export-sum', offset: Duration.zero);
      await onServer('P1000123.RW2');

      expect(await sut.misplacedOnServer(), [(remoteId: export.id, takenAt: takenAt, shotOffset: _china)]);
    });

    test("finds nothing once the export is in its shot's zone", () async {
      await exportOnPhone(checksum: 'export-sum');
      await onServer('edit.jpg', checksum: 'export-sum');
      await onServer('P1000123.RW2');

      expect(await sut.misplacedOnServer(), isEmpty);
    });

    test('takes the zone of the RAW over that of a JPG that disagrees', () async {
      await exportOnPhone(checksum: 'export-sum');
      final export = await onServer('edit.jpg', checksum: 'export-sum', offset: Duration.zero);
      await onServer('older-edit.jpg', offset: Duration.zero);
      await onServer('P1000123.RW2');

      expect((await sut.misplacedOnServer()).map((found) => found.remoteId), [export.id]);
    });

    test('leaves an export whose shot files disagree on the zone', () async {
      await exportOnPhone(checksum: 'export-sum');
      await onServer('edit.jpg', checksum: 'export-sum', offset: Duration.zero);
      await onServer('a.RW2');
      await onServer('b.RW2', offset: const Duration(hours: 1));

      expect(await sut.misplacedOnServer(), isEmpty);
    });

    test("ignores files taken in another second and other users' files", () async {
      await exportOnPhone(checksum: 'export-sum');
      await onServer('edit.jpg', checksum: 'export-sum', offset: Duration.zero);
      await onServer('later.RW2', at: takenAt.add(const Duration(seconds: 1)));
      await onServer('theirs.RW2', ownerId: (await ctx.newUser()).id);

      expect(await sut.misplacedOnServer(), isEmpty);
    });
  });

  test("shotOffsetOf gives the shot's offset, or null without a server copy of it", () async {
    final id = await exportOnPhone();
    final export = LocalAsset(
      id: id,
      name: 'edit.jpg',
      checksum: 'export-sum',
      type: AssetType.image,
      createdAt: inExportSecond,
      updatedAt: inExportSecond,
      playbackStyle: AssetPlaybackStyle.image,
      isEdited: false,
      software: _lightroom,
    );
    expect(await sut.shotOffsetOf(export), isNull);

    await onServer('P1000123.RW2');
    expect(await sut.shotOffsetOf(export), _china);
  });
}
