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

    final ShapeBorder shape = circular ? CircleBorder(side: outline) : StadiumBorder(side: outline);

    return ClipPath(
      clipper: ShapeBorderClipper(shape: shape),
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: kFloatingSurfaceBlurSigma, sigmaY: kFloatingSurfaceBlurSigma),
        child: Material(
          color: colorScheme.surfaceContainer.withValues(alpha: kFloatingSurfaceOpacity),
          shape: shape,
          clipBehavior: Clip.antiAlias,
          child: Stack(
            fit: StackFit.passthrough,
            children: [
              const Positioned.fill(child: SurfaceGrain()),
              child,
            ],
          ),
        ),
      ),
    );
  }
}
