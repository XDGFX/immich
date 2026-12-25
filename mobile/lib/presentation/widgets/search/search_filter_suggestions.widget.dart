import 'package:collection/collection.dart';
import 'package:flutter/material.dart';
import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/exact_filter.model.dart';
import 'package:immich_mobile/domain/services/exact_filter.service.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/widgets/surface/grained_border.dart';
import 'package:immich_mobile/presentation/widgets/surface/surface_style.dart';
import 'package:immich_mobile/providers/infrastructure/search.provider.dart';
import 'package:intl/intl.dart';

extension ExactFilterLook on ExactFilter {
  IconData get icon => switch (this) {
    PlaceFilter() => Icons.location_on_outlined,
    PersonFilter() => Icons.person_outline_rounded,
    DateFilter() => Icons.date_range_outlined,
    PhotoTypeFilter(type: PhotoType.photo) => Icons.photo_outlined,
    PhotoTypeFilter(type: PhotoType.video) => Icons.videocam_outlined,
    PhotoTypeFilter(type: PhotoType.panorama) => Icons.panorama_horizontal_rounded,
    CameraModeFilter(mode: CameraMode.night) => Icons.nightlight_rounded,
    CameraModeFilter(mode: CameraMode.portrait) => Icons.portrait_rounded,
    CameraModeFilter(mode: CameraMode.longExposure) => Icons.shutter_speed_rounded,
    CameraModeFilter(mode: CameraMode.panorama) => Icons.panorama_horizontal_rounded,
    EditedFilter(isEdited: true) => Icons.tune_rounded,
    EditedFilter() => Icons.edit_off_outlined,
    HeartedFilter(isHearted: true) => Icons.favorite_rounded,
    HeartedFilter() => Icons.heart_broken_outlined,
  };

  String labelIn(BuildContext context) => switch (this) {
    PlaceFilter(:final name) || PersonFilter(:final name) => name,
    DateFilter(:final label) => toBeginningOfSentenceCase(label),
    PhotoTypeFilter(type: PhotoType.photo) => context.t.photos,
    PhotoTypeFilter(type: PhotoType.video) => context.t.videos,
    PhotoTypeFilter(type: PhotoType.panorama) => context.t.search_filter_panoramas,
    CameraModeFilter(mode: CameraMode.night) => context.t.search_filter_night_sight,
    CameraModeFilter(mode: CameraMode.portrait) => context.t.search_filter_portrait,
    CameraModeFilter(mode: CameraMode.longExposure) => context.t.search_filter_long_exposure,
    CameraModeFilter(mode: CameraMode.panorama) => context.t.search_filter_panoramas,
    EditedFilter(isEdited: true) => context.t.search_filter_edited,
    EditedFilter() => context.t.search_filter_not_edited,
    HeartedFilter(isHearted: true) => context.t.search_filter_hearted,
    HeartedFilter() => context.t.search_filter_not_hearted,
  };

  String kindIn(BuildContext context) => switch (this) {
    PlaceFilter(level: PlaceLevel.country) => context.t.country,
    PlaceFilter(level: PlaceLevel.state) => context.t.state,
    PlaceFilter(level: PlaceLevel.region) => context.t.search_filter_region,
    PlaceFilter(level: PlaceLevel.city) => context.t.city,
    PersonFilter() => context.t.person,
    DateFilter() => context.t.date,
    PhotoTypeFilter() => context.t.type,
    CameraModeFilter() => context.t.search_filter_camera_mode,
    EditedFilter() => context.t.search_filter_edited,
    HeartedFilter() => context.t.search_filter_hearted,
  };
}

/// Shown over the page while the search box is being typed in: the filters the text could mean, then the ordinary
/// search for it.
class SearchFilterSuggestions extends HookConsumerWidget {
  final String text;
  final Set<ExactFilter> applied;

  /// Stands for the ordinary search, as beside the search box.
  final IconData searchIcon;
  final void Function(FilterSuggestion suggestion) onTapped;
  final VoidCallback onSearch;
  final VoidCallback onDismissed;

  const SearchFilterSuggestions({
    super.key,
    required this.text,
    required this.applied,
    required this.searchIcon,
    required this.onTapped,
    required this.onSearch,
    required this.onDismissed,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final service = ref.watch(exactFilterServiceProvider);
    final typed = text.trim();
    final suggestions = useFuture(
      useMemoized(
        () => typed.isEmpty ? Future.value(const <FilterSuggestion>[]) : service.suggest(typed, applied: applied),
        [service, typed, applied],
      ),
    ).data;
    // Part of the search box, or touching a suggestion would close them before it counts as a tap.
    return TextFieldTapRegion(
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onDismissed,
        child: Material(
          color: context.colorScheme.surface,
          child: ListView(
            padding: EdgeInsets.only(
              top: MediaQuery.paddingOf(context).top + 8,
              bottom: MediaQuery.viewInsetsOf(context).bottom + 16,
            ),
            children: typed.isEmpty
                ? [NamedFilters(applied: applied, onTapped: onTapped)]
                : [
                    for (final suggestion in suggestions ?? const <FilterSuggestion>[])
                      ListTile(
                        leading: DecoratedBox(
                          decoration: ShapeDecoration(
                            shape: context.grained(const CircleBorder()),
                            color: context.colorScheme.primary,
                          ),
                          child: Padding(
                            padding: const EdgeInsets.all(8),
                            child: Icon(suggestion.filter.icon, size: 20, color: context.colorScheme.onPrimary),
                          ),
                        ),
                        title: Text(suggestion.filter.labelIn(context)),
                        trailing: Text(
                          [
                            suggestion.filter.kindIn(context),
                            if (suggestion.filter case PlaceFilter(:final country?)) country,
                          ].join(' · '),
                          style: context.textTheme.labelMedium?.copyWith(color: context.colorScheme.onSurfaceVariant),
                        ),
                        onTap: () => onTapped(suggestion),
                      ),
                    if (suggestions?.isNotEmpty ?? false) const Divider(indent: 16, endIndent: 16),
                    ListTile(
                      leading: Padding(
                        padding: const EdgeInsets.all(8),
                        child: Icon(searchIcon, size: 20, color: context.colorScheme.onSurfaceVariant),
                      ),
                      title: Text(
                        context.t.search_for_text(text: typed),
                        style: context.textTheme.bodyLarge?.copyWith(color: context.colorScheme.onSurfaceVariant),
                      ),
                      onTap: onSearch,
                    ),
                  ],
          ),
        ),
      ),
    );
  }
}

/// The filters that need no name, a row for each kind.
class NamedFilters extends StatelessWidget {
  final Set<ExactFilter> applied;
  final void Function(FilterSuggestion suggestion) onTapped;

  const NamedFilters({super.key, this.applied = const {}, required this.onTapped});

  @override
  Widget build(BuildContext context) {
    final kinds = ExactFilterService.named.keys
        .whereNot(applied.contains)
        .groupListsBy((filter) => filter.kindIn(context));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final MapEntry(key: kind, value: filters) in kinds.entries)
          Padding(
            padding: const EdgeInsets.fromLTRB(kFloatingSurfaceMargin, 0, kFloatingSurfaceMargin, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(kind, style: context.textTheme.labelMedium?.copyWith(color: context.colorScheme.onSurfaceVariant)),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final filter in filters)
                      ActionChip(
                        materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        avatar: Icon(filter.icon, size: 18, color: context.colorScheme.primary),
                        label: Text(filter.labelIn(context)),
                        shape: context.grained(
                          StadiumBorder(side: BorderSide(color: context.colorScheme.outlineVariant)),
                        ),
                        onPressed: () => onTapped((filter: filter, leftover: '')),
                      ),
                  ],
                ),
              ],
            ),
          ),
      ],
    );
  }
}
