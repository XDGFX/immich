import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/providers/backup/backup.provider.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';

/// Where backup stands, for the ring round the avatar and the backup row in the profile sheet.
enum BackupPhase {
  off,
  failed,
  uploading,

  /// Photos are left to upload, or are not counted yet, and no run is under way.
  waiting,
  done,
}

final backupPhaseProvider = Provider.autoDispose<BackupPhase>((ref) {
  if (!ref.watch(appConfigProvider.select((config) => config.backup.enabled))) {
    return .off;
  }

  return ref.watch(
    backupProvider.select((state) {
      if (state.error != BackupError.none || state.errorCount > 0) {
        return .failed;
      }
      if (state.runProgress != null) {
        return .uploading;
      }
      return state.totalCount > 0 && state.remainderCount <= 0 ? .done : .waiting;
    }),
  );
});
