import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/album/local_album.model.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/services/local_sync.service.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';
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
    await ctx.dispose();
  });

  Future<String> addFile({required String album, BackupSelection selection = .none, String? checksum}) async {
    final localAlbum = await ctx.newLocalAlbum(name: album, backupSelection: selection);
    final file = await ctx.newLocalAsset(checksum: checksum, checksumOption: const Option.none());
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

  test('an export that is also on the server is one tile, the server\'s', () async {
    final onServer = await ctx.newRemoteAsset(ownerId: userId, checksum: 'export-checksum');
    await addFile(album: lightroomExportAlbumName, checksum: 'export-checksum');

    await expectTiles({onServer.id});
  });
}
