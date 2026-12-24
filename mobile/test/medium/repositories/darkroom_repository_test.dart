import 'package:drift/drift.dart' hide isNotNull, isNull;
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/table/remote/exif.drift.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/darkroom.model.dart';
import 'package:immich_mobile/domain/services/local_sync.service.dart';
import 'package:immich_mobile/infrastructure/repositories/darkroom.repository.dart';

import '../repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;
  late DarkroomRepository sut;
  late String ownerId;
  final noon = DateTime.utc(2026, 3, 14, 12);
  const lightroom = 'Adobe Lightroom 9.4.3 (Android)';

  setUp(() async {
    ctx = MediumRepositoryContext();
    sut = DarkroomRepository(ctx.db);
    ownerId = (await ctx.newUser()).id;
  });

  tearDown(() async {
    await ctx.dispose();
  });

  Future<void> onPhoneOnly(String id, {required String album, DateTime? createdAt, String? software}) async {
    await ctx.newLocalAsset(id: id, createdAt: createdAt ?? noon, software: software);
    await ctx.newLocalAlbumAsset(albumId: album, assetId: id);
  }

  List<String> ids(List<DarkroomFile> files) => [for (final file in files) file.asset.name];

  group('getFiles', () {
    test("reads the owner's photos nearest a time, the server's with what their phone copy says", () async {
      final raw = await ctx.newRemoteAsset(ownerId: ownerId, name: 'raw.dng', createdAt: noon);
      await ctx.db
          .into(ctx.db.remoteExifEntity)
          .insert(
            RemoteExifEntityCompanion.insert(assetId: raw.id, city: const Value('Hobart'), fileSize: const Value(42)),
          );
      final export = await ctx.newRemoteAsset(ownerId: ownerId, name: 'edit.jpg', createdAt: noon);
      await ctx.newLocalAsset(
        checksum: export.checksum,
        software: lightroom,
        updatedAt: noon.add(const Duration(days: 1)),
      );
      await ctx.newRemoteAsset(ownerId: ownerId, name: 'trashed.jpg', createdAt: noon, deletedAt: noon);
      await ctx.newRemoteAsset(ownerId: ownerId, name: 'video.mp4', createdAt: noon, type: AssetType.video);
      await ctx.newRemoteAsset(ownerId: (await ctx.newUser()).id, name: 'partner.jpg', createdAt: noon);
      await ctx.newRemoteAsset(ownerId: ownerId, name: 'later.jpg', createdAt: noon.add(const Duration(hours: 1)));

      final files = await sut.getFiles(
        ownerId,
        from: noon.add(const Duration(minutes: 1)),
        direction: DarkroomDirection.older,
        limit: 10,
      );

      expect(ids(files)..sort(), ['edit.jpg', 'raw.dng']);
      final rawFile = files.firstWhere((file) => file.asset.name == 'raw.dng');
      expect((rawFile.place, rawFile.fileSize), ('Hobart', 42));
      final exportFile = files.firstWhere((file) => file.asset.name == 'edit.jpg');
      expect(exportFile.software, lightroom);
      expect(exportFile.asset.localId, isNotNull);
    });

    test('knows what wrote a photo that is no longer on the phone', () async {
      await ctx.newRemoteAsset(ownerId: ownerId, name: 'edit.jpg', createdAt: noon, software: lightroom);

      final files = await sut.getFiles(
        ownerId,
        from: noon.add(const Duration(minutes: 1)),
        direction: DarkroomDirection.older,
        limit: 10,
      );

      expect(files.single.software, lightroom);
    });

    test("adds phone-only photos from albums chosen for backup or Lightroom's, nearest first", () async {
      final backedUp = (await ctx.newLocalAlbum(backupSelection: .selected)).id;
      final lightroomAlbum = (await ctx.newLocalAlbum(name: lightroomExportAlbumName)).id;
      final other = (await ctx.newLocalAlbum()).id;
      await onPhoneOnly('camera', album: backedUp, createdAt: noon.add(const Duration(minutes: 2)));
      await onPhoneOnly(
        'export',
        album: lightroomAlbum,
        software: lightroom,
        createdAt: noon.add(const Duration(minutes: 1)),
      );
      await onPhoneOnly('screenshot', album: other, createdAt: noon.add(const Duration(minutes: 3)));

      final files = await sut.getFiles(ownerId, from: noon, direction: DarkroomDirection.newer, limit: 10);

      expect([for (final file in files) file.asset.localId], ['export', 'camera']);
    });

    test('stops at the limit, keeping the nearest', () async {
      for (var minute = 1; minute <= 3; minute++) {
        await ctx.newRemoteAsset(
          ownerId: ownerId,
          name: '$minute.jpg',
          createdAt: noon.subtract(Duration(minutes: minute)),
        );
      }

      final files = await sut.getFiles(ownerId, from: noon, direction: DarkroomDirection.older, limit: 2);

      expect(ids(files), ['1.jpg', '2.jpg']);
    });
  });

  group('shoots', () {
    test('finds the shoot holding a key, with its members and what it sent', () async {
      await sut.createShoot('shoot');
      await sut.setMembers('shoot', {'r:a', 'c:a'});
      await sut.addSent('shoot', {'r:a'}, noon);
      await sut.setAlbum('shoot', 'album');

      expect(await sut.findShootWith({'c:a'}), (id: 'shoot', albumId: 'album', customName: null));
      expect(await sut.findShootWith({'r:other'}), isNull);
      expect(await sut.getMembers('shoot'), {'r:a', 'c:a'});
      expect(await sut.getSent('shoot'), {'r:a'});
    });

    test('a photo in two shoots opens the one changed last', () async {
      await sut.createShoot('older');
      await sut.setMembers('older', {'r:a'});
      await Future<void>.delayed(const Duration(milliseconds: 5));
      await sut.createShoot('newer');
      await sut.setMembers('newer', {'r:a'});

      expect((await sut.findShootWith({'r:a'}))?.id, 'newer');
    });

    test('setting members replaces the old ones', () async {
      await sut.createShoot('shoot');
      await sut.setMembers('shoot', {'r:a'});
      await sut.setMembers('shoot', {'r:b'});

      expect(await sut.getMembers('shoot'), {'r:b'});
    });

    test("spans the times of the shoot's photos still in the library", () async {
      final first = await ctx.newRemoteAsset(ownerId: ownerId, createdAt: noon);
      await ctx.newLocalAsset(id: 'last', createdAt: noon.add(const Duration(days: 1)));
      await sut.createShoot('shoot');
      await sut.setMembers('shoot', {'r:${first.id}', 'l:last', 'r:gone'});

      final range = await sut.getTakenRange('shoot');

      expect(range?.first.difference(noon).inSeconds, 0);
      expect(range?.last.difference(noon.add(const Duration(days: 1))).inSeconds, 0);
    });
  });
}
