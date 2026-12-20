import 'dart:async';

import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/enums.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/services/asset.service.dart';
import 'package:immich_mobile/domain/utils/lock_move.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/actions/action.dart';
import 'package:immich_mobile/providers/api.provider.dart';
import 'package:immich_mobile/providers/infrastructure/asset.provider.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/toast.provider.dart';
import 'package:immich_mobile/providers/user.provider.dart';
import 'package:immich_mobile/repositories/asset_api.repository.dart';
import 'package:immich_mobile/services/foreground_upload.service.dart';
import 'package:logging/logging.dart';
import 'package:openapi/api.dart' as api_model show AssetVisibility;
import 'package:openapi/api.dart' show AssetsApi;

/// Whether "Move to locked folder" takes phone files too: it uploads a phone-only file first, and
/// removes each phone copy once the server has confirmed the lock.
bool lockedFolderTakesPhoneCopies(WidgetRef ref) =>
    ref.watch(personalSettingProvider(PersonalSetting.lockedFolderTakesPhoneCopies));

/// A removed phone copy goes to Android's 30-day trash, as the stock delete action's do.
const kLockedPhoneCopyToDeviceTrash = true;

final _log = Logger('LockFromPhone');

final _planProvider = Provider.family.autoDispose<List<LockMoveItem>, ActionSource>(
  (ref, source) => planLockMove(ref.watch(assetsActionProvider(source)), ref.watch(authUserProvider).id),
  dependencies: [assetsActionProvider],
);

/// The "Move to locked folder" entry when the selection has a phone copy to deal with, else null.
ActionItem? lockFromPhoneItem(BuildContext context, WidgetRef ref, ActionSource source) {
  if (!lockedFolderTakesPhoneCopies(ref)) {
    return null;
  }

  final touchesPhone = ref.watch(_planProvider(source).select((plan) => plan.any((item) => item.localId != null)));
  if (!touchesPhone) {
    return null;
  }

  return .new(
    icon: Icons.lock_rounded,
    label: context.t.move_to_locked_folder,
    onAction: () => _moveToLockedFolder(context, ref, source),
  );
}

/// Offers the move in the viewer's menu for a file seen from the phone's side, which has no "Add to" menu.
class LockFromPhoneAction extends AssetActionBuilder {
  const LockFromPhoneAction({required super.source});

  @override
  ActionItem? create(BuildContext context, WidgetRef ref) {
    final fromPhone = ref.watch(assetsActionProvider(source).select((assets) => assets.every((a) => a is LocalAsset)));
    return fromPhone ? lockFromPhoneItem(context, ref, source) : null;
  }
}

Future<void> _moveToLockedFolder(BuildContext context, WidgetRef ref, ActionSource source) async {
  final selection = ref.read(assetsActionProvider(source)).toList(growable: false);
  final userId = ref.read(authUserProvider).id;
  var items = planLockMove(selection, userId);
  final toUpload = [
    for (final asset in selection)
      if (asset is LocalAsset && asset.remoteId == null) asset,
  ];

  final assetService = ref.read(assetServiceProvider);
  final uploadService = toUpload.isEmpty ? null : ref.read(foregroundUploadServiceProvider);
  final server = ref.read(lockedFolderServerProvider);
  final remoteAssets = ref.read(driftProvider).remoteAssetRepository;
  final toastService = ref.read(toastServiceProvider);
  final clearSelection = ref.read(clearSelectionProvider(source));
  final navigator = Navigator.of(context, rootNavigator: true);

  final progress = ValueNotifier<_Progress>((
    done: 0,
    total: toUpload.length,
    phase: toUpload.isEmpty ? _Phase.locking : _Phase.uploading,
  ));
  final cancelToken = Completer<void>();
  unawaited(
    showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (_) => _LockMoveDialog(progress: progress, cancelToken: cancelToken),
    ),
  );

  // Each step settles its own items, so a step that throws is reported as the step that failed.
  try {
    if (uploadService != null) {
      final remoteIdByLocalId = <String, String>{};
      final failedLocalIds = <String>{};
      void countDone() =>
          progress.value = (done: progress.value.done + 1, total: toUpload.length, phase: progress.value.phase);
      try {
        await uploadService.uploadManual(
          toUpload,
          cancelToken: cancelToken,
          callbacks: UploadCallbacks(
            onSuccess: (localId, remoteId) {
              remoteIdByLocalId[localId] = remoteId;
              countDone();
            },
            onError: (localId, _) {
              failedLocalIds.add(localId);
              countDone();
            },
          ),
        );
      } catch (error, stack) {
        _log.severe('Uploads stopped', error, stack);
      }
      items = settleUploads(
        items,
        remoteIdByLocalId,
        failedLocalIds: failedLocalIds,
        cancelled: cancelToken.isCompleted,
      );
    }
    progress.value = (done: progress.value.done, total: toUpload.length, phase: _Phase.locking);

    items = settleServerCheck(
      items,
      await server.check({
        for (final item in items)
          if (item.needsServerCheck) item.remoteId!,
      }),
    );

    final toLock = [
      for (final item in items)
        if (item.canLock) item.remoteId!,
    ];
    if (toLock.isNotEmpty) {
      var serverLocked = false;
      var recorded = false;
      try {
        await server.lock(toLock);
        serverLocked = true;
        await remoteAssets.updateAssets(toLock, visibility: const .some(.locked));
        recorded = true;
      } catch (error, stack) {
        _log.severe('Locking ${toLock.length} assets stopped (on the server: $serverLocked)', error, stack);
      }
      items = settleLock(items, serverLocked: serverLocked, recorded: recorded);
    }
  } catch (error, stack) {
    _log.severe('Move to the locked folder stopped', error, stack);
  } finally {
    navigator.pop();
  }

  final removed = await _removePhoneCopies(assetService, phoneCopiesToRemove(items));
  final summary = summariseLockMove(items, removed);
  if (summary.isComplete) {
    toastService.success(summary.message);
  } else {
    toastService.error(summary.message);
  }
  clearSelection();
}

/// The server's side of the move: what it holds, and the lock itself.
class LockedFolderServer {
  const LockedFolderServer(this._api, this._assetApi, this._assetService, this._userId);

  final AssetsApi _api;
  final AssetApiRepository _assetApi;
  final AssetService _assetService;
  final String _userId;

  /// Asks the server about each of the user's assets; an id it does not answer for is left out.
  Future<Map<String, ServerAnswer>> check(Set<String> remoteIds) async {
    final answers = await Future.wait(remoteIds.map((id) => _askServer(_api, _assetService, _userId, id)));
    return {for (final (id, answer) in answers.nonNulls) id: answer};
  }

  Future<void> lock(List<String> remoteIds) => _assetApi.update(remoteIds, visibility: const .some(.locked));
}

final lockedFolderServerProvider = Provider<LockedFolderServer>(
  (ref) => LockedFolderServer(
    ref.watch(apiServiceProvider).assetsApi,
    ref.watch(assetApiRepositoryProvider),
    ref.watch(assetServiceProvider),
    ref.watch(authUserProvider).id,
  ),
);

Future<(String, ServerAnswer)?> _askServer(AssetsApi api, AssetService assetService, String userId, String id) async {
  try {
    final asset = await api.getAssetInfo(id);
    if (asset == null || asset.ownerId != userId) {
      return null;
    }
    if (asset.isTrashed) {
      return (id, ServerAnswer.inTrash);
    }
    return (id, asset.visibility == api_model.AssetVisibility.locked ? ServerAnswer.alreadyLocked : ServerAnswer.holds);
  } catch (error) {
    // A locked asset is not readable without a PIN session, so the phone's record of the lock stands in.
    final known = await assetService.getRemoteAsset(id);
    if (known != null && known.ownerId == userId && known.isLocked && !known.isTrashed) {
      return (id, ServerAnswer.alreadyLocked);
    }
    _log.warning('Could not check asset $id on the server: $error');
    return null;
  }
}

/// Removes the phone copies of [localIds] and returns those that are gone, so a refused prompt counts as kept.
Future<Set<String>> _removePhoneCopies(AssetService assetService, List<String> localIds) async {
  if (localIds.isEmpty) {
    return const {};
  }

  try {
    await assetService.deleteLocal(localIds, trash: kLockedPhoneCopyToDeviceTrash);
  } catch (error, stack) {
    _log.severe('Failed to remove phone copies', error, stack);
  }
  final remaining = await Future.wait(localIds.map(assetService.getLocalAsset));
  return {
    for (final (index, id) in localIds.indexed)
      if (remaining[index] == null) id,
  };
}

enum _Phase { uploading, cancelling, locking }

typedef _Progress = ({int done, int total, _Phase phase});

class _LockMoveDialog extends StatelessWidget {
  const _LockMoveDialog({required this.progress, required this.cancelToken});

  final ValueNotifier<_Progress> progress;
  final Completer<void> cancelToken;

  void _cancel() {
    if (progress.value.phase != _Phase.uploading) {
      return;
    }
    cancelToken.complete();
    progress.value = (done: progress.value.done, total: progress.value.total, phase: _Phase.cancelling);
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      child: ValueListenableBuilder<_Progress>(
        valueListenable: progress,
        builder: (context, value, _) => AlertDialog(
          title: Text(context.t.move_to_locked_folder),
          content: Column(
            mainAxisSize: .min,
            crossAxisAlignment: .start,
            children: [
              Text(switch (value.phase) {
                _Phase.uploading => 'Uploading ${value.done} of ${value.total}',
                _Phase.cancelling => 'Cancelling…',
                _Phase.locking => 'Locking…',
              }),
              const SizedBox(height: 16),
              LinearProgressIndicator(
                value: value.phase == _Phase.uploading && value.total > 0 ? value.done / value.total : null,
              ),
            ],
          ),
          actions: [
            TextButton(onPressed: value.phase == _Phase.uploading ? _cancel : null, child: Text(context.t.cancel)),
          ],
        ),
      ),
    );
  }
}
