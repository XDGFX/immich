import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/providers/backup/backup.provider.dart';
import 'package:immich_mobile/providers/backup/backup_phase.provider.dart';

const double _kRingWidth = 2.5;
const double _kTrackOpacity = 0.2;
const Duration _kProgressDuration = Duration(milliseconds: 300);

extension BackupPhaseText on BackupPhase {
  String label(BuildContext context) => switch (this) {
    .off => context.t.disabled,
    .failed => context.t.failed,
    .uploading => context.t.uploading,
    .waiting => context.t.waiting,
    .done => context.t.done,
  };
}

/// Where backup stands, as a ring round [child]: filling while photos upload, full once everything is backed up, the
/// bare track while photos wait, full in the error colour after a failure, and no ring with backup off.
class BackupRing extends ConsumerWidget {
  /// The ring's outer diameter.
  final double size;
  final Widget child;

  const BackupRing({super.key, required this.size, required this.child});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final phase = ref.watch(backupPhaseProvider);
    final progress = ref.watch(backupProvider.select((state) => state.runProgress ?? 0));
    final color = phase == .failed ? context.colorScheme.error : context.primaryColor;
    final filled = switch (phase) {
      .uploading => progress,
      .failed || .done => 1.0,
      .off || .waiting => 0.0,
    };

    return SizedBox.square(
      dimension: size,
      child: Stack(
        alignment: Alignment.center,
        children: [
          if (phase != .off)
            Positioned.fill(
              child: TweenAnimationBuilder<double>(
                tween: Tween(end: filled),
                duration: _kProgressDuration,
                builder: (context, value, _) => Theme(
                  // The newer look leaves gaps between the arc and its track.
                  data: context.themeData.copyWith(
                    progressIndicatorTheme: context.themeData.progressIndicatorTheme.copyWith(year2023: true),
                  ),
                  child: CircularProgressIndicator(
                    value: value,
                    strokeWidth: _kRingWidth,
                    strokeAlign: BorderSide.strokeAlignInside,
                    color: color,
                    backgroundColor: color.withValues(alpha: _kTrackOpacity),
                    semanticsLabel: '${context.t.backup}: ${phase.label(context)}',
                  ),
                ),
              ),
            ),
          child,
        ],
      ),
    );
  }
}
