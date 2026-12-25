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
  final void Function(SearchTerm term) onRemoved;

  const SearchTermChips({super.key, required this.terms, required this.onRemoved});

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
            child: InputChip(
              materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
              avatar: Icon(_iconOf(term), size: 18, color: context.colorScheme.onSecondaryContainer),
              label: Text(toBeginningOfSentenceCase(term.label)),
              labelStyle: context.textTheme.labelLarge?.copyWith(color: context.colorScheme.onSecondaryContainer),
              backgroundColor: context.colorScheme.secondaryContainer,
              shape: context.grained(StadiumBorder(side: BorderSide(color: context.colorScheme.secondaryContainer))),
              deleteIcon: const Icon(Icons.close_rounded, size: 18),
              deleteButtonTooltipMessage: context.t.remove,
              onDeleted: () => onRemoved(term),
            ),
          ),
      ],
    ),
  );
}
