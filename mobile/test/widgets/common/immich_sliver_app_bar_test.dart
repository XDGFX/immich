import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/presentation/widgets/backup/backup_phase_text.dart';
import 'package:immich_mobile/presentation/widgets/backup/backup_ring.widget.dart';
import 'package:immich_mobile/providers/auth.provider.dart';
import 'package:immich_mobile/providers/backup/backup.provider.dart';
import 'package:immich_mobile/providers/backup/backup_phase.provider.dart';
import 'package:immich_mobile/providers/cast.provider.dart';
import 'package:immich_mobile/providers/infrastructure/readonly_mode.provider.dart';
import 'package:immich_mobile/providers/locale_provider.dart';
import 'package:immich_mobile/utils/upload_speed_calculator.dart';
import 'package:immich_mobile/widgets/common/app_bar_dialog/app_bar_dialog.dart';
import 'package:immich_mobile/widgets/common/immich_sliver_app_bar.dart';
import 'package:immich_mobile/widgets/common/user_circle_avatar.dart';
import 'package:mocktail/mocktail.dart';
import 'package:package_info_plus/package_info_plus.dart';

import '../../service.mocks.dart';
import '../../unit/presentation/presentation_context.dart';

class _ReadonlyMode extends ReadOnlyModeNotifier {
  final bool isOn;

  _ReadonlyMode(this.isOn);

  @override
  bool build() => isOn;
}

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
  const quarterThrough = BackupRun(total: 4, finished: {'a'});

  late PresentationContext context;
  late int taps;

  setUp(() async {
    taps = 0;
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
    BackupRun? run,
    bool readonly = false,
    bool casting = false,
    bool pinned = false,
  }) => tester.pumpTestWidget(
    context,
    CustomScrollView(
      slivers: [
        ImmichSliverAppBar(pinned: pinned),
        SliverToBoxAdapter(
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => taps++,
            child: const SizedBox(height: 5000),
          ),
        ),
      ],
    ),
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
        notifier.state = notifier.state.copyWith(remainderCount: 7, run: run);
        return notifier;
      }),
      readonlyModeProvider.overrideWith(() => _ReadonlyMode(readonly)),
      if (casting) castProvider.overrideWith((ref) => _Casting(context.service.cast)),
    ],
  );

  CircularProgressIndicator? ring(WidgetTester tester) => tester
      .widgetList<CircularProgressIndicator>(
        find.descendant(of: find.byType(BackupRing), matching: find.byType(CircularProgressIndicator)),
      )
      .firstOrNull;

  final castControl = find.byIcon(Icons.cast_connected_rounded);

  group('the ring round the avatar', () {
    for (final (phase, run, filled) in [
      (BackupPhase.done, null, 1.0),
      (BackupPhase.uploading, quarterThrough, 0.25),
      (BackupPhase.failed, quarterThrough, 0.25),
      (BackupPhase.failed, null, 1.0),
      (BackupPhase.waiting, null, 0.0),
    ]) {
      testWidgets('is $filled full when backup is ${phase.name} with ${run ?? 'no run'}', (tester) async {
        await pumpBar(tester, phase: phase, run: run);

        expect(ring(tester)!.value, filled);
      });
    }

    testWidgets('is in the error colour only after a failure', (tester) async {
      await pumpBar(tester, phase: .failed);
      final error = Theme.of(tester.element(find.byType(BackupRing))).colorScheme.error;
      expect(ring(tester)!.color, error);

      await tester.pumpWidget(const SizedBox());
      await pumpBar(tester, phase: .done);
      expect(ring(tester)!.color, isNot(error));
    });

    testWidgets('is absent with backup off', (tester) async {
      await pumpBar(tester, phase: .off);

      expect(find.byType(UserCircleAvatar), findsOneWidget);
      expect(ring(tester), isNull);
    });
  });

  for (final pinned in [false, true]) {
    testWidgets('what is under the bar takes touches beside the avatar, pinned: $pinned', (tester) async {
      await pumpBar(tester, pinned: pinned);
      final scrollable = find.byType(CustomScrollView);
      await tester.drag(scrollable, const Offset(0, -1000));
      await tester.pumpAndSettle();
      await tester.timedDrag(scrollable, const Offset(0, 300), Durations.medium2);
      await tester.pumpAndSettle();

      final avatar = tester.getCenter(find.byType(BackupRing));
      await tester.tapAt(Offset(100, avatar.dy));

      expect(taps, 1);
    });
  }

  testWidgets('the cast control shows only while casting', (tester) async {
    await pumpBar(tester);
    expect(castControl, findsNothing);

    await tester.pumpWidget(const SizedBox());
    await pumpBar(tester, casting: true);
    expect(castControl, findsOneWidget);
  });

  testWidgets('the avatar opens the profile sheet, which says how backup stands and how much is left', (tester) async {
    await pumpBar(tester, phase: .waiting);
    await tester.tap(find.byType(BackupRing));
    await tester.pumpAndSettle();

    final sheet = find.byType(ImmichAppBarDialog);
    final label = BackupPhase.waiting.label(tester.element(sheet));
    expect(
      find.descendant(of: sheet, matching: find.textContaining(RegExp('^${RegExp.escape(label)}.*7'))),
      findsOneWidget,
    );
  });

  testWidgets('read-only mode hides backup, on the avatar and in the profile sheet', (tester) async {
    await pumpBar(tester, readonly: true);
    expect(find.byType(BackupRing), findsNothing);

    await tester.tap(find.byType(UserCircleAvatar), warnIfMissed: false);
    await tester.pumpAndSettle();

    expect(find.byType(ImmichAppBarDialog), findsOneWidget);
    expect(find.byIcon(Icons.backup_outlined), findsNothing);
  });
}
