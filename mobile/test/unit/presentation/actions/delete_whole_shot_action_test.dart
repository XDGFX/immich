import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/infrastructure/repositories/stack.repository.dart';
import 'package:immich_mobile/presentation/actions/action.widget.dart';
import 'package:immich_mobile/presentation/actions/delete_whole_shot.action.dart';
import 'package:immich_mobile/providers/infrastructure/stack.provider.dart';
import 'package:immich_mobile/widgets/common/confirm_dialog.dart';
import 'package:immich_ui/immich_ui.dart';
import 'package:mocktail/mocktail.dart';
import 'package:openapi/api.dart';

import '../../../service.mocks.dart';
import '../../factories/remote_asset_factory.dart';
import '../presentation_context.dart';

class _MockStackRepository extends Mock implements StackRepository {}

void main() {
  const stackId = 'stack';
  const remoteIds = ['cover', 'raw'];
  const localIds = ['cover-on-device', 'raw-on-device'];

  late PresentationContext context;
  late MockAssetService assetService;
  late MockCleanupService cleanupService;
  late _MockStackRepository stackRepository;

  setUp(() async {
    context = await PresentationContext.create();
    assetService = context.service.asset.service;
    cleanupService = context.service.cleanup.service;
    stackRepository = _MockStackRepository();
    when(() => stackRepository.getWholeShot(stackId))
        .thenAnswer((_) async => (remoteIds: remoteIds, localIds: localIds));
    when(() => cleanupService.deleteLocalAssets(localIds)).thenAnswer((_) async => localIds.length);
  });

  tearDown(() async {
    await context.dispose();
  });

  Future<void> pumpDeleteWholeShot(WidgetTester tester, {required bool confirm}) async {
    final shown = RemoteAssetFactory.create(id: remoteIds.first, ownerId: context.currentUser.id, stackId: stackId);

    await tester.pumpTestWidget(
      context,
      const ActionIconButton(action: DeleteWholeShotAction(source: .timeline)),
      overrides: [
        ...context.selected({shown}),
        stackRepositoryProvider.overrideWithValue(stackRepository),
      ],
    );
    await tester.tap(find.byType(ImmichIconButton));
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.byType(ConfirmDialog), findsOneWidget);
    await tester.tap(find.byType(TextButton).at(confirm ? 1 : 0)); // [cancel, ok]
    await tester.pumpAndSettle();
  }

  group('DeleteWholeShotAction', () {
    testWidgets('trashes every member on the server before removing the copies on the phone', (tester) async {
      await pumpDeleteWholeShot(tester, confirm: true);

      verifyInOrder([() => assetService.trash(remoteIds), () => cleanupService.deleteLocalAssets(localIds)]);
    });

    testWidgets('leaves the copies on the phone alone when the server does not take the request', (tester) async {
      when(() => assetService.trash(remoteIds)).thenThrow(ApiException(503, 'Server is not reachable'));

      await pumpDeleteWholeShot(tester, confirm: true);

      verifyNever(() => cleanupService.deleteLocalAssets(any()));
      expect(find.byType(SnackBar), findsOneWidget);
      expect(find.text('Undo'), findsNothing);
    });

    testWidgets('deletes nothing when the confirmation is declined', (tester) async {
      await pumpDeleteWholeShot(tester, confirm: false);

      verifyNever(() => assetService.trash(any()));
      verifyNever(() => cleanupService.deleteLocalAssets(any()));
    });
  });
}
