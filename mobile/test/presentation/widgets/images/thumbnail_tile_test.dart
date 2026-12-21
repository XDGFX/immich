import 'package:drift/drift.dart' hide Column;
import 'package:drift/native.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/domain/services/store.service.dart';
import 'package:immich_mobile/infrastructure/repositories/settings.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/store.repository.dart';
import 'package:immich_mobile/presentation/widgets/images/thumbnail_tile.widget.dart';

void main() {
  setUpAll(() async {
    final db = Drift(DatabaseConnection(NativeDatabase.memory(), closeStreamsSynchronously: true));
    await StoreService.init(storeRepository: StoreRepository(db), listenUpdates: false);
    await StoreService.I.put(StoreKey.serverEndpoint, 'http://localhost:3000');
    await SettingsRepository.ensureInitialized(db);
  });

  tearDownAll(SettingsRepository.reset);

  testWidgets('a backed-up photo on the phone keeps its heart and stack badges on the tile', (tester) async {
    final asset = RemoteAsset(
      id: 'asset',
      localId: 'local',
      name: 'photo.jpg',
      ownerId: 'owner',
      checksum: 'checksum',
      type: AssetType.image,
      createdAt: DateTime(2025),
      updatedAt: DateTime(2025),
      stackId: 'stack',
      isFavorite: true,
      isEdited: false,
    );

    await tester.pumpWidget(
      ProviderScope(
        child: MaterialApp(
          home: Center(
            child: SizedBox.square(
              dimension: 100,
              child: ThumbnailTile(asset, showStorageIndicator: true, showStackIndicator: true),
            ),
          ),
        ),
      ),
    );

    final tile = tester.getRect(find.byType(ThumbnailTile));
    for (final icon in [Icons.favorite_rounded, Icons.burst_mode_rounded]) {
      final badge = tester.getRect(find.byIcon(icon));
      expect(tile.contains(badge.topLeft) && tile.contains(badge.bottomRight), isTrue, reason: '$icon at $badge');
    }
  });
}
