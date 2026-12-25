import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/utils/folder_paths.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/providers/timeline/multiselect.provider.dart';
import 'package:immich_mobile/routing/router.dart';

/// Folders to open, as rows.
class LockedSubfolders extends ConsumerWidget {
  final List<Subfolder> subfolders;

  const LockedSubfolders(this.subfolders, {super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // A selection must not follow into another folder
    final isSelecting = ref.watch(multiSelectProvider.select((s) => s.isEnabled));
    return SliverList.builder(
      itemCount: subfolders.length,
      itemBuilder: (_, index) {
        final (:path, :name, :folders) = subfolders[index];
        return ListTile(
          enabled: !isSelecting,
          leading: const Icon(Icons.folder_rounded, size: 32),
          title: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis),
          subtitle: folders == 0 ? null : Text(context.t.folder_count(count: folders)),
          trailing: const Icon(Icons.chevron_right_rounded),
          onTap: () => unawaited(context.pushRoute(LockedFoldersRoute(path: path))),
        );
      },
    );
  }
}
