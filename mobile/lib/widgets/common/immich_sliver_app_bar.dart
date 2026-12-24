import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/widgets/surface/floating_surface.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';
import 'package:immich_mobile/providers/cast.provider.dart';
import 'package:immich_mobile/providers/infrastructure/readonly_mode.provider.dart';
import 'package:immich_mobile/providers/timeline/multiselect.provider.dart';
import 'package:immich_mobile/widgets/asset_viewer/cast_dialog.dart';
import 'package:immich_mobile/widgets/common/app_bar_dialog/app_bar_dialog.dart';

const double _kToolbarHeight = 52;
const double _kDiscSize = 44;

enum _Control { cast, settings }

// Read-only mode closes the Library page, where the settings otherwise are.
_Control? _watchControl(WidgetRef ref) {
  if (ref.watch(readonlyModeProvider)) {
    return .settings;
  }
  return ref.watch(castProvider.select((cast) => cast.isCasting)) ? .cast : null;
}

double _toolbarHeight(_Control? control) => control == null ? 0 : _kToolbarHeight;

/// The top of a timeline: empty, but for the cast control while casting and the settings in read-only mode.
class ImmichSliverAppBar extends ConsumerWidget {
  const ImmichSliverAppBar({super.key});

  /// The room to allow for [appBar] below the status bar: none for this bar while it has no control to show, or the
  /// stock height of any other.
  static double watchToolbarHeight(WidgetRef ref, Widget? appBar) =>
      appBar is ImmichSliverAppBar ? _toolbarHeight(_watchControl(ref)) : kToolbarHeight;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final control = _watchControl(ref);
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
          toolbarHeight: _toolbarHeight(control),
          floating: true,
          // Lets touches beside the control through to what is under the bar.
          forceMaterialTransparency: true,
          automaticallyImplyLeading: false,
          actionsPadding: const EdgeInsets.only(right: kFloatingSurfaceMargin),
          actions: [
            switch (control) {
              .cast => _Disc(
                icon: Icons.cast_connected_rounded,
                label: context.t.cast,
                onTap: () => showDialog(context: context, builder: (context) => const CastDialog()),
              ),
              .settings => _Disc(
                icon: Icons.settings_outlined,
                label: context.t.settings,
                onTap: () => showImmichAppBarDialog(context),
              ),
              null => const SizedBox.shrink(),
            },
          ],
        ),
      ),
    );
  }
}

class _Disc extends StatelessWidget {
  final IconData icon;
  final String label;
  final VoidCallback onTap;

  const _Disc({required this.icon, required this.label, required this.onTap});

  @override
  Widget build(BuildContext context) => SizedBox.square(
    dimension: _kDiscSize,
    child: FloatingSurface(
      circular: true,
      child: InkWell(
        customBorder: const CircleBorder(),
        onTap: onTap,
        child: Center(child: Icon(icon, semanticLabel: label)),
      ),
    ),
  );
}
