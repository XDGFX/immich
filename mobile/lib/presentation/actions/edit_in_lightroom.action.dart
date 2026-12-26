import 'package:collection/collection.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/services/lightroom.service.dart';
import 'package:immich_mobile/presentation/actions/action.dart';
import 'package:immich_mobile/presentation/actions/open_darkroom.action.dart';
import 'package:immich_mobile/presentation/widgets/download_dialog.widget.dart';
import 'package:immich_mobile/providers/infrastructure/lightroom.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/toast.provider.dart';
import 'package:immich_mobile/repositories/asset_media.repository.dart';
import 'package:immich_mobile/utils/error_handler.dart';

class EditInLightroomAction extends AssetActionBuilder {
  const EditInLightroomAction({required super.source});

  @override
  ActionItem? create(BuildContext context, WidgetRef ref) {
    final isImage = ref.watch(assetsActionProvider(source).select((assets) => assets.singleOrNull?.isImage ?? false));
    if (!isImage) {
      return null;
    }

    final darkroom = ref.watch(personalSettingsProvider)[.darkroom]
        ? OpenDarkroomAction(source: source).create(context, ref)
        : null;

    return .new(
      icon: Icons.tune,
      label: 'Edit in LR',
      onAction: () => _open(context, ref),
      onSecondaryAction: darkroom?.onAction,
    );
  }

  Future<void> _open(BuildContext context, WidgetRef ref) async {
    final shown = ref.read(assetsActionProvider(source)).singleOrNull;
    if (shown == null) {
      return;
    }

    final service = ref.read(lightroomServiceProvider);
    final mediaRepository = ref.read(assetMediaRepositoryProvider);
    final toastService = ref.read(toastServiceProvider);

    try {
      var cancelled = false;
      final outcome = await service.open(
        shown,
        download: (target, remoteId) async {
          if (!context.mounted) {
            cancelled = true;
            return null;
          }
          final download = await downloadWithDialog(
            context,
            (cancel, onProgress) => mediaRepository.downloadOriginalToCache(
              target,
              remoteId,
              cancelCompleter: cancel,
              onProgress: onProgress,
            ),
          );
          cancelled = download.cancelled;
          return download.file;
        },
      );

      switch (outcome) {
        case LightroomOutcome.opened:
          break;
        case LightroomOutcome.notInstalled:
          await toastService.error('Lightroom is not installed');
        case LightroomOutcome.fileMissing:
          await toastService.error('The original is not available');
        case LightroomOutcome.noNetwork:
          await toastService.error('The file is not on this phone, and there is no network to download it');
        case LightroomOutcome.downloadFailed:
          if (!cancelled) {
            await toastService.error('Could not download the original');
          }
      }
    } catch (error, stack) {
      handleError(error, stack: stack, description: 'Failed to open the asset in Lightroom');
    }
  }
}
