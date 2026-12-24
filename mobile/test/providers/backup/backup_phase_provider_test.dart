import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/config/app_config.dart';
import 'package:immich_mobile/domain/models/config/backup_config.dart';
import 'package:immich_mobile/providers/backup/backup.provider.dart';
import 'package:immich_mobile/providers/backup/backup_phase.provider.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/services/foreground_upload.service.dart';
import 'package:immich_mobile/utils/upload_speed_calculator.dart';
import 'package:mocktail/mocktail.dart';

import '../../service.mocks.dart';

void main() {
  late MockForegroundUploadService uploads;
  late BackupNotifier notifier;

  setUpAll(() {
    registerFallbackValue(Completer<void>());
    registerFallbackValue(const UploadCallbacks());
  });

  setUp(() {
    uploads = MockForegroundUploadService();
    notifier = BackupNotifier(uploads, MockBackgroundUploadService(), UploadSpeedManager());
  });

  ProviderContainer container({bool enabled = true}) {
    final container = ProviderContainer(
      overrides: [
        backupProvider.overrideWith((_) => notifier),
        appConfigProvider.overrideWithValue(AppConfig(backup: BackupConfig(enabled: enabled))),
      ],
    );
    addTearDown(container.dispose);
    container.listen(backupPhaseProvider, (_, _) {});
    return container;
  }

  void onPhone({required int total, required int remainder, int processing = 0}) {
    when(
      () => uploads.getBackupCounts('user-1'),
    ).thenAnswer((_) async => (total: total, remainder: remainder, processing: processing));
  }

  // Starts a backup run that stays under way, and hands back what it reports through
  Future<UploadCallbacks> startRun() async {
    final started = Completer<UploadCallbacks>();
    when(() => uploads.uploadCandidates(any(), any(), callbacks: any(named: 'callbacks'))).thenAnswer((invocation) {
      started.complete(invocation.namedArguments[#callbacks] as UploadCallbacks);
      return Completer<void>().future;
    });
    unawaited(notifier.startForegroundBackup('user-1'));
    return started.future;
  }

  test('backup switched off says so, whatever else is going on', () async {
    final sut = container(enabled: false);
    notifier.updateError(BackupError.syncFailed);

    expect(sut.read(backupPhaseProvider), BackupPhase.off);
  });

  test('nothing is claimed to be backed up before the photos are counted', () {
    expect(container().read(backupPhaseProvider), BackupPhase.waiting);
  });

  test('everything uploaded is done, and anything left with none uploading is waiting', () async {
    final sut = container();

    onPhone(total: 9, remainder: 0);
    await notifier.getBackupStatus('user-1');
    expect(sut.read(backupPhaseProvider), BackupPhase.done);

    onPhone(total: 9, remainder: 2);
    await notifier.getBackupStatus('user-1');
    expect(sut.read(backupPhaseProvider), BackupPhase.waiting);
  });

  test('a photo on its way shows as uploading until the run is stopped', () async {
    final sut = container();
    onPhone(total: 10, remainder: 2);
    final run = await startRun();
    expect(sut.read(backupPhaseProvider), BackupPhase.waiting);

    run.onProgress!('a', 'a.jpg', 50, 100);
    expect(sut.read(backupPhaseProvider), BackupPhase.uploading);

    notifier.stopForegroundBackup(reason: 'test');
    expect(sut.read(backupPhaseProvider), BackupPhase.waiting);
  });

  test('a photo that fails shows as failed until the next run', () async {
    final sut = container();
    onPhone(total: 10, remainder: 2);
    final run = await startRun();

    run.onError!('a', 'no room');
    expect(sut.read(backupPhaseProvider), BackupPhase.failed);

    await startRun();
    expect(sut.read(backupPhaseProvider), BackupPhase.waiting);
  });

  test('a failed sync shows as failed', () {
    final sut = container();
    notifier.updateError(BackupError.syncFailed);

    expect(sut.read(backupPhaseProvider), BackupPhase.failed);
  });
}
