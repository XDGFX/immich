import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/infrastructure/repositories/lock_move_notification.repository.dart';
import 'package:immich_mobile/presentation/widgets/lock_move/lock_move_bar.widget.dart';
import 'package:immich_mobile/providers/app_life_cycle.provider.dart';
import 'package:immich_mobile/providers/infrastructure/toast.provider.dart';
import 'package:immich_mobile/providers/lock_move.provider.dart';
import 'package:immich_mobile/services/foreground_upload.service.dart';
import 'package:mocktail/mocktail.dart';

import '../../service.mocks.dart';
import '../factories/local_asset_factory.dart';
import '../factories/remote_asset_factory.dart';
import '../fake_locked_folder_server.dart';
import 'presentation_context.dart';

class _MockNotification extends Mock implements LockMoveNotificationRepository {}

void main() {
  late PresentationContext context;
  late MockAssetService assetService;
  late FakeLockedFolderServer server;
  late _MockNotification notification;
  late WidgetRef ref;
  late Completer<void> uploads;

  setUp(() async {
    context = await PresentationContext.create();
    assetService = context.service.asset.service;
    when(() => assetService.getLocalAsset(any())).thenAnswer((_) async => null);
    server = FakeLockedFolderServer();
    notification = _MockNotification();
    when(notification.start).thenAnswer((_) async {});
    when(notification.stop).thenAnswer((_) async {});
    when(notification.showWaiting).thenAnswer((_) async {});
    when(notification.clearWaiting).thenAnswer((_) async {});
    when(
      () => notification.update(
        any(),
        done: any(named: 'done'),
        total: any(named: 'total'),
      ),
    ).thenAnswer((_) async {});

    // Each upload finishes with `uploads`, or not at all once cancelled.
    when(
      () => context.service.upload.uploadManual(
        any(),
        cancelToken: any(named: 'cancelToken'),
        callbacks: any(named: 'callbacks'),
      ),
    ).thenAnswer((invocation) async {
      final assets = invocation.positionalArguments.first as List;
      final cancelToken = invocation.namedArguments[#cancelToken] as Completer<void>;
      final callbacks = invocation.namedArguments[#callbacks] as UploadCallbacks;
      await Future.any([uploads.future, cancelToken.future]);
      if (cancelToken.isCompleted) {
        return;
      }
      for (final asset in assets) {
        callbacks.onSuccess?.call(asset.id as String, 'remote-${asset.id}');
      }
    });
  });

  tearDown(() async {
    await context.dispose();
  });

  Future<void> pumpApp(WidgetTester tester) {
    // Made inside the test, so that pumping runs what waits for it.
    uploads = Completer<void>();
    return tester.pumpTestWidget(
      context,
      LockMoveBarHost(
        child: Consumer(
          builder: (_, widgetRef, _) {
            ref = widgetRef;
            return const TextField();
          },
        ),
      ),
      overrides: [
        foregroundUploadServiceProvider.overrideWithValue(context.service.upload),
        toastServiceProvider.overrideWithValue(context.service.toast),
        lockedFolderServerProvider.overrideWithValue(server),
        lockMoveNotificationProvider.overrideWithValue(notification),
        appStateProvider.overrideWith(AppLifeCycleNotifier.new),
        lockMoveProvider.overrideWith(LockMoveNotifier.new),
      ],
    );
  }

  testWidgets('leaves the app usable, and its state alone, while it uploads', (tester) async {
    await pumpApp(tester);
    ref.read(lockMoveProvider.notifier).start([LocalAssetFactory.create()]);
    await tester.pump();

    expect(find.byType(LinearProgressIndicator), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'still here');

    uploads.complete();
    await tester.pumpAndSettle();

    expect(find.byType(LinearProgressIndicator), findsNothing);
    expect(find.text('still here'), findsOneWidget);
    verify(notification.start).called(1);
    verify(notification.stop).called(1);
  });

  testWidgets('cancel stops the uploads and locks nothing that is not on the server', (tester) async {
    await pumpApp(tester);
    ref.read(lockMoveProvider.notifier).start([LocalAssetFactory.create()]);
    await tester.pump();

    await tester.tap(find.byType(TextButton));
    await tester.pumpAndSettle();

    expect(ref.read(lockMoveProvider), isNull);
    expect(server.locked, isEmpty);
    verifyNever(() => assetService.deleteLocal(any(), trash: any(named: 'trash')));
  });

  testWidgets('a second move waits, skips what is already moving, and shares one removal', (tester) async {
    await pumpApp(tester);
    final first = LocalAssetFactory.create();
    final second = RemoteAssetFactory.create(ownerId: context.currentUser.id, localId: 'local-2');
    final moves = ref.read(lockMoveProvider.notifier);
    moves.start([first]);
    moves.start([first, second]);
    await tester.pump();

    expect(ref.read(lockMoveProvider)?.total, 1);
    expect(server.locked, isEmpty);

    uploads.complete();
    await tester.pumpAndSettle();

    expect(server.locked, ['remote-${first.id}', second.id]);
    verify(() => assetService.deleteLocal([first.id, 'local-2'], trash: kLockedPhoneCopyToDeviceTrash)).called(1);
  });

  testWidgets('locks in the background, and removes the phone copies once the app is back', (tester) async {
    await pumpApp(tester);
    final asset = LocalAssetFactory.create();
    ref.read(lockMoveProvider.notifier).start([asset]);
    final appState = ref.read(appStateProvider.notifier);
    appState.handleAppHidden();
    uploads.complete();
    await tester.pump();
    await tester.pump();

    expect(server.locked, ['remote-${asset.id}']);
    verify(notification.showWaiting).called(1);
    verifyNever(() => assetService.deleteLocal(any(), trash: any(named: 'trash')));

    appState.state = AppLifeCycleEnum.resumed;
    await tester.pumpAndSettle();

    verify(() => assetService.deleteLocal([asset.id], trash: kLockedPhoneCopyToDeviceTrash)).called(1);
    verify(notification.clearWaiting).called(1);
  });
}
