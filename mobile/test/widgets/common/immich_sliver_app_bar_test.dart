import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/presentation/widgets/backup/backup_badge.widget.dart';
import 'package:immich_mobile/presentation/widgets/backup/backup_phase_text.dart';
import 'package:immich_mobile/presentation/widgets/surface/floating_surface.widget.dart';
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
    int remainder = 7,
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
        notifier.state = notifier.state.copyWith(remainderCount: remainder);
        return notifier;
      }),
      readonlyModeProvider.overrideWith(() => _ReadonlyMode(readonly)),
      if (casting) castProvider.overrideWith((ref) => _Casting(context.service.cast)),
    ],
    expectSettle: phase != .uploading,
  );

  Finder inBadge(Finder finder) => find.descendant(of: find.byType(BackupBadge), matching: finder);

  final castControl = find.byIcon(Icons.cast_connected_rounded);

  group('the badge on the avatar', () {
    for (final (phase, mark) in [
      (BackupPhase.off, find.byIcon(Icons.close_rounded)),
      (BackupPhase.failed, find.byIcon(Icons.priority_high_rounded)),
      (BackupPhase.uploading, find.byType(CircularProgressIndicator)),
      (BackupPhase.waiting, find.text('7')),
      (BackupPhase.done, find.byIcon(Icons.check_rounded)),
    ]) {
      testWidgets('shows how backup stands when ${phase.name}', (tester) async {
        await pumpBar(tester, phase: phase);

        expect(inBadge(mark), findsOneWidget);
      });
    }

    testWidgets('caps the number waiting', (tester) async {
      await pumpBar(tester, phase: .waiting, remainder: 100);

      expect(inBadge(find.text('99+')), findsOneWidget);
    });

    testWidgets('is blank until the photos are counted', (tester) async {
      await pumpBar(tester, phase: .waiting, remainder: 0);

      expect(inBadge(find.byType(Container)), findsNothing);
    });

    testWidgets('lets a tap on it open the profile sheet', (tester) async {
      await pumpBar(tester);
      await tester.tapAt(tester.getTopLeft(find.byType(BackupBadge)) + const Offset(6, 6));
      await tester.pumpAndSettle();

      expect(find.byType(ImmichAppBarDialog), findsOneWidget);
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

      final avatar = tester.getCenter(find.byType(UserCircleAvatar));
      await tester.tapAt(Offset(100, avatar.dy));

      expect(taps, 1);
    });
  }

  testWidgets('the avatar fills its disc', (tester) async {
    await pumpBar(tester);
    final avatar = find.byType(UserCircleAvatar);
    final disc = find.ancestor(of: avatar, matching: find.byType(FloatingSurface));

    expect(tester.getRect(avatar), tester.getRect(disc));
  });

  testWidgets('the cast control shows only while casting', (tester) async {
    await pumpBar(tester);
    expect(castControl, findsNothing);

    await tester.pumpWidget(const SizedBox());
    await pumpBar(tester, casting: true);
    expect(castControl, findsOneWidget);
  });

  testWidgets('the avatar opens the profile sheet, which says how backup stands and how much is left', (tester) async {
    await pumpBar(tester, phase: .waiting);
    await tester.tap(find.byType(UserCircleAvatar), warnIfMissed: false);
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
    expect(find.byType(BackupBadge), findsNothing);

    await tester.tap(find.byType(UserCircleAvatar), warnIfMissed: false);
    await tester.pumpAndSettle();

    expect(find.byType(ImmichAppBarDialog), findsOneWidget);
    expect(find.byIcon(Icons.backup_outlined), findsNothing);
  });
}
