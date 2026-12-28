import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/asset_turner.widget.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_turn.provider.dart';
import 'package:immich_mobile/providers/infrastructure/asset.provider.dart';
import 'package:mocktail/mocktail.dart';

import '../../../unit/factories/remote_asset_factory.dart';
import '../../../unit/mocks.dart';

/// A picture that arrives when the test says so.
class _Picture extends ImageProvider<_Picture> {
  final String? version;
  final Map<String?, Completer<ImageInfo>> arrivals;

  const _Picture(this.version, this.arrivals);

  @override
  Future<_Picture> obtainKey(ImageConfiguration configuration) => SynchronousFuture(this);

  @override
  ImageStreamCompleter loadImage(_Picture key, ImageDecoderCallback decode) =>
      OneFrameImageStreamCompleter(arrivals.putIfAbsent(version, Completer.new).future);

  @override
  bool operator ==(Object other) => other is _Picture && other.version == version;

  @override
  int get hashCode => version.hashCode;
}

void main() {
  final before = RemoteAssetFactory.create().copyWith(thumbHash: 'before', width: 400, height: 300);
  final after = before.copyWith(thumbHash: 'after', width: 300, height: 400);

  late StreamController<BaseAsset?> updates;
  late Map<String?, Completer<ImageInfo>> arrivals;
  late ProviderContainer container;

  setUp(() {
    final service = ServiceMocks().asset.service;
    updates = StreamController();
    arrivals = {};
    when(() => service.watchAsset(before)).thenAnswer((_) => updates.stream);
    container = ProviderContainer(overrides: [assetServiceProvider.overrideWithValue(service)]);
  });

  tearDown(() async {
    container.dispose();
    unawaited(updates.close());
    PaintingBinding.instance.imageCache
      ..clear()
      ..clearLiveImages();
  });

  Future<Completer<bool>> turn(WidgetTester tester, {bool clockwise = true}) async {
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp(
          home: AssetTurner(
            asset: before,
            viewport: const Size(300, 600),
            pictureOf: (asset) => _Picture((asset as RemoteAsset).thumbHash, arrivals),
            builder: (asset) => Text((asset as RemoteAsset).thumbHash!),
          ),
        ),
      ),
    );
    final isSaved = Completer<bool>();
    unawaited(
      container
          .read(assetTurnProvider.notifier)
          .start(AssetTurn(assetId: before.id, clockwise: clockwise, isSaved: isSaved.future)),
    );
    await tester.pump();
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    return isSaved;
  }

  /// The angle, clockwise from upright, and the scale of what is shown.
  (double, double) placing(WidgetTester tester, String shown) {
    final box = tester.renderObject<RenderBox>(find.text(shown));
    final matrix = box.getTransformTo(null);
    final (x, y) = (matrix.entry(0, 0), matrix.entry(1, 0));
    return (math.atan2(y, x), math.sqrt(x * x + y * y));
  }

  final spinner = find.byType(CircularProgressIndicator);

  testWidgets('turns the picture at once, and shows the turned file when its picture is loaded', (tester) async {
    final isSaved = await turn(tester);

    // 400x300 fills the 300 wide screen at 0.75; on its side it fits at 1.
    final (angle, scale) = placing(tester, 'before');
    expect(angle, closeTo(math.pi / 2, 0.001));
    expect(scale, closeTo(1 / 0.75, 0.001));
    expect(spinner, findsOneWidget);

    isSaved.complete(true);
    updates.add(after);
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('before'), findsOneWidget);
    expect(spinner, findsOneWidget);
    expect(container.read(assetTurnProvider), isNotNull);

    final image = await tester.runAsync(() => createTestImage(width: 3, height: 4));
    arrivals['after']!.complete(ImageInfo(image: image!));
    await tester.pump();
    await tester.pump();

    expect(placing(tester, 'after'), (0.0, 1.0));
    expect(spinner, findsNothing);
    expect(container.read(assetTurnProvider), isNull);
  });

  testWidgets('turns back when the file was not turned', (tester) async {
    final isSaved = await turn(tester, clockwise: false);
    expect(placing(tester, 'before').$1, closeTo(-math.pi / 2, 0.001));

    isSaved.complete(false);
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    await tester.pump();

    expect(placing(tester, 'before'), (0.0, 1.0));
    expect(spinner, findsNothing);
    expect(container.read(assetTurnProvider), isNull);
  });

  testWidgets('gives up on a picture that does not arrive', (tester) async {
    final isSaved = await turn(tester);

    isSaved.complete(true);
    await tester.pump();
    await tester.pump(turnArrivalLimit);
    await tester.pump();

    expect(placing(tester, 'before'), (0.0, 1.0));
    expect(spinner, findsNothing);
    expect(container.read(assetTurnProvider), isNull);
  });
}
