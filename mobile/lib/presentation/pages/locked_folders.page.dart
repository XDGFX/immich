import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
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

/// Browses locked files by the folder they are in on the server.
@RoutePage()
class LockedFoldersPage extends ConsumerWidget {
  /// The folder shown; when null, the deepest one that holds every locked file.
  final String? path;

  const LockedFoldersPage({super.key, this.path});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final paths = ref.watch(lockedFolderPathsProvider);
    final known = paths.valueOrNull;
    final folder = path ?? (known == null ? null : deepestSharedFolder(known));
    final assets = folder == null ? null : ref.watch(lockedFolderAssetsProvider(folder));

    final Widget body;
    if (paths.hasError || (assets?.hasError ?? false)) {
      body = _Message(context.t.locked_search_failed);
    } else if (folder == null || !paths.hasValue || !(assets?.hasValue ?? false)) {
      body = const Center(child: CircularProgressIndicator());
    } else {
      final subfolders = subfoldersOf(folder, paths.requireValue);
      body = subfolders.isEmpty && assets!.requireValue.isEmpty
          ? _Message(context.t.empty_folder)
          : _FolderContents(folder: folder, subfolders: subfolders);
    }

    return Scaffold(
      appBar: AppBar(title: Text(path?.split('/').last ?? context.t.folders)),
      body: body,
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

class _FolderContents extends StatefulWidget {
  final String folder;
  final List<Subfolder> subfolders;

  const _FolderContents({required this.folder, required this.subfolders});

  @override
  State<_FolderContents> createState() => _FolderContentsState();
}

class _FolderContentsState extends State<_FolderContents> {
  double _scrollOffset = 0;

  @override
  Widget build(BuildContext context) => ProviderScope(
    overrides: [
      timelineServiceProvider.overrideWith((ref) {
        final assets = ref.watch(lockedFolderAssetsProvider(widget.folder)).valueOrNull ?? const <RemoteAsset>[];
        final service = ref.watch(timelineFactoryProvider).fromAssets(assets, TimelineOrigin.lockedFolder);
        ref.onDispose(service.dispose);
        return service;
      }),
    ],
    child: Timeline(
      groupBy: GroupAssetsBy.none,
      appBar: null,
      topSliverWidget: LockedSubfolders(widget.subfolders),
      bottomSheet: const LockedFolderBottomSheet(),
      snapToMonth: false,
      initialScrollOffset: _scrollOffset,
      onScrolled: (offset) => _scrollOffset = offset,
    ),
  );
}
