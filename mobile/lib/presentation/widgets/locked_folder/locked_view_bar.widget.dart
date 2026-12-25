import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/locked_view.model.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.state.dart';
import 'package:immich_mobile/providers/locked_view.provider.dart';
import 'package:immich_mobile/providers/timeline/multiselect.provider.dart';

extension LockedKindText on LockedKind {
  String label(BuildContext context) => switch (this) {
    LockedKind.photo => context.t.photos,
    LockedKind.shortVideo => context.t.short_videos,
    LockedKind.longVideo => context.t.long_videos,
    LockedKind.gif => context.t.gifs,
  };
}

extension on LockedSort {
  String label(BuildContext context) => switch (this) {
    LockedSort.newest => context.t.newest_first,
    LockedSort.recentlyAdded => context.t.recently_added,
    LockedSort.longest => context.t.longest_first,
    LockedSort.largest => context.t.largest_first,
    LockedSort.shuffle => context.t.shuffle,
  };
}

extension on LockedGroup {
  String label(BuildContext context) => switch (this) {
    LockedGroup.date => context.t.group_by_date,
    LockedGroup.kind => context.t.group_by_type,
    LockedGroup.none => context.t.group_no,
  };
}

/// Sorts, groups and filters the locked folder.
class LockedViewBar extends ConsumerWidget {
  const LockedViewBar({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final view = ref.watch(lockedViewProvider);
    // A selection must not hold files that a change of view would hide
    final isSelecting = ref.watch(multiSelectProvider.select((s) => s.isEnabled));
    final isEmpty = ref.watch(timelineSegmentProvider.select((segments) => segments.valueOrNull?.isEmpty ?? false));
    void show(LockedView view) => ref.read(lockedViewProvider.notifier).state = view;

    return SliverToBoxAdapter(
      child: Column(
        children: [
          IgnorePointer(
            ignoring: isSelecting,
            child: AnimatedOpacity(
              duration: Durations.short4,
              opacity: isSelecting ? 0.4 : 1,
              child: SingleChildScrollView(
                key: const PageStorageKey('locked-view-bar'),
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                child: Row(
                  spacing: 8,
                  children: [
                    _ChoiceMenu(
                      icon: Icons.sort_rounded,
                      values: LockedSort.values,
                      selected: view.sort,
                      label: (sort) => sort.label(context),
                      onSelected: (sort) => show(view.sortedBy(sort)),
                    ),
                    _ChoiceMenu(
                      icon: Icons.view_agenda_outlined,
                      values: [if (view.sort.isByDate) LockedGroup.date, LockedGroup.kind, LockedGroup.none],
                      selected: view.group,
                      label: (group) => group.label(context),
                      onSelected: (group) => show(view.groupedBy(group)),
                    ),
                    for (final kind in LockedKind.values)
                      FilterChip(
                        label: Text(kind.label(context)),
                        selected: view.kinds.contains(kind),
                        onSelected: (_) => show(view.toggleKind(kind)),
                      ),
                    FilterChip(
                      label: Text(context.t.favorites),
                      selected: view.onlyFavorites,
                      onSelected: (_) => show(view.toggleFavorites()),
                    ),
                  ],
                ),
              ),
            ),
          ),
          if (isEmpty && view.isFiltered)
            Padding(
              padding: const EdgeInsets.all(48),
              child: Text(context.t.no_results, style: context.textTheme.bodyLarge),
            ),
        ],
      ),
    );
  }
}

class _ChoiceMenu<T> extends StatelessWidget {
  final IconData icon;
  final List<T> values;
  final T selected;
  final String Function(T value) label;
  final ValueChanged<T> onSelected;

  const _ChoiceMenu({
    required this.icon,
    required this.values,
    required this.selected,
    required this.label,
    required this.onSelected,
  });

  @override
  Widget build(BuildContext context) => MenuAnchor(
    menuChildren: [
      for (final value in values)
        MenuItemButton(
          trailingIcon: value == selected ? const Icon(Icons.check_rounded) : null,
          onPressed: () => onSelected(value),
          child: Text(label(value)),
        ),
    ],
    builder: (_, controller, _) => ActionChip(
      avatar: Icon(icon),
      label: Text(label(selected)),
      onPressed: () => controller.isOpen ? controller.close() : controller.open(),
    ),
  );
}
