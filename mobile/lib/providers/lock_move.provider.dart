import 'dart:async';

import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/services/asset.service.dart';
import 'package:immich_mobile/domain/utils/lock_move.dart';
import 'package:immich_mobile/infrastructure/repositories/lock_move_notification.repository.dart';
import 'package:immich_mobile/providers/api.provider.dart';
import 'package:immich_mobile/providers/app_life_cycle.provider.dart';
import 'package:immich_mobile/providers/infrastructure/asset.provider.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/providers/infrastructure/toast.provider.dart';
import 'package:immich_mobile/providers/user.provider.dart';
import 'package:immich_mobile/repositories/asset_api.repository.dart';
import 'package:immich_mobile/services/foreground_upload.service.dart';
import 'package:immich_mobile/services/widget.service.dart';
import 'package:logging/logging.dart';
import 'package:openapi/api.dart' as api_model show AssetVisibility;
import 'package:openapi/api.dart' show AssetsApi;

/// A removed phone copy goes to Android's 30-day trash, as the stock delete action's do.
const kLockedPhoneCopyToDeviceTrash = true;

final _log = Logger('LockMove');

enum LockMovePhase { uploading, cancelling, locking, removing }

/// How far the running moves to the locked folder have got. [done] and [total] count uploads.
typedef LockMoveProgress = ({int done, int total, LockMovePhase phase});

extension LockMoveProgressText on LockMoveProgress {
  String get text => switch (phase) {
    LockMovePhase.uploading => 'Uploading $done of $total',
    LockMovePhase.cancelling => 'Cancelling…',
    LockMovePhase.locking => 'Locking…',
    LockMovePhase.removing => 'Removing from the phone…',
  };
}

final lockMoveNotificationProvider = Provider((_) => LockMoveNotificationRepository());

/// The moves to the locked folder now running, null when there is none.
///
/// It outlives the page a move was started from. A move started while another runs waits for it, and
/// the phone copies of both are removed together at the end.
final lockMoveProvider = NotifierProvider<LockMoveNotifier, LockMoveProgress?>(LockMoveNotifier.new);

class _Move {
  _Move(this.selection);

  final List<BaseAsset> selection;
  final cancelToken = Completer<void>();
  int uploadsDone = 0;

  late final toUpload = [
    for (final asset in selection)
      if (asset is LocalAsset && asset.remoteId == null) asset,
  ];

  int get uploadsTotal => cancelToken.isCompleted ? uploadsDone : toUpload.length;

  bool covers(BaseAsset asset) => selection.any(
    (own) =>
        (own.localId != null && own.localId == asset.localId) ||
        (own.remoteId != null && own.remoteId == asset.remoteId),
  );
}

class LockMoveNotifier extends Notifier<LockMoveProgress?> {
  final _moves = <_Move>[];

  @override
  LockMoveProgress? build() => null;

  /// Moves [assets] to the locked folder, leaving out those already on their way there.
  void start(Iterable<BaseAsset> assets) {
    final move = _Move([
      for (final asset in assets)
        if (!_moves.any((other) => other.covers(asset))) asset,
    ]);
    if (move.selection.isEmpty) {
      return;
    }

    if (move.toUpload.isNotEmpty) {
      unawaited(ref.read(lockMoveNotificationProvider).start());
    }
    _moves.add(move);
    if (_moves.length == 1) {
      unawaited(_run());
    } else {
      _show(state?.phase ?? LockMovePhase.locking);
    }
  }

  /// Stops the uploads. What the server already holds is still locked.
  void cancel() {
    if (state?.phase != LockMovePhase.uploading) {
      return;
    }
    for (final move in _moves) {
      if (!move.cancelToken.isCompleted) {
        move.cancelToken.complete();
      }
    }
    _show(LockMovePhase.cancelling);
  }

  void _show(LockMovePhase phase) {
    final previous = state;
    final next = (
      done: _moves.fold(0, (sum, move) => sum + move.uploadsDone),
      total: _moves.fold(0, (sum, move) => sum + move.uploadsTotal),
      phase: phase,
    );
    state = next;
    if (next != previous && next.total > 0) {
      unawaited(ref.read(lockMoveNotificationProvider).update(next.text, done: next.done, total: next.total));
    }
  }

  Future<void> _run() async {
    var started = 0;
    var items = <LockMoveItem>[];
    try {
      while (started < _moves.length) {
        items.addAll(await _uploadAndLock(_moves[started++]));
        if (started < _moves.length) {
          continue;
        }
        await _untilAppIsOnScreen();
        if (started < _moves.length) {
          continue;
        }
        final settled = items;
        items = [];
        await _finish(settled);
      }
    } catch (error, stack) {
      _log.severe('Move to the locked folder stopped', error, stack);
    } finally {
      _moves.clear();
      state = null;
      unawaited(ref.read(lockMoveNotificationProvider).stop());
    }
  }

  // Each step settles its own items, so a step that throws is reported as the step that failed.
  Future<List<LockMoveItem>> _uploadAndLock(_Move move) async {
    var items = planLockMove(move.selection, ref.read(authUserProvider).id);
    try {
      if (move.toUpload.isNotEmpty) {
        items = await _upload(move, items);
      }
      _show(LockMovePhase.locking);

      final server = ref.read(lockedFolderServerProvider);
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
          unawaited(ref.read(widgetServiceProvider).refreshAfterLock());
          await ref.read(driftProvider).remoteAssetRepository.updateAssets(toLock, visibility: const .some(.locked));
          recorded = true;
        } catch (error, stack) {
          _log.severe('Locking ${toLock.length} assets stopped (on the server: $serverLocked)', error, stack);
        }
        items = settleLock(items, serverLocked: serverLocked, recorded: recorded);
      }
    } catch (error, stack) {
      _log.severe('Move to the locked folder stopped', error, stack);
    }
    return items;
  }

  Future<List<LockMoveItem>> _upload(_Move move, List<LockMoveItem> items) async {
    final remoteIdByLocalId = <String, String>{};
    final failedLocalIds = <String>{};
    void countDone() {
      move.uploadsDone++;
      _show(move.cancelToken.isCompleted ? LockMovePhase.cancelling : LockMovePhase.uploading);
    }

    _show(move.cancelToken.isCompleted ? LockMovePhase.cancelling : LockMovePhase.uploading);
    try {
      await ref
          .read(foregroundUploadServiceProvider)
          .uploadManual(
            move.toUpload,
            cancelToken: move.cancelToken,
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
    return settleUploads(
      items,
      remoteIdByLocalId,
      failedLocalIds: failedLocalIds,
      cancelled: move.cancelToken.isCompleted,
    );
  }

  /// Android shows its prompt to remove the phone copies only over the app itself.
  Future<void> _untilAppIsOnScreen() async {
    bool onScreen(AppLifeCycleEnum appState) =>
        appState == AppLifeCycleEnum.active || appState == AppLifeCycleEnum.resumed;
    if (onScreen(ref.read(appStateProvider))) {
      return;
    }

    final notification = ref.read(lockMoveNotificationProvider);
    unawaited(notification.stop());
    unawaited(notification.showWaiting());
    final returned = Completer<void>();
    final subscription = ref.listen(appStateProvider, (_, appState) {
      if (onScreen(appState) && !returned.isCompleted) {
        returned.complete();
      }
    });
    await returned.future;
    subscription.close();
    unawaited(notification.clearWaiting());
  }

  Future<void> _finish(List<LockMoveItem> items) async {
    final phoneCopies = phoneCopiesToRemove(items);
    if (phoneCopies.isNotEmpty) {
      _show(LockMovePhase.removing);
    }
    final removed = await _removePhoneCopies(ref.read(assetServiceProvider), phoneCopies);
    final summary = summariseLockMove(items, removed);
    final toastService = ref.read(toastServiceProvider);
    if (summary.isComplete) {
      toastService.success(summary.message);
    } else {
      toastService.error(summary.message);
    }
  }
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
