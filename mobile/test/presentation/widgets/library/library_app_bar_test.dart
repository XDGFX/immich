import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/presentation/widgets/backup/backup_phase_text.dart';
import 'package:immich_mobile/presentation/widgets/library/library_app_bar.widget.dart';
import 'package:immich_mobile/providers/auth.provider.dart';
import 'package:immich_mobile/providers/backup/backup.provider.dart';
import 'package:immich_mobile/providers/backup/backup_phase.provider.dart';
import 'package:immich_mobile/providers/cast.provider.dart';
import 'package:immich_mobile/providers/locale_provider.dart';
import 'package:immich_mobile/utils/upload_speed_calculator.dart';
import 'package:immich_mobile/widgets/common/app_bar_dialog/app_bar_dialog.dart';
import 'package:mocktail/mocktail.dart';
import 'package:package_info_plus/package_info_plus.dart';

import '../../../service.mocks.dart';
import '../../../unit/presentation/presentation_context.dart';

class _Auth extends AuthNotifier {
  _Auth(PresentationContext context, Ref ref)
    : super(
        MockAuthService(),
        MockApiService(),
        context.service.user.service,
        MockSecureStorageService(),
        MockWidgetService(),
        ref,
      );
}

class _Casting extends CastNotifier {
  _Casting(super.service) {
    state = state.copyWith(isCasting: true);
  }
}

void main() {
  late PresentationContext context;

  setUp(() async {
    PackageInfo.setMockInitialValues(
      appName: 'Immich',
      packageName: 'app',
      version: '1.0.0',
      buildNumber: '1',
      buildSignature: '',
    );
    context = await PresentationContext.create();
    when(() => context.service.serverInfo.getDiskInfo()).thenAnswer((_) async => null);
  });

  tearDown(() async => context.dispose());

  Future<void> pumpBar(
    WidgetTester tester, {
    BackupPhase phase = BackupPhase.done,
    int remainder = 0,
    bool casting = false,
  }) => tester.pumpTestWidget(
    context,
    const CustomScrollView(slivers: [LibraryAppBar()]),
    overrides: [
      localeProvider.overrideWithValue(const Locale('en')),
      authProvider.overrideWith((ref) => _Auth(context, ref)),
      backupPhaseProvider.overrideWithValue(phase),
      backupProvider.overrideWith((ref) {
        final notifier = BackupNotifier(
          MockForegroundUploadService(),
          MockBackgroundUploadService(),
          UploadSpeedManager(),
        );
        notifier.state = notifier.state.copyWith(remainderCount: remainder);
        return notifier;
      }),
      if (casting) castProvider.overrideWith((ref) => _Casting(context.service.cast)),
    ],
  );

  for (final (phase, cloud, mark) in [
    (BackupPhase.off, Icons.cloud_off_outlined, null),
    (BackupPhase.done, Icons.cloud_done_outlined, null),
    (BackupPhase.failed, Icons.cloud_upload_outlined, find.byIcon(Icons.priority_high_rounded)),
    (BackupPhase.uploading, Icons.cloud_upload_outlined, find.text('7')),
    (BackupPhase.waiting, Icons.cloud_upload_outlined, find.text('7')),
  ]) {
    testWidgets('the cloud shows how backup stands when ${phase.name}', (tester) async {
      await pumpBar(tester, phase: phase, remainder: 7);

      expect(find.byIcon(cloud), findsOneWidget);
      expect(find.text('7'), mark == null || phase == .failed ? findsNothing : findsOneWidget);
      if (mark != null) {
        expect(mark, findsOneWidget);
      }
    });
  }

  testWidgets('the cast control shows only while casting', (tester) async {
    final castControl = find.byIcon(Icons.cast_connected_rounded);
    await pumpBar(tester);
    expect(castControl, findsNothing);

    await tester.pumpWidget(const SizedBox());
    await pumpBar(tester, casting: true);
    expect(castControl, findsOneWidget);
  });

  testWidgets('the settings open the profile sheet, which says how backup stands and how much is left', (tester) async {
    await pumpBar(tester, phase: .waiting, remainder: 7);
    await tester.tap(find.byIcon(Icons.settings_outlined));
    await tester.pumpAndSettle();

    final sheet = find.byType(ImmichAppBarDialog);
    final label = BackupPhase.waiting.label(tester.element(sheet));
    expect(
      find.descendant(of: sheet, matching: find.textContaining(RegExp('^${RegExp.escape(label)}.*7'))),
      findsOneWidget,
    );
  });
}
