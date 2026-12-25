import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/table/local/asset.dart';
import 'package:immich_mobile/data/db/main/table/remote/asset.dart';
import 'package:immich_mobile/data/db/main/table/remote/stack.drift.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/services/lock_targets.service.dart';
import 'package:immich_mobile/infrastructure/repositories/local_asset.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/personal_settings.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/remote_asset.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';
import 'package:immich_mobile/utils/option.dart';
import 'package:intl/date_symbol_data_local.dart';

import '../repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;
  late LockTargetsService sut;
  late String userId;
  final shotAt = DateTime.utc(2026, 12, 20, 1, 30);

  setUpAll(() async {
    await initializeDateFormatting();
  });

  setUp(() async {
    ctx = MediumRepositoryContext();
    sut = LockTargetsService(RemoteAssetRepository(ctx.db), LocalAssetRepository(ctx.db), TimelineRepository(ctx.db));
    userId = (await ctx.newUser()).id;
  });

  tearDown(() async {
    PersonalSettingsRepository.reset();
    await ctx.dispose();
  });

  Future<void> stack(String ownerId, {String primary = 'cover'}) => ctx.db
      .into(ctx.db.stackEntity)
      .insert(StackEntityCompanion.insert(id: 'stack', ownerId: ownerId, primaryAssetId: primary));

  Set<(String?, String?)> ids(List<BaseAsset> assets) => {for (final a in assets) (a.remoteId, a.localId)};

  test('takes the rest of a server stack, with its phone copies, but not what is in the trash', () async {
    await stack(userId);
    final cover = await ctx.newRemoteAsset(id: 'cover', ownerId: userId, stackId: 'stack');
    await ctx.newRemoteAsset(id: 'raw', ownerId: userId, stackId: 'stack', checksum: 'raw-sum');
    await ctx.newLocalAsset(id: 'raw-on-phone', checksum: 'raw-sum');
    await ctx.newRemoteAsset(id: 'trashed', ownerId: userId, stackId: 'stack', deletedAt: shotAt);
    await ctx.newRemoteAsset(id: 'unrelated', ownerId: userId);

    expect(ids(await sut.withStacks([cover.toDto()], userId)), {('cover', null), ('raw', 'raw-on-phone')});
  });

  test('takes the server stack of a file picked on the phone', () async {
    await stack(userId);
    await ctx.newRemoteAsset(id: 'cover', ownerId: userId, stackId: 'stack', checksum: 'cover-sum');
    await ctx.newRemoteAsset(id: 'raw', ownerId: userId, stackId: 'stack');
    final onPhone = await ctx.newLocalAsset(id: 'cover-on-phone', checksum: 'cover-sum');

    final targets = await sut.withStacks([onPhone.toDto(remoteId: 'cover')], userId);

    expect(ids(targets), {('cover', 'cover-on-phone'), ('raw', null)});
  });

  test('takes the other file of a shot that is only on the phone', () async {
    final camera = await ctx.newLocalAlbum(name: 'Camera', backupSelection: .selected);
    Future<LocalAsset> onPhone(String name) async {
      final file = await ctx.newLocalAsset(name: name, createdAt: shotAt, checksumOption: const Option.none());
      await ctx.newLocalAlbumAsset(albumId: camera.id, assetId: file.id);
      return file.toDto();
    }

    final jpg = await onPhone('PXL_20261220_013000123.RAW-01.COVER.jpg');
    final raw = await onPhone('PXL_20261220_013000123.RAW-02.ORIGINAL.dng');

    expect(ids(await sut.withStacks([jpg], userId)), {(null, jpg.id), (null, raw.id)});
  });

  test('lists a stack selected as a whole once', () async {
    await stack(userId);
    final cover = await ctx.newRemoteAsset(id: 'cover', ownerId: userId, stackId: 'stack');
    final raw = await ctx.newRemoteAsset(id: 'raw', ownerId: userId, stackId: 'stack');

    expect(await sut.withStacks([cover.toDto(), raw.toDto()], userId), hasLength(2));
  });

  test("leaves someone else's stack alone", () async {
    final partner = (await ctx.newUser()).id;
    await stack(partner);
    final cover = await ctx.newRemoteAsset(id: 'cover', ownerId: partner, stackId: 'stack');
    await ctx.newRemoteAsset(id: 'raw', ownerId: partner, stackId: 'stack');

    expect(await sut.withStacks([cover.toDto()], userId), hasLength(1));
  });
}
