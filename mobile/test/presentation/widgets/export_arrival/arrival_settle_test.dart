import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/presentation/widgets/export_arrival/export_arrival.widget.dart';
import 'package:immich_mobile/providers/export_arrival.provider.dart';

const _id = 'export';

LocalAsset _export() => LocalAsset(
  id: _id,
  name: 'PXL_20250101_120000000.RAW-02.ORIGINAL.jpg',
  type: AssetType.image,
  createdAt: DateTime.utc(2025, 1, 1, 12),
  updatedAt: DateTime.utc(2025, 1, 1, 12),
  playbackStyle: AssetPlaybackStyle.image,
  isEdited: false,
);

void main() {
  late ProviderContainer container;

  setUp(() {
    container = ProviderContainer();
    container.read(exportArrivalsProvider.notifier).announce([_export()]);
  });

  tearDown(() => container.dispose());

  Widget app(Widget child, {bool disableAnimations = false}) => UncontrolledProviderScope(
    container: container,
    child: MaterialApp(
      home: MediaQuery(
        data: MediaQueryData(size: const Size(400, 800), disableAnimations: disableAnimations),
        child: Center(child: child),
      ),
    ),
  );

  Widget tile() => const ArrivalSettle(id: _id, child: SizedBox.square(dimension: 100));

  Finder inTile(Type type) => find.descendant(of: find.byType(ArrivalSettle), matching: find.byType(type));

  double opacity(WidgetTester tester) => tester.widget<Opacity>(inTile(Opacity)).opacity;

  Matrix4 transform(WidgetTester tester) => tester.widget<Transform>(inTile(Transform)).transform;

  testWidgets('an arriving tile settles at full scale and opacity, then is cleared when it goes', (tester) async {
    await tester.pumpWidget(app(tile()));
    await tester.pump(const Duration(milliseconds: 16));
    expect(opacity(tester), lessThan(1));

    await tester.pumpAndSettle();
    expect(opacity(tester), 1);
    expect(transform(tester), Matrix4.identity());
    expect(inTile(CustomPaint), findsNothing);
    expect(container.read(exportArrivalsProvider).tiles, contains(_id));

    await tester.pumpWidget(app(const SizedBox.shrink()));
    await tester.pump();
    expect(container.read(exportArrivalsProvider).tiles, isEmpty);
  });

  testWidgets('with animations off, an arriving tile is drawn settled at once', (tester) async {
    await tester.pumpWidget(app(tile(), disableAnimations: true));
    await tester.pump();

    expect(opacity(tester), 1);
    expect(inTile(CustomPaint), findsNothing);
  });

  testWidgets('a tile that is shown again after settling does not replay', (tester) async {
    await tester.pumpWidget(app(tile()));
    await tester.pumpAndSettle();
    await tester.pumpWidget(app(KeyedSubtree(key: UniqueKey(), child: tile())));

    expect(opacity(tester), 1);
  });
}
