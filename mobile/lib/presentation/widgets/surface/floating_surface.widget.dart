import 'dart:ui';

import 'package:flutter/material.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_grain.widget.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';

/// The translucent, outlined, faintly grained surface of whatever floats over a page: fully rounded ends, or a
/// circle.
class FloatingSurface extends StatelessWidget {
  final bool circular;
  final Widget child;

  const FloatingSurface({super.key, this.circular = false, required this.child});

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final outline = BorderSide(
      color: colorScheme.outlineVariant.withValues(alpha: kFloatingSurfaceBorderOpacity),
      width: kFloatingSurfaceBorderWidth,
    );

    return Material(
      color: colorScheme.surfaceContainer.withValues(alpha: kFloatingSurfaceOpacity),
      shape: circular ? CircleBorder(side: outline) : StadiumBorder(side: outline),
      clipBehavior: Clip.antiAlias,
      child: Stack(
        fit: StackFit.passthrough,
        children: [
          Positioned.fill(
            child: BackdropFilter(
              filter: ImageFilter.blur(sigmaX: kFloatingSurfaceBlurSigma, sigmaY: kFloatingSurfaceBlurSigma),
              child: const SizedBox.expand(),
            ),
          ),
          const Positioned.fill(child: SurfaceGrain()),
          child,
        ],
      ),
    );
  }
}
