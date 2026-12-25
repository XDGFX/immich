import 'package:flutter/material.dart';
import 'package:immich_mobile/domain/models/search_term.model.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/widgets/surface/grained_border.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';
import 'package:intl/intl.dart';

/// What was understood in the typed text, each to be tapped away if it was meant as words.
class SearchTermChips extends StatelessWidget {
  final List<SearchTerm> terms;

  /// Those of [terms] that no photo matches.
  final Set<SearchTerm> unmatched;
  final void Function(SearchTerm term) onRemoved;

  const SearchTermChips({super.key, required this.terms, this.unmatched = const {}, required this.onRemoved});

  static IconData _iconOf(SearchTerm term) => switch (term) {
    PlaceTerm() => Icons.location_on_outlined,
    PersonTerm() => Icons.people_alt_outlined,
    DateTerm() => Icons.date_range_outlined,
    FavouriteTerm() => Icons.favorite_outline_rounded,
    MediaTerm(isVideo: true) => Icons.videocam_outlined,
    MediaTerm() => Icons.photo_outlined,
  };

  @override
  Widget build(BuildContext context) => SizedBox(
    height: 36,
    child: ListView(
      scrollDirection: Axis.horizontal,
      padding: const EdgeInsets.symmetric(horizontal: kFloatingSurfaceMargin),
      children: [
        for (final term in terms)
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: _chip(context, term, isUnmatched: unmatched.contains(term)),
          ),
      ],
    ),
  );

  Widget _chip(BuildContext context, SearchTerm term, {required bool isUnmatched}) {
    final colors = context.colorScheme;
    final color = isUnmatched ? colors.onSurfaceVariant : colors.onSecondaryContainer;
    final chip = InputChip(
      materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
      avatar: Icon(_iconOf(term), size: 18, color: color),
      label: Text(toBeginningOfSentenceCase(term.label)),
      labelStyle: context.textTheme.labelLarge?.copyWith(
        color: color,
        decoration: isUnmatched ? TextDecoration.lineThrough : null,
      ),
      backgroundColor: isUnmatched ? colors.surface : colors.secondaryContainer,
      shape: context.grained(
        StadiumBorder(side: BorderSide(color: isUnmatched ? colors.outlineVariant : colors.secondaryContainer)),
      ),
      deleteIcon: const Icon(Icons.close_rounded, size: 18),
      deleteButtonTooltipMessage: context.t.remove,
      onDeleted: () => onRemoved(term),
    );
    // An InputChip shows its own tooltip only when it can be tapped.
    return isUnmatched ? Tooltip(message: context.t.search_term_no_match, child: chip) : chip;
  }
}
