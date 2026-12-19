import 'package:collection/collection.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/enums.dart';
import 'package:immich_mobile/presentation/actions/action.dart';
import 'package:immich_mobile/providers/infrastructure/asset.provider.dart';
import 'package:immich_mobile/providers/infrastructure/stack.provider.dart';
import 'package:immich_mobile/providers/infrastructure/toast.provider.dart';
import 'package:immich_mobile/providers/server_info.provider.dart';
import 'package:immich_mobile/services/cleanup.service.dart';
import 'package:immich_mobile/utils/error_handler.dart';
import 'package:immich_mobile/widgets/common/confirm_dialog.dart';

// Null without a trash to move the shot to: this action never deletes for good.
final _stackIdProvider = Provider.family.autoDispose<String?, ActionSource>((ref, source) {
  final asset = ref.watch(ownedAssetsActionProvider(source)).singleOrNull;
  if (asset == null || asset.isTrashed) {
    return null;
  }

  final trashEnabled = ref.watch(serverInfoProvider.select((state) => state.serverFeatures.trash));
  return trashEnabled ? asset.stackId : null;
}, dependencies: [ownedAssetsActionProvider]);

class DeleteWholeShotAction extends AssetActionBuilder {
  const DeleteWholeShotAction({required super.source});

  @override
  ActionItem? create(BuildContext context, WidgetRef ref) {
    if (!ref.watch(_stackIdProvider(source).select((stackId) => stackId != null))) {
      return null;
    }

    return .new(icon: Icons.delete_sweep_outlined, label: 'Delete whole shot', onAction: () => _delete(context, ref));
  }

  Future<void> _delete(BuildContext context, WidgetRef ref) async {
    final stackId = ref.read(_stackIdProvider(source));
    if (stackId == null) {
      return;
    }

    final stackRepository = ref.read(stackRepositoryProvider);
    final cleanupService = ref.read(cleanupServiceProvider);
    final assetService = ref.read(assetServiceProvider);
    final toastService = ref.read(toastServiceProvider);

    try {
      final (:remoteIds, :localIds) = await stackRepository.getWholeShot(stackId);
      if (remoteIds.isEmpty || !context.mounted) {
        return;
      }

      final confirmed = await showDialog<bool>(
        context: context,
        builder: (_) => ConfirmDialog(
          title: 'Delete whole shot?',
          content: _prompt(remoteIds.length, localIds.length),
          ok: 'Delete',
        ),
      );
      if (confirmed != true) {
        return;
      }

      // The server first, as a permanent delete does: a request it does not take leaves the phone's copies alone.
      await assetService.trash(remoteIds);
      await cleanupService.deleteLocalAssets(localIds);
      toastService.success(
        'Moved ${_files(remoteIds.length)} to the trash',
        toast: .new(onUndo: () => assetService.restoreTrash(remoteIds)),
      );
    } catch (error, stack) {
      handleError(error, stack: stack, description: 'Failed to delete the whole shot');
    }
  }
}

String _files(int count) => count == 1 ? '1 file' : '$count files';

String _prompt(int remoteCount, int localCount) {
  final trash = '${_files(remoteCount)} will be moved to the trash.';
  return localCount == 0 ? trash : '$trash ${_files(localCount)} will be removed from this phone.';
}
