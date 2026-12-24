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

  const lightroom = 'Adobe Lightroom 9.4.3 (Android)';

  RemoteAsset photo(
    String name, {
    bool isFavorite = false,
    String? stackId,
    String? software,
    String? localId = 'local',
  }) => RemoteAsset(
    id: 'asset',
    localId: localId,
    name: name,
    ownerId: 'owner',
    checksum: 'checksum',
    type: AssetType.image,
    createdAt: DateTime(2025),
    updatedAt: DateTime(2025),
    stackId: stackId,
    isFavorite: isFavorite,
    isEdited: false,
    software: software,
  );

  Future<void> pumpTile(WidgetTester tester, BaseAsset asset, {int groupSize = 1}) => tester.pumpWidget(
    ProviderScope(
      child: MaterialApp(
        home: Center(
          child: SizedBox.square(
            dimension: 100,
            child: ThumbnailTile(asset, showStorageIndicator: true, groupSize: groupSize),
          ),
        ),
      ),
    ),
  );

  testWidgets('a backed-up photo on the phone keeps its heart badge on the tile', (tester) async {
    await pumpTile(tester, photo('photo.jpg', isFavorite: true));

    final tile = tester.getRect(find.byType(ThumbnailTile));
    final heart = tester.getRect(find.byIcon(Icons.favorite_rounded));
    expect(tile.contains(heart.topLeft) && tile.contains(heart.bottomRight), isTrue, reason: 'heart at $heart');
  });

  testWidgets('a stacked photo shows no stack badge', (tester) async {
    await pumpTile(tester, photo('photo.jpg', stackId: 'stack'));

    expect(find.byIcon(Icons.burst_mode_rounded), findsNothing);
  });

  testWidgets('a tile that stands for several photos says how many', (tester) async {
    await pumpTile(tester, photo('photo.jpg'), groupSize: 7);

    expect(find.text('7'), findsOneWidget);
  });

  testWidgets('a photo not yet backed up shows it is only on the phone', (tester) async {
    await pumpTile(
      tester,
      LocalAsset(
        id: 'local',
        name: 'photo.jpg',
        type: AssetType.image,
        createdAt: DateTime(2025),
        updatedAt: DateTime(2025),
        playbackStyle: AssetPlaybackStyle.image,
        isEdited: false,
      ),
    );

    expect(find.byIcon(Icons.cloud_off_outlined), findsOneWidget);
  });

  testWidgets('a backed-up photo shows no storage badge, on the phone or not', (tester) async {
    for (final localId in ['local', null]) {
      await pumpTile(tester, photo('photo.jpg', localId: localId));

      expect(find.byIcon(Icons.cloud_outlined), findsNothing, reason: 'localId $localId');
      expect(find.byIcon(Icons.cloud_done_outlined), findsNothing, reason: 'localId $localId');
    }
  });

  for (final (name, icon) in [
    ('PXL_20250101_120000000.NIGHT.RAW-01.jpg', Icons.nightlight_rounded),
    ('PXL_20250101_120000000.PANO.jpg', Icons.panorama_horizontal_rounded),
    ('PXL_20250101_120000000.LONG_EXPOSURE-01.COVER.jpg', Icons.shutter_speed_rounded),
    ('PXL_20250101_120000000.PORTRAIT.jpg', Icons.portrait_rounded),
  ]) {
    testWidgets('a tile shows its camera mode: $name', (tester) async {
      await pumpTile(tester, photo(name));

      expect(find.byIcon(icon), findsOneWidget);
    });
  }

  testWidgets('a file Lightroom wrote shows as edited, whatever camera it came from', (tester) async {
    await pumpTile(tester, photo('P1000123.jpg', software: lightroom));

    expect(find.byIcon(Icons.tune_rounded), findsOneWidget);
  });

  testWidgets('a Lightroom export shows as edited rather than by its camera mode', (tester) async {
    await pumpTile(tester, photo('PXL_20250101_120000000.NIGHT.jpg', software: lightroom));

    expect(find.byIcon(Icons.tune_rounded), findsOneWidget);
    expect(find.byIcon(Icons.nightlight_rounded), findsNothing);
  });

  testWidgets('a hearted file named like a Lightroom export, but not written by it, is not edited', (tester) async {
    await pumpTile(tester, photo('PXL_20250101_120000000.RAW-02.ORIGINAL.jpg', isFavorite: true));

    expect(find.byIcon(Icons.tune_rounded), findsNothing);
  });

  testWidgets('a tile never says RAW', (tester) async {
    await pumpTile(tester, photo('PXL_20250101_120000000.RAW-01.MP.dng', stackId: 'stack'));

    expect(find.text('RAW'), findsNothing);
  });
}
