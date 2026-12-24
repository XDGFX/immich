import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/models/server_info/server_info.model.dart';
import 'package:immich_mobile/presentation/widgets/backup/backup_badge.widget.dart';
import 'package:immich_mobile/providers/backup/backup_phase.provider.dart';
import 'package:immich_mobile/providers/cast.provider.dart';
import 'package:immich_mobile/providers/server_info.provider.dart';
import 'package:immich_mobile/providers/user.provider.dart';
import 'package:immich_mobile/routing/router.dart';
import 'package:immich_mobile/widgets/asset_viewer/cast_dialog.dart';
import 'package:immich_mobile/widgets/common/app_bar_dialog/app_bar_dialog.dart';

/// The Library page's title, with backup and the settings beside it.
class LibraryAppBar extends ConsumerWidget {
  const LibraryAppBar({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final isCasting = ref.watch(castProvider.select((cast) => cast.isCasting));

    return SliverAppBar(
      pinned: true,
      automaticallyImplyLeading: false,
      backgroundColor: context.colorScheme.surface,
      surfaceTintColor: Colors.transparent,
      scrolledUnderElevation: 0,
      centerTitle: false,
      title: Text(context.t.library$, style: context.textTheme.headlineSmall),
      actionsPadding: const EdgeInsets.only(right: 4),
      actions: [
        if (isCasting)
          IconButton(
            tooltip: context.t.cast,
            onPressed: () => showDialog(context: context, builder: (context) => const CastDialog()),
            icon: const Icon(Icons.cast_connected_rounded),
          ),
        const _BackupButton(),
        const _SettingsButton(),
      ],
    );
  }
}

class _BackupButton extends ConsumerWidget {
  const _BackupButton();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final phase = ref.watch(backupPhaseProvider);

    return IconButton(
      tooltip: context.t.backup,
      onPressed: () => unawaited(context.pushRoute(const BackupRoute())),
      icon: switch (phase) {
        .off => const Icon(Icons.cloud_off_outlined),
        .done => const Icon(Icons.cloud_done_outlined),
        .failed || .uploading || .waiting => const BackupBadge(child: Icon(Icons.cloud_upload_outlined)),
      },
    );
  }
}

class _SettingsButton extends ConsumerWidget {
  const _SettingsButton();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final hasVersionWarning = ref.watch(versionWarningPresentProvider(ref.watch(currentUserProvider)));
    final isError = ref.watch(serverInfoProvider.select((state) => state.versionStatus == VersionStatus.error));

    return IconButton(
      tooltip: context.t.settings,
      onPressed: () => showImmichAppBarDialog(context),
      icon: Badge(
        isLabelVisible: hasVersionWarning,
        backgroundColor: Colors.transparent,
        padding: EdgeInsets.zero,
        label: Icon(
          Icons.info,
          size: 14,
          color: isError ? context.colorScheme.error : context.primaryColor,
          semanticLabel: context.t.new_version_available,
        ),
        child: const Icon(Icons.settings_outlined),
      ),
    );
  }
}
