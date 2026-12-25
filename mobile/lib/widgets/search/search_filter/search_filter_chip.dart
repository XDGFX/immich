import 'package:flutter/material.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/presentation/widgets/surface/grained_border.dart';

class SearchFilterChip extends StatelessWidget {
  final String label;
  final Function() onTap;
  final Widget? currentFilter;
  final IconData icon;

  const SearchFilterChip({super.key, required this.label, required this.onTap, required this.icon, this.currentFilter});

  @override
  Widget build(BuildContext context) {
    if (currentFilter != null) {
      return GestureDetector(
        onTap: onTap,
        child: Card(
          margin: const EdgeInsetsDirectional.only(end: 8),
          elevation: 0,
          color: context.colorScheme.secondaryContainer,
          shape: context.grained(StadiumBorder(side: BorderSide(color: context.colorScheme.secondaryContainer))),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 2.0, horizontal: 14.0),
            child: Row(children: [Icon(icon, size: 18), const SizedBox(width: 4.0), currentFilter!]),
          ),
        ),
      );
    }
    return GestureDetector(
      onTap: onTap,
      child: Card(
        margin: const EdgeInsetsDirectional.only(end: 8),
        elevation: 0,
        shape: context.grained(StadiumBorder(side: BorderSide(color: context.colorScheme.outline.withAlpha(15)))),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 2.0, horizontal: 14.0),
          child: Row(
            children: [
              Icon(icon, size: 18),
              const SizedBox(width: 4.0),
              Text(label, style: TextStyle(color: context.colorScheme.onSecondaryContainer)),
            ],
          ),
        ),
      ),
    );
  }
}
