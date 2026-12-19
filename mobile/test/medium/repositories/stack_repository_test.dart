import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/table/remote/stack.drift.dart';
import 'package:immich_mobile/infrastructure/repositories/stack.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';
import 'package:mocktail/mocktail.dart';
import 'package:openapi/api.dart';

import '../repository_context.dart';

class _MockStacksApi extends Mock implements StacksApi {}

void main() {
  const stackId = 'stack';
  const coverId = 'cover';
  const exportId = 'export';

  late MediumRepositoryContext ctx;
  late _MockStacksApi api;
  late StackRepository sut;
  late String userId;

  setUpAll(() {
    registerFallbackValue(StackUpdateDto());
  });

  setUp(() async {
    ctx = MediumRepositoryContext();
    api = _MockStacksApi();
    sut = StackRepository(ctx.db, api);

    userId = (await ctx.newUser()).id;
    await ctx.db
        .into(ctx.db.stackEntity)
        .insert(StackEntityCompanion.insert(id: stackId, ownerId: userId, primaryAssetId: coverId));
    await ctx.newRemoteAsset(id: coverId, ownerId: userId, stackId: stackId);
    await ctx.newRemoteAsset(id: exportId, ownerId: userId, stackId: stackId);
  });

  tearDown(() async {
    await ctx.dispose();
  });

  Future<List<String?>> timelineTiles() async {
    final assets = await TimelineRepository(ctx.db).main([userId], .day).assetSource(0, 10);
    return assets.map((asset) => asset.remoteId).toList();
  }

  group('setPrimaryAsset', () {
    test('puts the chosen photo on the timeline in place of the old top photo', () async {
      when(() => api.updateStack(any(), any())).thenAnswer((_) async => null);
      expect(await timelineTiles(), [coverId]);

      await sut.setPrimaryAsset(stackId, exportId);

      expect(await timelineTiles(), [exportId]);
      expect(await sut.watchPrimaryAssetId(stackId).first, exportId);
      final sent = verify(() => api.updateStack(stackId, captureAny())).captured.single as StackUpdateDto;
      expect(sent.primaryAssetId.orElse(null), exportId);
    });

    test('leaves the timeline alone when the server refuses', () async {
      when(() => api.updateStack(any(), any())).thenThrow(ApiException(400, 'Bad request'));

      await expectLater(sut.setPrimaryAsset(stackId, exportId), throwsA(isA<ApiException>()));

      expect(await timelineTiles(), [coverId]);
    });
  });
}
