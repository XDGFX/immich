import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/widgets/backup/backup_phase_text.dart';
import 'package:immich_mobile/providers/backup/backup.provider.dart';
import 'package:immich_mobile/providers/backup/backup_phase.provider.dart';
import 'package:immich_mobile/providers/infrastructure/readonly_mode.provider.dart';

const double _kIconSize = 12;
const int _kHighestCount = 99;

/// Marks [child] while backup wants attention: with how many photos are left, a warning if it failed, or a cross if
/// it is off. There is no mark once everything is backed up.
class BackupBadge extends ConsumerWidget {
  final Widget child;

  const BackupBadge({super.key, required this.child});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final phase = ref.watch(backupPhaseProvider);
    final remainder = ref.watch(backupProvider.select((state) => state.remainderCount));
    final isReadonlyModeEnabled = ref.watch(readonlyModeProvider);
    final colors = context.colorScheme;

    final (background, foreground) = switch (phase) {
      .failed => (colors.error, colors.onError),
      .off => (colors.surfaceContainerHighest, colors.onSurface),
      .uploading || .waiting || .done => (colors.primary, colors.onPrimary),
    };
    final Widget? mark = switch (phase) {
      .off => Icon(Icons.close_rounded, size: _kIconSize, color: foreground),
      .failed => Icon(Icons.priority_high_rounded, size: _kIconSize, color: foreground),
      .uploading || .waiting when remainder > 0 => Text(
        remainder > _kHighestCount ? '$_kHighestCount+' : '$remainder',
        textScaler: TextScaler.noScaling,
      ),
      .uploading || .waiting || .done => null,
    };

    return Badge(
      isLabelVisible: mark != null && !isReadonlyModeEnabled,
      backgroundColor: background,
      textColor: foreground,
      label: Semantics(label: '${context.t.backup}: ${phase.label(context)}', child: mark),
      child: child,
    );
  }
}
