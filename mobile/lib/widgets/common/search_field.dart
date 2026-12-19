import 'package:flutter/material.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/extensions/theme_extensions.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_gradient.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';

const Radius _kFieldRadius = Radius.circular(25);

class SearchField extends StatefulWidget {
  const SearchField({
    super.key,
    required this.hintText,
    this.autofocus = false,
    this.controller,
    this.focusNode,
    this.onChanged,
    this.onSubmitted,
    this.onTapOutside,
    this.contentPadding = const EdgeInsets.only(left: 24),
    this.prefixIcon,
    this.suffixIcon,
    this.filled = false,
  });

  final FocusNode? focusNode;
  final void Function(String)? onChanged;
  final void Function(String)? onSubmitted;
  final void Function(PointerDownEvent)? onTapOutside;
  final TextEditingController? controller;
  final String hintText;
  final EdgeInsetsGeometry contentPadding;
  final Widget? prefixIcon;
  final Widget? suffixIcon;
  final bool autofocus;
  final bool filled;

  @override
  State<SearchField> createState() => _SearchFieldState();
}

class _SearchFieldState extends State<SearchField> {
  bool _hasFocus = false;

  @override
  Widget build(BuildContext context) {
    final restingBorder = OutlineInputBorder(
      borderRadius: const BorderRadius.all(_kFieldRadius),
      borderSide: BorderSide(color: context.colorScheme.surfaceContainer),
    );

    final field = TextField(
      controller: widget.controller,
      autofocus: widget.autofocus,
      focusNode: widget.focusNode,
      onChanged: widget.onChanged,
      onTapOutside: widget.onTapOutside ?? (_) => widget.focusNode?.unfocus(),
      onSubmitted: widget.onSubmitted,
      decoration: InputDecoration(
        contentPadding: widget.contentPadding,
        filled: widget.filled,
        fillColor: context.primaryColor.withValues(alpha: 0.1),
        hintStyle: context.textTheme.bodyLarge?.copyWith(color: context.themeData.colorScheme.onSurfaceSecondary),
        border: OutlineInputBorder(
          borderRadius: const BorderRadius.all(_kFieldRadius),
          borderSide: BorderSide(color: context.colorScheme.surfaceDim),
        ),
        enabledBorder: restingBorder,
        disabledBorder: OutlineInputBorder(
          borderRadius: const BorderRadius.all(_kFieldRadius),
          borderSide: BorderSide(color: context.colorScheme.surfaceDim),
        ),
        // The focused field keeps its resting outline, and the edge painted over it shows the focus.
        focusedBorder: restingBorder,
        prefixIcon: widget.prefixIcon,
        suffixIcon: widget.suffixIcon,
        hintText: widget.hintText,
      ),
    );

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
            start: context.colorScheme.primary.withValues(alpha: kFocusEdgeAccentOpacity * opacity),
            end: context.colorScheme.onSurface.withValues(alpha: kFocusEdgeNeutralOpacity * opacity),
          ),
          child: child,
        ),
        child: field,
      ),
    );
  }
}

/// A fine edge around the field that runs from the accent at its top left to nearly nothing at its bottom right
class _FocusEdgePainter extends CustomPainter {
  final Color start;
  final Color end;

  const _FocusEdgePainter({required this.start, required this.end});

  @override
  void paint(Canvas canvas, Size size) {
    if (start.a == 0 && end.a == 0) {
      return;
    }

    paintGradientEdge(
      canvas,
      RRect.fromRectAndRadius(Offset.zero & size, _kFieldRadius),
      width: kFocusEdgeWidth,
      start: start,
      end: end,
    );
  }

  @override
  bool? hitTest(Offset position) => false;

  @override
  bool shouldRepaint(_FocusEdgePainter oldDelegate) => oldDelegate.start != start || oldDelegate.end != end;
}
