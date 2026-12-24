import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/models/server_info/server_info.model.dart';
import 'package:immich_mobile/presentation/widgets/backup/backup_badge.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/floating_surface.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';
import 'package:immich_mobile/providers/cast.provider.dart';
import 'package:immich_mobile/providers/infrastructure/readonly_mode.provider.dart';
import 'package:immich_mobile/providers/server_info.provider.dart';
import 'package:immich_mobile/providers/timeline/multiselect.provider.dart';
import 'package:immich_mobile/providers/user.provider.dart';
import 'package:immich_mobile/widgets/asset_viewer/cast_dialog.dart';
import 'package:immich_mobile/widgets/common/app_bar_dialog/app_bar_dialog.dart';
import 'package:immich_mobile/widgets/common/user_circle_avatar.dart';

const double _kToolbarHeight = 52;
// How much of the page's colour a pinned bar lays over the status bar, fading to nothing at the bar's foot.
const double _kPinnedScrimOpacity = 0.9;
const double _kDiscSize = 44;
const double _kAvatarSize = 32;
const double _kDiscGap = 8;
// How far a badge sits out from the corner of the avatar's disc.
const double _kBadgeOverhang = 3;

/// The avatar, and the cast control while casting, floating over the top right of a page.
class ImmichSliverAppBar extends ConsumerWidget {
  /// Whether it stays put, rather than leaving as the page scrolls down and returning as it scrolls up.
  final bool pinned;

  const ImmichSliverAppBar({super.key, this.pinned = false});

  /// The toolbar height to allow for [appBar]: this bar's own, or the stock height of any other.
  static double toolbarHeightOf(Widget? appBar) => appBar is ImmichSliverAppBar ? _kToolbarHeight : kToolbarHeight;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final isCasting = ref.watch(castProvider.select((c) => c.isCasting));
    final isReadonlyModeEnabled = ref.watch(readonlyModeProvider);
    final isMultiSelectEnabled = ref.watch(multiSelectProvider.select((s) => s.isEnabled));

    return SliverIgnorePointer(
      ignoring: isMultiSelectEnabled,
      sliver: SliverAnimatedOpacity(
        duration: Durations.medium1,
        opacity: isMultiSelectEnabled ? 0 : 1,
        sliver: SliverAppBar(
          // Clear, but still the page's colour, which is what picks dark or light status bar icons.
          backgroundColor: context.colorScheme.surface.withValues(alpha: 0),
          surfaceTintColor: Colors.transparent,
          elevation: 0,
          scrolledUnderElevation: 0,
          toolbarHeight: _kToolbarHeight,
          floating: !pinned,
          pinned: pinned,
          // Lets touches beside the avatar through to what is under the bar.
          forceMaterialTransparency: true,
          flexibleSpace: pinned ? _PinnedScrim(statusBarInset: MediaQuery.paddingOf(context).top) : null,
          automaticallyImplyLeading: false,
          actionsPadding: const EdgeInsets.only(right: kFloatingSurfaceMargin),
          actions: [
            if (isCasting && !isReadonlyModeEnabled) ...[const _CastDisc(), const SizedBox(width: _kDiscGap)],
            const _ProfileDisc(),
          ],
        ),
      ),
    );
  }
}

/// Keeps the status bar readable over what scrolls under a pinned bar
class _PinnedScrim extends StatelessWidget {
  final double statusBarInset;

  const _PinnedScrim({required this.statusBarInset});

  @override
  Widget build(BuildContext context) {
    final page = context.colorScheme.surface;

    return IgnorePointer(
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            stops: [0, statusBarInset / (statusBarInset + _kToolbarHeight), 1],
            colors: [
              page.withValues(alpha: _kPinnedScrimOpacity),
              page.withValues(alpha: _kPinnedScrimOpacity),
              page.withValues(alpha: 0),
            ],
          ),
        ),
        child: const SizedBox.expand(),
      ),
    );
  }
}

class _Disc extends StatelessWidget {
  final VoidCallback onTap;
  final VoidCallback? onLongPress;
  final Widget child;

  const _Disc({required this.onTap, this.onLongPress, required this.child});

  @override
  Widget build(BuildContext context) => SizedBox.square(
    dimension: _kDiscSize,
    child: FloatingSurface(
      circular: true,
      child: InkWell(
        customBorder: const CircleBorder(),
        onTap: onTap,
        onLongPress: onLongPress,
        child: Center(child: child),
      ),
    ),
  );
}

class _CastDisc extends StatelessWidget {
  const _CastDisc();

  @override
  Widget build(BuildContext context) => _Disc(
    onTap: () => showDialog(context: context, builder: (context) => const CastDialog()),
    child: const Icon(Icons.cast_connected_rounded),
  );
}

class _ProfileDisc extends ConsumerWidget {
  const _ProfileDisc();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final user = ref.watch(currentUserProvider);
    final isReadonlyModeEnabled = ref.watch(readonlyModeProvider);
    final bool versionWarningPresent = ref.watch(versionWarningPresentProvider(user));
    final versionStatus = ref.watch(serverInfoProvider.select((state) => state.versionStatus));

    // TODO: remove this when update Flutter version newer than 3.35.7
    final isIpad = defaultTargetPlatform == TargetPlatform.iOS && !context.isMobile;

    void toggleReadonlyMode() {
      ref.read(readonlyModeProvider.notifier).toggleReadonlyMode();

      context.scaffoldMessenger.showSnackBar(
        SnackBar(
          duration: const Duration(seconds: 2),
          content: Text(
            isReadonlyModeEnabled ? context.t.readonly_mode_disabled : context.t.readonly_mode_enabled,
            style: context.textTheme.bodyLarge?.copyWith(color: context.primaryColor),
          ),
        ),
      );
    }

    final avatar = user == null
        ? const Icon(Icons.face_outlined, size: _kAvatarSize)
        : Semantics(
            label: context.t.logged_in_as(user: user.name),
            child: AbsorbPointer(
              child: UserCircleAvatar(size: _kAvatarSize, user: user, hasBorder: true),
            ),
          );

    return Stack(
      clipBehavior: Clip.none,
      children: [
        _Disc(
          onTap: () => showDialog(
            context: context,
            useRootNavigator: false,
            barrierDismissible: !isIpad,
            builder: (ctx) => const ImmichAppBarDialog(),
          ),
          onLongPress: toggleReadonlyMode,
          child: avatar,
        ),
        if (versionWarningPresent)
          Positioned(
            top: -_kBadgeOverhang,
            right: -_kBadgeOverhang,
            child: IgnorePointer(child: _VersionWarning(isError: versionStatus == VersionStatus.error)),
          ),
        if (!isReadonlyModeEnabled)
          const Positioned(
            right: -_kBadgeOverhang,
            bottom: -_kBadgeOverhang,
            child: IgnorePointer(child: BackupBadge()),
          ),
      ],
    );
  }
}

class _VersionWarning extends StatelessWidget {
  static const double _size = 15;

  final bool isError;

  const _VersionWarning({required this.isError});

  @override
  Widget build(BuildContext context) => Container(
    width: _size,
    height: _size,
    decoration: BoxDecoration(
      color: context.colorScheme.surfaceContainer,
      border: Border.all(color: context.colorScheme.outline.withValues(alpha: .3)),
      shape: BoxShape.circle,
    ),
    child: Icon(
      Icons.info,
      color: isError ? context.colorScheme.error : context.primaryColor,
      size: _size - 2,
      semanticLabel: context.t.new_version_available,
    ),
  );
}
