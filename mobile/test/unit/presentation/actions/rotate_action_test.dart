import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/presentation/actions/action.widget.dart';
import 'package:immich_mobile/presentation/actions/rotate.action.dart';
import 'package:immich_ui/immich_ui.dart';
import 'package:mocktail/mocktail.dart';

import '../../factories/remote_asset_factory.dart';
import '../presentation_context.dart';

void main() {
  late PresentationContext context;

  setUp(() async {
    context = await PresentationContext.create();
  });

  tearDown(() async {
    await context.dispose();
  });

  Future<void> pump(WidgetTester tester, BaseAsset asset, {bool clockwise = true}) => tester.pumpTestWidget(
    context,
    ActionIconButton(
      action: RotateAction(source: .timeline, clockwise: clockwise),
    ),
    overrides: context.selected({asset}),
  );

  RemoteAsset owned({AssetType type = .image}) =>
      RemoteAssetFactory.create(ownerId: context.currentUser.id, type: type);

  for (final type in [AssetType.image, AssetType.video]) {
    testWidgets('rotates an owned ${type.name} the way it was asked to', (tester) async {
      final asset = owned(type: type);

      await pump(tester, asset, clockwise: false);
      await tester.tap(find.byType(ImmichIconButton));
      await tester.pumpAndSettle();

      verify(
        () => context.service.asset.service.rotate(asset, clockwise: false, onStart: any(named: 'onStart')),
      ).called(1);
    });
  }

  testWidgets('rotates a motion photo', (tester) async {
    await pump(tester, owned().copyWith(livePhotoVideoId: 'clip'));

    expect(find.byType(ImmichIconButton), findsOneWidget);
  });

  testWidgets("is hidden for someone else's photo", (tester) async {
    await pump(tester, RemoteAssetFactory.create());

    expect(find.byType(ImmichIconButton), findsNothing);
  });
}
