import 'package:flutter/material.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/extensions/theme_extensions.dart';
import 'package:immich_mobile/presentation/widgets/surface/focus_edge.widget.dart';

const Radius _kFieldRadius = Radius.circular(25);

class SearchField extends StatelessWidget {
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
    this.outlined = true,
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

  /// Whether the field draws its own outline and focused edge, which a field inside a surface that has them leaves out
  final bool outlined;

  @override
  Widget build(BuildContext context) {
    final restingBorder = outlined
        ? OutlineInputBorder(
            borderRadius: const BorderRadius.all(_kFieldRadius),
            borderSide: BorderSide(color: context.colorScheme.surfaceContainer),
          )
        : InputBorder.none;
    final dimBorder = outlined
        ? OutlineInputBorder(
            borderRadius: const BorderRadius.all(_kFieldRadius),
            borderSide: BorderSide(color: context.colorScheme.surfaceDim),
          )
        : InputBorder.none;

    final field = TextField(
      controller: controller,
      autofocus: autofocus,
      focusNode: focusNode,
      onChanged: onChanged,
      onTapOutside: onTapOutside ?? (_) => focusNode?.unfocus(),
      onSubmitted: onSubmitted,
      // Without an outline to sit in, text goes to the top unless told otherwise.
      textAlignVertical: TextAlignVertical.center,
      decoration: InputDecoration(
        contentPadding: contentPadding,
        filled: filled,
        fillColor: context.primaryColor.withValues(alpha: 0.1),
        hintStyle: context.textTheme.bodyLarge?.copyWith(color: context.themeData.colorScheme.onSurfaceSecondary),
        border: dimBorder,
        enabledBorder: restingBorder,
        disabledBorder: dimBorder,
        // The focused field keeps its resting outline, and the edge painted over it shows the focus.
        focusedBorder: restingBorder,
        prefixIcon: prefixIcon,
        suffixIcon: suffixIcon,
        hintText: hintText,
      ),
    );

    return outlined ? FocusEdge(radius: _kFieldRadius, child: field) : field;
  }
}
