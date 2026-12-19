import 'package:drift/drift.dart' hide Column;
import 'package:drift/native.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/domain/services/store.service.dart';
import 'package:immich_mobile/infrastructure/repositories/store.repository.dart';
import 'package:immich_mobile/presentation/widgets/images/thumbnail_tile.widget.dart';
import 'package:immich_mobile/presentation/widgets/images/tile_badges.widget.dart';

void main() {
  setUpAll(() async {
    final db = Drift(DatabaseConnection(NativeDatabase.memory(), closeStreamsSynchronously: true));
    await StoreService.init(storeRepository: StoreRepository(db), listenUpdates: false);
    await StoreService.I.put(StoreKey.serverEndpoint, 'http://localhost:3000');
  });

  testWidgets('a tile draws the RAW and edited badges of its asset', (tester) async {
    final asset = RemoteAsset(
      id: 'asset',
      name: 'PXL_20250101_120000000.RAW-02.ORIGINAL.jpg',
      ownerId: 'owner',
      checksum: 'checksum',
      type: AssetType.image,
      createdAt: DateTime(2025),
      updatedAt: DateTime(2025),
      stackId: 'stack',
      stackHasRaw: true,
      isFavorite: true,
      isEdited: false,
    );

    await tester.pumpWidget(
      ProviderScope(
        child: MaterialApp(
          home: Center(child: SizedBox.square(dimension: 100, child: ThumbnailTile(asset, showStackIndicator: true))),
        ),
      ),
    );

    expect(find.text(rawBadgeLabel), findsOneWidget);
    expect(find.byIcon(TileKind.edited.icon), findsOneWidget);
  });
}
