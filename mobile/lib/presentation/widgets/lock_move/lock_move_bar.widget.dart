import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/providers/lock_move.provider.dart';

/// How high the bar is below the status bar.
const double kLockMoveBarHeight = 44;

/// Shows a running move to the locked folder in a bar above [child], the whole app, which keeps the rest of the screen.
class LockMoveBarHost extends ConsumerWidget {
  final Widget child;

  const LockMoveBarHost({super.key, required this.child});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final isMoving = ref.watch(lockMoveProvider.select((progress) => progress != null));
    final media = MediaQuery.of(context);
    final barHeight = media.padding.top + kLockMoveBarHeight;

    return Column(
      crossAxisAlignment: .stretch,
      children: [
        if (isMoving) SizedBox(height: barHeight, child: const _LockMoveBar()),
        Expanded(
          // Keeps the app's state when the bar comes and goes.
          key: const ValueKey('app'),
          child: MediaQuery(
            data: isMoving
                ? media
                      .removePadding(removeTop: true)
                      .copyWith(size: Size(media.size.width, media.size.height - barHeight))
                : media,
            child: child,
          ),
        ),
      ],
    );
  }
}

class _LockMoveBar extends ConsumerWidget {
  const _LockMoveBar();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final progress = ref.watch(lockMoveProvider);
    if (progress == null) {
      return const SizedBox.shrink();
    }
    final theme = Theme.of(context);
    final isUploading = progress.phase == .uploading;

    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: theme.brightness == .dark ? .light : .dark,
      child: Material(
        color: theme.colorScheme.surfaceContainer,
        child: SafeArea(
          bottom: false,
          child: Column(
            children: [
              Expanded(
                child: Padding(
                  padding: const .only(left: 16, right: 4),
                  child: Row(
                    children: [
                      Icon(Icons.lock_rounded, size: 18, color: theme.colorScheme.primary),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Text(progress.text, maxLines: 1, overflow: .ellipsis, style: theme.textTheme.labelLarge),
                      ),
                      TextButton(
                        onPressed: isUploading ? ref.read(lockMoveProvider.notifier).cancel : null,
                        child: Text(context.t.cancel),
                      ),
                    ],
                  ),
                ),
              ),
              LinearProgressIndicator(
                minHeight: 2,
                value: isUploading && progress.total > 0 ? progress.done / progress.total : null,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
