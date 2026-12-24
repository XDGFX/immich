import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/presentation/widgets/backup/backup_badge.widget.dart';
import 'package:immich_mobile/providers/backup/backup.provider.dart';
import 'package:immich_mobile/providers/backup/backup_phase.provider.dart';
import 'package:immich_mobile/providers/infrastructure/readonly_mode.provider.dart';
import 'package:immich_mobile/utils/upload_speed_calculator.dart';

import '../../../service.mocks.dart';
import '../../../unit/presentation/presentation_context.dart';

class _ReadonlyMode extends ReadOnlyModeNotifier {
  final bool isOn;

  _ReadonlyMode(this.isOn);

  @override
  bool build() => isOn;
}

void main() {
  late PresentationContext context;

  setUp(() async => context = await PresentationContext.create());

  tearDown(() async => context.dispose());

  Future<void> pumpBadge(WidgetTester tester, {required BackupPhase phase, int remainder = 7, bool readonly = false}) =>
      tester.pumpTestWidget(
        context,
        const BackupBadge(child: SizedBox.square(dimension: 24)),
        overrides: [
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
        ],
      );

  bool isMarked(WidgetTester tester) => tester.widget<Badge>(find.byType(Badge)).isLabelVisible;

  testWidgets('marks backup being off, as the Library tab has no cloud to show it', (tester) async {
    await pumpBadge(tester, phase: .off);

    expect(find.byIcon(Icons.close_rounded), findsOneWidget);
  });

  testWidgets('has no mark once everything is backed up, or until the photos are counted', (tester) async {
    await pumpBadge(tester, phase: .done);
    expect(isMarked(tester), isFalse);

    await tester.pumpWidget(const SizedBox());
    await pumpBadge(tester, phase: .waiting, remainder: 0);
    expect(isMarked(tester), isFalse);
  });

  testWidgets('has no mark in read-only mode', (tester) async {
    await pumpBadge(tester, phase: .failed, readonly: true);

    expect(isMarked(tester), isFalse);
  });

  testWidgets('caps the number left', (tester) async {
    await pumpBadge(tester, phase: .waiting, remainder: 100);

    expect(find.text('99+'), findsOneWidget);
  });
}
