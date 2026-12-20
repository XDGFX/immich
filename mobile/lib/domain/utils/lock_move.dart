import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';

/// Why an item of a move to the locked folder was not locked, or was locked but kept its phone copy.
enum LockMoveFailure { uploadFailed, cancelled, notConfirmed, inServerTrash, lockFailed, lockedButNotRecorded }

/// What the server says of one of the user's assets just before the lock.
enum ServerAnswer { holds, alreadyLocked, inTrash }

/// One item of a move to the locked folder and how far it has got.
///
/// [onServer] is true once the server has confirmed it holds [remoteId] outside its trash; [locked]
/// once the server has confirmed the lock.
typedef LockMoveItem = ({String? localId, String? remoteId, bool onServer, bool locked, LockMoveFailure? failure});

extension LockMoveItemSteps on LockMoveItem {
  bool get needsUpload => remoteId == null && failure == null;

  bool get needsServerCheck => remoteId != null && !onServer && failure == null;

  bool get canLock => onServer && !locked && failure == null;

  LockMoveItem _with({String? remoteId, bool? onServer, bool? locked, LockMoveFailure? failure}) => (
    localId: localId,
    remoteId: remoteId ?? this.remoteId,
    onServer: onServer ?? this.onServer,
    locked: locked ?? this.locked,
    failure: failure ?? this.failure,
  );
}

/// The items a move to the locked folder acts on, from a selection.
///
/// A phone-only file is uploaded first. Every item is then checked on the server before the lock,
/// whatever the phone's records say. A server asset of [userId]'s that the phone shows as locked or
/// trashed, or someone else's, is left alone.
List<LockMoveItem> planLockMove(Iterable<BaseAsset> selection, String userId) => [
  for (final asset in selection)
    if (asset is LocalAsset)
      (localId: asset.id, remoteId: asset.remoteId, onServer: false, locked: false, failure: null)
    else if (asset is RemoteAsset && asset.ownerId == userId && !asset.isLocked && !asset.isTrashed)
      (localId: asset.localId, remoteId: asset.id, onServer: false, locked: false, failure: null),
];

/// Applies the uploads' results: an item the upload gave a server id goes on to the server check.
///
/// Of the rest, an upload that reported an error failed; one that never finished was cancelled if
/// the user cancelled, and failed otherwise.
List<LockMoveItem> settleUploads(
  List<LockMoveItem> items,
  Map<String, String> remoteIdByLocalId, {
  Set<String> failedLocalIds = const {},
  required bool cancelled,
}) => [
  for (final item in items)
    if (!item.needsUpload)
      item
    else if (remoteIdByLocalId[item.localId] case final remoteId?)
      item._with(remoteId: remoteId)
    else
      item._with(
        failure: cancelled && !failedLocalIds.contains(item.localId)
            ? LockMoveFailure.cancelled
            : LockMoveFailure.uploadFailed,
      ),
];

/// Applies the server's answers; an asset it gave no answer for (not found, not the user's, or not
/// reachable) is not confirmed.
///
/// A duplicate upload answers with the existing asset's id even when that asset is in the trash, and
/// the phone's records can be behind the server, so neither alone shows the server holds the file.
List<LockMoveItem> settleServerCheck(List<LockMoveItem> items, Map<String, ServerAnswer> answers) => [
  for (final item in items)
    if (!item.needsServerCheck)
      item
    else
      switch (answers[item.remoteId]) {
        ServerAnswer.holds => item._with(onServer: true),
        ServerAnswer.alreadyLocked => item._with(onServer: true, locked: true),
        ServerAnswer.inTrash => item._with(failure: LockMoveFailure.inServerTrash),
        null => item._with(failure: LockMoveFailure.notConfirmed),
      },
];

/// Applies the lock's result to every item it covered.
///
/// An item the server locked but the phone's records did not take keeps its phone copy.
List<LockMoveItem> settleLock(List<LockMoveItem> items, {required bool serverLocked, bool recorded = true}) => [
  for (final item in items)
    if (!item.canLock)
      item
    else if (!serverLocked)
      item._with(failure: LockMoveFailure.lockFailed)
    else if (!recorded)
      item._with(locked: true, failure: LockMoveFailure.lockedButNotRecorded)
    else
      item._with(locked: true),
];

/// The phone copies that may be removed: only those of items whose upload and lock the server confirmed.
List<String> phoneCopiesToRemove(List<LockMoveItem> items) => [
  for (final item in items)
    if (item.onServer && item.locked && item.failure == null) ?item.localId,
];

/// What a move to the locked folder came to, in counts of items.
///
/// [moved] are locked with no copy left on the phone; [lockedStillOnPhone] are locked but kept their
/// phone copy, as when the user refused Android's prompt; [notMoved] were not locked, by the step that
/// stopped them.
typedef LockMoveSummary = ({int moved, int lockedStillOnPhone, Map<LockMoveFailure, int> notMoved});

LockMoveSummary summariseLockMove(List<LockMoveItem> items, Set<String> removedLocalIds) {
  var moved = 0;
  var lockedStillOnPhone = 0;
  final notMoved = <LockMoveFailure, int>{};
  for (final item in items) {
    if (item.locked) {
      if (item.failure == null && (item.localId == null || removedLocalIds.contains(item.localId))) {
        moved++;
      } else {
        lockedStillOnPhone++;
      }
      continue;
    }
    final failure =
        item.failure ??
        (item.needsUpload
            ? LockMoveFailure.uploadFailed
            : item.needsServerCheck
            ? LockMoveFailure.notConfirmed
            : LockMoveFailure.lockFailed);
    notMoved[failure] = (notMoved[failure] ?? 0) + 1;
  }
  return (moved: moved, lockedStillOnPhone: lockedStillOnPhone, notMoved: notMoved);
}

extension LockMoveSummaryMessage on LockMoveSummary {
  bool get isComplete => lockedStillOnPhone == 0 && notMoved.isEmpty;

  /// The one message shown at the end of the move.
  String get message {
    String items(int count) => count == 1 ? '1 item' : '$count items';
    String isAre(int count) => count == 1 ? 'is' : 'are';

    return [
      if (notMoved.containsKey(LockMoveFailure.cancelled)) 'Cancelled.',
      if (moved > 0 || isComplete) 'Moved ${items(moved)} to the locked folder.',
      if (lockedStillOnPhone > 0)
        '${items(lockedStillOnPhone)} ${isAre(lockedStillOnPhone)} locked on the server but still on the phone.',
      for (final MapEntry(key: failure, value: count) in notMoved.entries)
        '${items(count)} ${switch (failure) {
          LockMoveFailure.uploadFailed => 'could not be uploaded',
          LockMoveFailure.cancelled => count == 1 ? 'was not moved' : 'were not moved',
          LockMoveFailure.notConfirmed => 'could not be confirmed on the server',
          LockMoveFailure.inServerTrash => "${isAre(count)} in the server's trash",
          LockMoveFailure.lockFailed => 'could not be locked',
          LockMoveFailure.lockedButNotRecorded => 'could not be recorded as locked',
        }} and ${isAre(count)} still on the phone.',
    ].join(' ');
  }
}
