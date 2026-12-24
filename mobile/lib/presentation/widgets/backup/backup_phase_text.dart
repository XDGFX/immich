import 'package:flutter/material.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/providers/backup/backup_phase.provider.dart';

extension BackupPhaseText on BackupPhase {
  String label(BuildContext context) => switch (this) {
    .off => context.t.disabled,
    .failed => context.t.failed,
    .uploading => context.t.uploading,
    .waiting => context.t.waiting,
    .done => context.t.done,
  };
}
