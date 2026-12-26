import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/enums.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/extensions/platform_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/actions/action.dart';
import 'package:immich_mobile/presentation/widgets/download_dialog.widget.dart';
import 'package:immich_mobile/providers/infrastructure/platform.provider.dart';
import 'package:immich_mobile/providers/infrastructure/toast.provider.dart';
import 'package:immich_mobile/repositories/asset_media.repository.dart';
import 'package:immich_mobile/utils/error_handler.dart';

final _stateProvider = Provider.family.autoDispose<RemoteAsset?, ActionSource>((ref, source) {
  final asset = ref.watch(ownedAssetsActionProvider(source)).singleOrNull;
  return asset != null && asset.isImage && asset.isLocked ? asset : null;
}, dependencies: [ownedAssetsActionProvider]);

/// Puts a locked photo on the clipboard for one minute, without unlocking it or saving it to the phone's gallery.
class CopyLockedImageAction extends AssetActionBuilder {
  const CopyLockedImageAction({required super.source});

  @override
  ActionItem? create(BuildContext context, WidgetRef ref) {
    if (!CurrentPlatform.isAndroid || !ref.watch(_stateProvider(source).select((asset) => asset != null))) {
      return null;
    }

    return .new(icon: Icons.copy_rounded, label: context.t.copy_image, onAction: () => _copy(context, ref));
  }

  Future<void> _copy(BuildContext context, WidgetRef ref) async {
    final asset = ref.read(_stateProvider(source));
    if (asset == null) {
      return;
    }

    final mediaRepository = ref.read(assetMediaRepositoryProvider);
    final clipboard = ref.read(imageClipboardApiProvider);
    final toastService = ref.read(toastServiceProvider);
    final copied = context.t.copied_image_for_a_minute;
    final failed = context.t.copy_error;

    try {
      final (:file, :cancelled) = await downloadWithDialog(
        context,
        (cancel, onProgress) =>
            mediaRepository.downloadPasteableToCache(asset, cancelCompleter: cancel, onProgress: onProgress),
      );
      if (cancelled) {
        return;
      }

      if (file != null && await clipboard.copyForAMinute(file.path)) {
        toastService.success(copied);
      } else {
        toastService.error(failed);
      }
      if (file != null) {
        await mediaRepository.cleanupTempFiles([file.parent]);
      }
    } catch (error, stack) {
      handleError(error, stack: stack, description: 'Failed to copy the locked photo');
    }
  }
}
