import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';

import '../../unit/factories/remote_asset_factory.dart';
import '../repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;
  late TimelineRepository sut;
  final savedAt = DateTime.utc(2026, 12, 21, 9);

  setUp(() {
    ctx = MediumRepositoryContext();
    sut = TimelineRepository(ctx.db);
  });

  tearDown(() async {
    await ctx.dispose();
  });

  Future<void> onPhone(RemoteAsset asset, {String? software}) =>
      ctx.newLocalAsset(name: asset.name, checksum: asset.checksum, software: software, updatedAt: savedAt);

  test('a server asset is a Lightroom export when its phone copy says Lightroom wrote it, whatever its name', () async {
    final export = RemoteAssetFactory.create(name: 'P1000123.jpg');
    final lookalike = RemoteAssetFactory.create(name: 'PXL_20261220_013000123.RAW-02.ORIGINAL.jpg');
    final rawCopy = RemoteAssetFactory.create(name: 'P1000123.RW2');
    await onPhone(export, software: 'Adobe Lightroom 9.4.3 (Android)');
    await onPhone(lookalike);
    await onPhone(rawCopy, software: 'Adobe Lightroom 9.4.3 (Android)');

    final savedTimes = await sut.lightroomSavedTimes([export, lookalike, rawCopy]);

    expect({for (final MapEntry(:key, :value) in savedTimes.entries) key: value.toUtc()}, <BaseAsset, DateTime>{
      export: savedAt,
    });
  });

  test('a Lightroom export no longer on the phone was saved when it was uploaded', () async {
    const lightroom = 'Adobe Lightroom 9.4.3 (Android)';
    final uploadedAt = DateTime.utc(2026, 12, 12);
    final export = RemoteAssetFactory.create(name: 'P1000123.jpg', software: lightroom, uploadedAt: uploadedAt);
    final rawCopy = RemoteAssetFactory.create(name: 'P1000123.RW2', software: lightroom, uploadedAt: uploadedAt);
    final camera = RemoteAssetFactory.create(name: 'P1000124.jpg', software: 'HDR+ 1.0', uploadedAt: uploadedAt);

    expect(await sut.lightroomSavedTimes([export, rawCopy, camera]), <BaseAsset, DateTime>{export: uploadedAt});
  });
}
