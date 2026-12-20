import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/utils/lock_move.dart';

import '../../unit/factories/local_asset_factory.dart';
import '../../unit/factories/remote_asset_factory.dart';

const _me = 'me';

final _phoneOnly = LocalAssetFactory.create(id: 'phone-only');
final _phoneOnly2 = LocalAssetFactory.create(id: 'phone-only-2');
final _serverOnly = RemoteAssetFactory.create(id: 'server-only', ownerId: _me);
final _merged = RemoteAssetFactory.create(id: 'merged', ownerId: _me, localId: 'merged-phone');
final _mergedSeenFromPhone = LocalAssetFactory.create(id: 'device-album-file', remoteId: 'device-album-server');

/// Runs the plan with every upload, check and lock going through, apart from what is overridden.
List<LockMoveItem> _run(
  List<LockMoveItem> plan, {
  Map<String, String> uploads = const {},
  Set<String> uploadErrors = const {},
  bool cancelled = false,
  Map<String, ServerAnswer>? answers,
  bool serverLocks = true,
  bool recorded = true,
}) {
  final uploaded = settleUploads(plan, uploads, failedLocalIds: uploadErrors, cancelled: cancelled);
  final checked = settleServerCheck(uploaded, answers ?? {for (final item in uploaded) ?item.remoteId: .holds});
  return settleLock(checked, serverLocked: serverLocks, recorded: recorded);
}

List<String?> _lockedIds(List<LockMoveItem> items) => [
  for (final item in items)
    if (item.locked) item.remoteId,
];

void _expectSummary(
  LockMoveSummary summary, {
  required int moved,
  int lockedStillOnPhone = 0,
  Map<LockMoveFailure, int> notMoved = const {},
}) {
  expect((summary.moved, summary.lockedStillOnPhone), (moved, lockedStillOnPhone));
  expect(summary.notMoved, notMoved);
}

void main() {
  group('planLockMove', () {
    test('uploads phone-only files, locks everything of mine, and removes each phone copy once locked', () {
      final plan = planLockMove([_phoneOnly, _serverOnly, _merged, _mergedSeenFromPhone], _me);

      expect(
        [
          for (final item in plan)
            if (item.needsUpload) item.localId,
        ],
        ['phone-only'],
      );

      final done = _run(plan, uploads: {'phone-only': 'uploaded'});

      expect(_lockedIds(done), ['uploaded', 'server-only', 'merged', 'device-album-server']);
      expect(phoneCopiesToRemove(done), ['phone-only', 'merged-phone', 'device-album-file']);
    });

    test('every server copy is checked on the server, whatever the phone records say', () {
      final plan = planLockMove([_mergedSeenFromPhone, _merged, _serverOnly], _me);

      expect(
        [
          for (final item in plan)
            if (item.needsServerCheck) item.remoteId,
        ],
        ['device-album-server', 'merged', 'server-only'],
      );
    });

    test("leaves out someone else's, already locked and trashed assets", () {
      final plan = planLockMove([
        RemoteAssetFactory.create(ownerId: 'partner', localId: 'partner-phone'),
        RemoteAssetFactory.create(ownerId: _me, visibility: .locked, localId: 'locked-phone'),
        RemoteAssetFactory.create(ownerId: _me, deletedAt: DateTime(2026), localId: 'trashed-phone'),
      ], _me);

      expect(plan, isEmpty);
    });
  });

  group('outcome', () {
    test('everything through: all moved', () {
      final done = _run(planLockMove([_phoneOnly, _merged], _me), uploads: {'phone-only': 'uploaded'});
      final summary = summariseLockMove(done, phoneCopiesToRemove(done).toSet());

      _expectSummary(summary, moved: 2);
      expect(summary.isComplete, isTrue);
    });

    test('a failed upload is neither locked nor removed; the rest go on', () {
      final done = _run(planLockMove([_phoneOnly, _phoneOnly2], _me), uploads: {'phone-only-2': 'uploaded'});
      final removed = phoneCopiesToRemove(done);

      expect(removed, ['phone-only-2']);
      _expectSummary(summariseLockMove(done, removed.toSet()), moved: 1, notMoved: {LockMoveFailure.uploadFailed: 1});
    });

    test('a failed lock removes nothing', () {
      final done = _run(
        planLockMove([_phoneOnly, _merged], _me),
        uploads: {'phone-only': 'uploaded'},
        serverLocks: false,
      );

      expect(phoneCopiesToRemove(done), isEmpty);
      expect(summariseLockMove(done, const {}).notMoved, {LockMoveFailure.lockFailed: 2});
    });

    test("locked on the server but not in the phone's records: counted locked, phone copy kept", () {
      final done = _run(planLockMove([_merged], _me), recorded: false);

      expect(phoneCopiesToRemove(done), isEmpty);
      _expectSummary(summariseLockMove(done, const {}), moved: 0, lockedStillOnPhone: 1);
    });

    test('a duplicate upload goes on when the server holds it outside the trash', () {
      final done = _run(planLockMove([_phoneOnly], _me), uploads: {'phone-only': 'existing'});

      expect(phoneCopiesToRemove(done), ['phone-only']);
    });

    test("a duplicate in the server's trash is not locked or removed", () {
      final done = _run(
        planLockMove([_phoneOnly, _phoneOnly2], _me),
        uploads: {'phone-only': 'in-trash', 'phone-only-2': 'fine'},
        answers: {'in-trash': .inTrash, 'fine': .holds},
      );

      expect(_lockedIds(done), ['fine']);
      expect(phoneCopiesToRemove(done), ['phone-only-2']);
      expect(summariseLockMove(done, {'phone-only-2'}).notMoved, {LockMoveFailure.inServerTrash: 1});
    });

    test('a server asset the phone thinks is live but the server has trashed is not locked or removed', () {
      final done = _run(planLockMove([_merged], _me), answers: {'merged': .inTrash});

      expect(_lockedIds(done), isEmpty);
      expect(phoneCopiesToRemove(done), isEmpty);
    });

    test('an asset the server says is already locked counts as locked, and its phone copy goes', () {
      final done = _run(planLockMove([_mergedSeenFromPhone], _me), answers: {'device-album-server': .alreadyLocked});

      expect(phoneCopiesToRemove(done), ['device-album-file']);
      _expectSummary(summariseLockMove(done, {'device-album-file'}), moved: 1);
    });

    test('an asset the server gives no answer for is not locked or removed', () {
      final done = _run(planLockMove([_mergedSeenFromPhone], _me), answers: const {});

      expect(phoneCopiesToRemove(done), isEmpty);
      expect(summariseLockMove(done, const {}).notMoved, {LockMoveFailure.notConfirmed: 1});
    });

    test('a refused deletion leaves the items locked but on the phone', () {
      final done = _run(planLockMove([_phoneOnly, _merged], _me), uploads: {'phone-only': 'uploaded'});

      final summary = summariseLockMove(done, const {});

      _expectSummary(summary, moved: 0, lockedStillOnPhone: 2);
      expect(summary.isComplete, isFalse);
    });

    test('cancelling part-way locks and removes what was uploaded; an upload that had failed stays failed', () {
      final done = _run(
        planLockMove([_phoneOnly, _phoneOnly2, LocalAssetFactory.create(id: 'errored'), _serverOnly], _me),
        uploads: {'phone-only': 'uploaded'},
        uploadErrors: {'errored'},
        cancelled: true,
      );
      final removed = phoneCopiesToRemove(done);

      expect(removed, ['phone-only']);
      _expectSummary(
        summariseLockMove(done, removed.toSet()),
        moved: 2,
        notMoved: {LockMoveFailure.cancelled: 1, LockMoveFailure.uploadFailed: 1},
      );
    });

    test('an item a step never reached is reported at that step', () {
      final plan = planLockMove([_phoneOnly, _merged], _me);

      expect(summariseLockMove(plan, const {}).notMoved, {
        LockMoveFailure.uploadFailed: 1,
        LockMoveFailure.notConfirmed: 1,
      });
    });
  });
}
