import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/widgets/backup/backup_phase_text.dart';
import 'package:immich_mobile/providers/backup/backup.provider.dart';
import 'package:immich_mobile/providers/backup/backup_phase.provider.dart';

const double _kIconSize = 12;
const double _kSpinnerSize = 10;
const int _kHighestCount = 99;

/// Where backup stands, for the corner of the avatar: a tick, a spinner, a warning, a cross with backup off, or how
/// many photos are waiting.
class BackupBadge extends ConsumerWidget {
  static const double size = 18;

  const BackupBadge({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final phase = ref.watch(backupPhaseProvider);
    final remainder = ref.watch(backupProvider.select((state) => state.remainderCount));
    if (phase == .waiting && remainder <= 0) {
      return const SizedBox.shrink();
    }

    final colors = context.colorScheme;
    final failed = phase == .failed;
    final foreground = failed ? colors.onError : colors.onSurface;

    return Semantics(
      label: '${context.t.backup}: ${phase.label(context)}',
      child: Container(
        height: size,
        constraints: const BoxConstraints(minWidth: size),
        padding: phase == .waiting ? const EdgeInsets.symmetric(horizontal: 4) : null,
        decoration: ShapeDecoration(
          color: failed ? colors.error : colors.surfaceContainer,
          shape: StadiumBorder(side: BorderSide(color: colors.outline.withValues(alpha: .3))),
        ),
        child: Center(
          widthFactor: 1,
          child: switch (phase) {
            .off => Icon(Icons.close_rounded, size: _kIconSize, color: foreground),
            .failed => Icon(Icons.priority_high_rounded, size: _kIconSize, color: foreground),
            .done => Icon(Icons.check_rounded, size: _kIconSize, color: foreground),
            .waiting => Text(
              remainder > _kHighestCount ? '$_kHighestCount+' : '$remainder',
              textScaler: TextScaler.noScaling,
              style: TextStyle(fontSize: 10, height: 1, fontWeight: FontWeight.w600, color: foreground),
            ),
            // On its own layer, so that turning does not redraw the photos behind it.
            .uploading => RepaintBoundary(
              child: SizedBox.square(
                dimension: _kSpinnerSize,
                child: CircularProgressIndicator(strokeWidth: 2, color: context.primaryColor),
              ),
            ),
          },
        ),
      ),
    );
  }
}
