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

  // A backup run that stays under way until `finish` completes
  Future<({UploadCallbacks callbacks, Completer<void> finish})> startRun(int count) async {
    final started = Completer<UploadCallbacks>();
    final finish = Completer<void>();
    when(() => uploads.uploadCandidates(any(), any(), callbacks: any(named: 'callbacks'))).thenAnswer((invocation) {
      final callbacks = invocation.namedArguments[#callbacks] as UploadCallbacks;
      callbacks.onStart!(count);
      started.complete(callbacks);
      return finish.future;
    });
    unawaited(notifier.startForegroundBackup('user-1'));
    return (callbacks: await started.future, finish: finish);
  }

  test('backup switched off says so, whatever else is going on', () async {
    final sut = container(enabled: false);
    notifier.updateError(BackupError.syncFailed);

    expect(sut.read(backupPhaseProvider), BackupPhase.off);
  });

  test('nothing is claimed to be backed up before the photos are counted', () {
    expect(container().read(backupPhaseProvider), BackupPhase.waiting);
  });

  test('everything uploaded is done, and anything left with no run under way is waiting', () async {
    final sut = container();

    onPhone(total: 9, remainder: 0);
    await notifier.getBackupStatus('user-1');
    expect(sut.read(backupPhaseProvider), BackupPhase.done);

    onPhone(total: 9, remainder: 2);
    await notifier.getBackupStatus('user-1');
    expect(sut.read(backupPhaseProvider), BackupPhase.waiting);
  });

  test('progress is of the photos this run set out to upload, not of the whole library', () async {
    final sut = container();
    onPhone(total: 1000, remainder: 5);
    final run = await startRun(4);
    expect(sut.read(backupPhaseProvider), BackupPhase.uploading);
    expect(notifier.state.runProgress, 0);

    run.callbacks.onProgress!('a', 'a.jpg', 50, 100);
    expect(notifier.state.runProgress, 0.125);

    run.callbacks.onProgress!('a', 'a.jpg', 100, 100);
    run.callbacks.onSuccess!('a', 'remote-a');
    expect(notifier.state.runProgress, 0.25);
  });

  test('a run that ends early goes back to waiting', () async {
    final sut = container();
    onPhone(total: 10, remainder: 2);
    final run = await startRun(2);

    run.finish.complete();
    await pumpEventQueue();

    expect(sut.read(backupPhaseProvider), BackupPhase.waiting);
  });

  test('a run the connection allows nothing of is waiting', () async {
    final sut = container();
    onPhone(total: 10, remainder: 2);
    await startRun(0);

    expect(sut.read(backupPhaseProvider), BackupPhase.waiting);
  });

  test('a stopped run cannot end the one that replaced it', () async {
    final sut = container();
    onPhone(total: 10, remainder: 2);
    final first = await startRun(2);
    await startRun(2);

    first.finish.complete();
    await pumpEventQueue();

    expect(sut.read(backupPhaseProvider), BackupPhase.uploading);
  });

  test('a photo that fails shows as failed until the next run', () async {
    final sut = container();
    onPhone(total: 10, remainder: 2);
    final run = await startRun(2);

    run.callbacks.onError!('a', 'no room');
    expect(sut.read(backupPhaseProvider), BackupPhase.failed);
    expect(notifier.state.runProgress, 0.5);

    await startRun(2);
    expect(sut.read(backupPhaseProvider), BackupPhase.uploading);
  });

  test('a failed sync shows as failed', () {
    final sut = container();
    notifier.updateError(BackupError.syncFailed);

    expect(sut.read(backupPhaseProvider), BackupPhase.failed);
  });
}
