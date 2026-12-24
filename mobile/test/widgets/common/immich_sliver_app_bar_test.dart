import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/providers/auth.provider.dart';
import 'package:immich_mobile/providers/backup/backup.provider.dart';
import 'package:immich_mobile/providers/cast.provider.dart';
import 'package:immich_mobile/providers/infrastructure/readonly_mode.provider.dart';
import 'package:immich_mobile/providers/locale_provider.dart';
import 'package:immich_mobile/utils/upload_speed_calculator.dart';
import 'package:immich_mobile/widgets/common/app_bar_dialog/app_bar_dialog.dart';
import 'package:immich_mobile/widgets/common/immich_sliver_app_bar.dart';
import 'package:mocktail/mocktail.dart';
import 'package:package_info_plus/package_info_plus.dart';

import '../../service.mocks.dart';
import '../../unit/presentation/presentation_context.dart';

const _page = Key('page');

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

  Future<void> pumpBar(WidgetTester tester, {bool readonly = false, bool casting = false}) => tester.pumpTestWidget(
    context,
    CustomScrollView(
      slivers: [
        const ImmichSliverAppBar(),
        SliverToBoxAdapter(
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => taps++,
            child: const SizedBox(key: _page, height: 5000),
          ),
        ),
      ],
    ),
    overrides: [
      localeProvider.overrideWithValue(const Locale('en')),
      authProvider.overrideWith((ref) => _Auth(context, ref)),
      backupProvider.overrideWith(
        (ref) => BackupNotifier(MockForegroundUploadService(), MockBackgroundUploadService(), UploadSpeedManager()),
      ),
      readonlyModeProvider.overrideWith(() => _ReadonlyMode(readonly)),
      if (casting) castProvider.overrideWith((ref) => _Casting(context.service.cast)),
    ],
  );

  final castControl = find.byIcon(Icons.cast_connected_rounded);
  final settings = find.byIcon(Icons.settings_outlined);

  testWidgets('is empty and takes no room below the status bar, until casting', (tester) async {
    await pumpBar(tester);
    expect(castControl, findsNothing);
    expect(settings, findsNothing);
    expect(tester.getTopLeft(find.byKey(_page)).dy, 0);

    await tester.pumpWidget(const SizedBox());
    await pumpBar(tester, casting: true);
    expect(castControl, findsOneWidget);
    expect(tester.getTopLeft(find.byKey(_page)).dy, greaterThanOrEqualTo(tester.getBottomLeft(castControl).dy));
  });

  testWidgets('read-only mode, which closes the Library page, opens the profile sheet from here', (tester) async {
    await pumpBar(tester, readonly: true);
    await tester.tap(settings);
    await tester.pumpAndSettle();

    final sheet = find.byType(ImmichAppBarDialog);
    expect(sheet, findsOneWidget);
    expect(find.descendant(of: sheet, matching: find.byIcon(Icons.backup_outlined)), findsNothing);
  });

  testWidgets('what is under the bar takes touches beside its control', (tester) async {
    await pumpBar(tester, readonly: true);
    final scrollable = find.byType(CustomScrollView);
    await tester.drag(scrollable, const Offset(0, -1000));
    await tester.pumpAndSettle();
    await tester.timedDrag(scrollable, const Offset(0, 300), Durations.medium2);
    await tester.pumpAndSettle();

    await tester.tapAt(Offset(100, tester.getCenter(settings).dy));

    expect(taps, 1);
  });
}
