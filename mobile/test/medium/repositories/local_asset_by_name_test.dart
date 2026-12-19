import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/infrastructure/repositories/local_asset.repository.dart';
import 'package:immich_mobile/utils/option.dart';

import '../repository_context.dart';

const _raw = 'PXL_20250101_120000000.RAW-02.ORIGINAL.dng';

void main() {
  late MediumRepositoryContext ctx;
  late LocalAssetRepository sut;

  setUp(() {
    ctx = MediumRepositoryContext();
    sut = LocalAssetRepository(ctx.db);
  });

  tearDown(() async {
    await ctx.dispose();
  });

  Future<Set<String>> idsNamed(String name) async => {for (final asset in await sut.getByName(name)) asset.id};

  test('lists every file of exactly that name, hashed or not', () async {
    final unhashed = await ctx.newLocalAsset(name: _raw, checksumOption: const Option.none());
    final hashed = await ctx.newLocalAsset(name: _raw);
    await ctx.newLocalAsset(name: 'PXL_20250101_120000000.RAW-02.ORIGINAL (1).dng');
    await ctx.newLocalAsset(name: 'PXL_20250101_120000000.RAW-02.ORIGINAL.jpg');

    expect(await idsNamed(_raw), {unhashed.id, hashed.id});
  });

  test('leaves out a file in the phone\'s trash', () async {
    final trashed = await ctx.newTrashedLocalAsset(albumId: 'album');

    expect(await idsNamed(trashed.name), isEmpty);
  });
}
