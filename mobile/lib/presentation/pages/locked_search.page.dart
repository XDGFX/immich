import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/locked_search.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/utils/folder_paths.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/widgets/bottom_sheet/locked_folder_bottom_sheet.widget.dart';
import 'package:immich_mobile/presentation/widgets/locked_folder/locked_subfolders.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.widget.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/providers/locked_folders.provider.dart';
import 'package:immich_mobile/providers/locked_search.provider.dart';

@RoutePage()
class LockedSearchPage extends ConsumerStatefulWidget {
  /// Opens on the files that look like this one, rather than on an empty search.
  final String? similarTo;

  const LockedSearchPage({super.key, this.similarTo});

  @override
  ConsumerState<LockedSearchPage> createState() => _LockedSearchPageState();
}

class _LockedSearchPageState extends ConsumerState<LockedSearchPage> {
  final _text = TextEditingController();
  late final _provider = lockedSearchProvider(this);
  bool _byName = false;

  @override
  void initState() {
    super.initState();
    final similarTo = widget.similarTo;
    if (similarTo != null) {
      unawaited(Future.microtask(() => _search(LockedSimilarSearch(similarTo))));
    }
  }

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _search(LockedSearch search) async {
    if (mounted) {
      await ref.read(_provider.notifier).search(search);
    }
  }

  void _searchText() {
    final text = _text.text.trim();
    if (text.isEmpty) {
      ref.read(_provider.notifier).clear();
      return;
    }
    unawaited(
      _search(
        _byName
            ? LockedNameSearch(text)
            : LockedContentSearch(text, language: '${context.locale.languageCode}-${context.locale.countryCode}'),
      ),
    );
  }

  /// The folders to pick from: the first level of them until something is searched, then those named like it.
  List<Subfolder> _folders(LockedSearchStatus status) {
    final text = _text.text.trim();
    final isOffered = _byName || (text.isEmpty && status == LockedSearchStatus.idle && widget.similarTo == null);
    if (!isOffered) {
      return const [];
    }
    final paths = ref.watch(lockedFolderPathsProvider).valueOrNull ?? const <String>[];
    return text.isEmpty ? subfoldersOf(deepestSharedFolder(paths), paths) : foldersNamed(text, paths);
  }

  void _searchBy({required bool name}) {
    setState(() => _byName = name);
    if (_text.text.trim().isNotEmpty) {
      _searchText();
    }
  }

  @override
  Widget build(BuildContext context) {
    // Watched here so that the search lasts as long as the page
    final (:assets, :status) = ref.watch(_provider);
    final folders = LockedSubfolders(_folders(status));

    return Scaffold(
      appBar: AppBar(
        titleSpacing: 0,
        title: TextField(
          controller: _text,
          autofocus: widget.similarTo == null,
          autocorrect: false,
          enableSuggestions: false,
          enableIMEPersonalizedLearning: false,
          textInputAction: TextInputAction.search,
          onChanged: (_) => setState(() {}),
          onSubmitted: (_) => _searchText(),
          decoration: InputDecoration(
            border: InputBorder.none,
            hintText: widget.similarTo == null ? context.t.search_locked_folder : context.t.view_similar_photos,
          ),
        ),
        actions: [
          IconButton(
            icon: const Icon(Icons.search_rounded),
            tooltip: context.t.search,
            onPressed: () {
              FocusScope.of(context).unfocus();
              _searchText();
            },
          ),
        ],
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(56),
          child: Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: SegmentedButton<bool>(
              segments: [
                ButtonSegment(value: false, label: Text(context.t.search_by_contents)),
                ButtonSegment(value: true, label: Text(context.t.search_by_name_or_folder)),
              ],
              selected: {_byName},
              onSelectionChanged: (selected) => _searchBy(name: selected.single),
            ),
          ),
        ),
      ),
      body: assets.isEmpty
          ? CustomScrollView(
              slivers: [
                folders,
                SliverToBoxAdapter(
                  child: switch (status) {
                    LockedSearchStatus.idle => const SizedBox.shrink(),
                    LockedSearchStatus.loading => const Padding(
                      padding: EdgeInsets.all(48),
                      child: Center(child: CircularProgressIndicator()),
                    ),
                    LockedSearchStatus.done => _Message(context.t.search_no_result),
                    LockedSearchStatus.failed => _Message(context.t.locked_search_failed),
                  },
                ),
              ],
            )
          : _Results(provider: _provider, status: status, folders: folders),
    );
  }
}

class _Message extends StatelessWidget {
  final String text;

  const _Message(this.text);

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(48),
      child: Text(text, textAlign: TextAlign.center, style: context.textTheme.bodyLarge),
    ),
  );
}

class _Results extends ConsumerWidget {
  final AutoDisposeStateNotifierProvider<LockedSearchNotifier, LockedSearchState> provider;
  final LockedSearchStatus status;
  final Widget folders;

  const _Results({required this.provider, required this.status, required this.folders});

  bool _loadNearEnd(WidgetRef ref, ScrollUpdateNotification notification) {
    final metrics = notification.metrics;
    final isInSheet = notification.context?.findAncestorWidgetOfExactType<DraggableScrollableSheet>() != null;
    if (metrics.axis == Axis.vertical && !isInSheet && metrics.extentAfter < metrics.viewportDimension) {
      unawaited(ref.read(provider.notifier).loadMore());
    }
    return false;
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) => NotificationListener<ScrollUpdateNotification>(
    onNotification: (notification) => _loadNearEnd(ref, notification),
    child: ProviderScope(
      overrides: [
        timelineServiceProvider.overrideWith((ref) {
          final service = ref
              .watch(timelineFactoryProvider)
              .fromAssetStream(
                () => ref.read(provider).assets,
                () => [Bucket(assetCount: ref.read(provider).assets.length)],
                ref.read(provider.notifier).stream.map((state) => state.assets.length).distinct(),
                TimelineOrigin.lockedFolder,
              );
          ref.onDispose(service.dispose);
          return service;
        }),
      ],
      child: Timeline(
        groupBy: GroupAssetsBy.none,
        appBar: null,
        topSliverWidget: folders,
        bottomSheet: const LockedFolderBottomSheet(),
        snapToMonth: false,
        bottomSliverWidget: SliverToBoxAdapter(
          child: switch (status) {
            LockedSearchStatus.loading => const Padding(
              padding: EdgeInsets.all(32),
              child: Center(child: CircularProgressIndicator()),
            ),
            LockedSearchStatus.failed => _Message(context.t.locked_search_failed),
            _ => const SizedBox.shrink(),
          },
        ),
      ),
    ),
  );
}
