import 'package:flutter/material.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_gradient.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';

/// A fine edge around [child], from the accent at its top left to nearly nothing at its bottom right, shown while
/// anything inside [child] has the focus
class FocusEdge extends StatefulWidget {
  /// The radius of [child]'s corners, or null for a stadium
  final Radius? radius;
  final Widget child;

  const FocusEdge({super.key, this.radius, required this.child});

  @override
  State<FocusEdge> createState() => _FocusEdgeState();
}

class _FocusEdgeState extends State<FocusEdge> {
  bool _hasFocus = false;

  @override
  Widget build(BuildContext context) {
    return Focus(
      canRequestFocus: false,
      skipTraversal: true,
      onFocusChange: (hasFocus) => setState(() => _hasFocus = hasFocus),
      child: TweenAnimationBuilder<double>(
        tween: Tween(end: _hasFocus ? 1 : 0),
        duration: kFocusEdgeFadeDuration,
        curve: Curves.easeOut,
        builder: (context, opacity, child) => CustomPaint(
          foregroundPainter: _FocusEdgePainter(
            radius: widget.radius,
            start: context.colorScheme.primary.withValues(alpha: kFocusEdgeAccentOpacity * opacity),
            end: context.colorScheme.onSurface.withValues(alpha: kFocusEdgeNeutralOpacity * opacity),
          ),
          child: child,
        ),
        child: widget.child,
      ),
    );
  }
}

class _FocusEdgePainter extends CustomPainter {
  final Radius? radius;
  final Color start;
  final Color end;

  const _FocusEdgePainter({required this.radius, required this.start, required this.end});

  @override
  void paint(Canvas canvas, Size size) {
    if (start.a == 0 && end.a == 0) {
      return;
    }

    paintGradientEdge(
      canvas,
      RRect.fromRectAndRadius(Offset.zero & size, radius ?? Radius.circular(size.shortestSide / 2)),
      width: kFocusEdgeWidth,
      start: start,
      end: end,
    );
  }

  @override
  bool? hitTest(Offset position) => false;

  @override
  bool shouldRepaint(_FocusEdgePainter oldDelegate) =>
      oldDelegate.radius != radius || oldDelegate.start != start || oldDelegate.end != end;
}
