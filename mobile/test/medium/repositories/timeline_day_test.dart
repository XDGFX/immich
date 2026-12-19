import 'package:drift/drift.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/table/local/asset.drift.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline_day.dart';
import 'package:intl/date_symbol_data_local.dart';

import '../repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;
  late TimelineRepository sut;

  setUpAll(() async {
    await initializeDateFormatting();
  });

  setUp(() {
    ctx = MediumRepositoryContext();
    sut = TimelineRepository(ctx.db);
  });

  tearDown(() async {
    await ctx.dispose();
  });

  (int, int, int) yearMonthDay(DateTime date) => (date.year, date.month, date.day);

  group('dayOf', () {
    test('is the day a photo on the server was taken where it was taken, which its bucket has', () async {
      final user = await ctx.newUser();
      // 08:30 on 5 March, eleven hours ahead of UTC
      await ctx.newRemoteAsset(
        ownerId: user.id,
        createdAt: DateTime.utc(2025, 3, 4, 21, 30),
        localDateTime: DateTime.utc(2025, 3, 5, 8, 30),
      );
      final timeline = sut.main([user.id], .day);
      final bucket = (await timeline.bucketSource().first).single as TimeBucket;
      final asset = (await timeline.assetSource(0, 1)).single;

      final day = await sut.dayOf(asset);

      expect(yearMonthDay(bucket.date), (2025, 3, 5));
      expect(yearMonthDay(day), yearMonthDay(bucket.date));
    });

    test('is the day a photo only on the phone was grouped under, whatever zone the phone is in now', () async {
      final user = await ctx.newUser();
      final album = await ctx.newLocalAlbum(backupSelection: .selected);
      // 17:00 on 3 March, eight hours behind UTC, where the phone was when it grouped the photo
      final local = await ctx.newLocalAsset(createdAt: DateTime.utc(2025, 3, 4, 1));
      await ctx.newLocalAlbumAsset(albumId: album.id, assetId: local.id);
      final grouped = ctx.db.update(ctx.db.localAssetEntity)..where((row) => row.id.equals(local.id));
      await grouped.write(const LocalAssetEntityCompanion(groupDate: Value('2025-03-03')));
      final timeline = sut.main([user.id], .day);
      final bucket = (await timeline.bucketSource().first).single as TimeBucket;
      final asset = (await timeline.assetSource(0, 1)).single;

      final day = await sut.dayOf(asset);

      expect(yearMonthDay(bucket.date), (2025, 3, 3));
      expect(yearMonthDay(day), yearMonthDay(bucket.date));
    });
  });
}
