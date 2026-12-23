import 'package:collection/collection.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/darkroom.model.dart';
import 'package:immich_mobile/domain/models/user.model.dart';
import 'package:immich_mobile/domain/services/remote_album.service.dart';
import 'package:immich_mobile/domain/utils/darkroom_window.dart';
import 'package:immich_mobile/infrastructure/repositories/darkroom.repository.dart';
import 'package:uuid/uuid.dart';

/// What the darkroom opens on: the photos around the one it was opened from, and the shoot that photo is in, if any.
typedef DarkroomOpening = ({
  DarkroomWindow window,
  String? anchorShotId,
  DarkroomShoot? shoot,
  Set<String> members,
  Set<String> sent,
});

class DarkroomService {
  static const batchSize = 400;

  // Enough batches to reach any shoot a person would put together, without loading a whole library for a broken one.
  static const _maxBatchesToCoverShoot = 25;

  final DarkroomRepository _repository;
  final RemoteAlbumService _albumService;

  const DarkroomService(this._repository, this._albumService);

  /// The photos around [asset], and the shoot it is in. A photo in no shoot starts a new one, not yet saved, of its
  /// own group.
  Future<DarkroomOpening> open(String ownerId, BaseAsset asset) async {
    var window = await _withOlder(ownerId, DarkroomWindow.empty, from: asset.createdAt.add(_tick));
    window = await _withNewer(ownerId, window, from: asset.createdAt);

    final anchor = window.shotOf(darkroomKeys(asset));
    final shoot = anchor == null ? null : await _repository.findShootWith(anchor.keys);
    if (shoot == null) {
      final group = anchor == null ? null : window.groups.firstWhereOrNull((group) => group.shots.contains(anchor));
      return (
        window: window,
        anchorShotId: anchor?.id,
        shoot: null,
        members: {for (final shot in group?.shots ?? const <DarkroomShot>[]) ...shot.keys},
        sent: const <String>{},
      );
    }

    final range = await _repository.getTakenRange(shoot.id);
    if (range != null) {
      for (var i = 0; i < _maxBatchesToCoverShoot && !window.reachedStart; i++) {
        if (!window.oldest!.isAfter(range.first)) {
          break;
        }
        window = await older(ownerId, window);
      }
      for (var i = 0; i < _maxBatchesToCoverShoot && !window.reachedEnd; i++) {
        if (!window.newest!.isBefore(range.last)) {
          break;
        }
        window = await newer(ownerId, window);
      }
    }

    return (
      window: window,
      anchorShotId: anchor?.id,
      shoot: shoot,
      members: await _repository.getMembers(shoot.id),
      sent: await _repository.getSent(shoot.id),
    );
  }

  Future<DarkroomWindow> older(String ownerId, DarkroomWindow window) =>
      _withOlder(ownerId, window, from: window.oldest ?? DateTime.now());

  Future<DarkroomWindow> newer(String ownerId, DarkroomWindow window) =>
      _withNewer(ownerId, window, from: window.newest ?? DateTime.now());

  Future<DarkroomWindow> _withOlder(String ownerId, DarkroomWindow window, {required DateTime from}) async {
    final batch = await _repository.getFiles(ownerId, from: from, direction: .older, limit: batchSize);
    return window.withOlder(batch, isFull: batch.length >= batchSize);
  }

  Future<DarkroomWindow> _withNewer(String ownerId, DarkroomWindow window, {required DateTime from}) async {
    final batch = await _repository.getFiles(ownerId, from: from, direction: .newer, limit: batchSize);
    return window.withNewer(batch, isFull: batch.length >= batchSize);
  }

  /// Saves [members] as the whole of [shoot], making the shoot first when it is new.
  Future<DarkroomShoot> saveMembers(DarkroomShoot? shoot, Set<String> members) async {
    final saved = shoot ?? (id: const Uuid().v4(), albumId: null, customName: null);
    if (shoot == null) {
      await _repository.createShoot(saved.id);
    }
    await _repository.setMembers(saved.id, members);
    return saved;
  }

  Future<DarkroomShoot> setCustomName(DarkroomShoot shoot, String? name) async {
    await _repository.setCustomName(shoot.id, name);
    return (id: shoot.id, albumId: shoot.albumId, customName: name);
  }

  Future<void> recordSent(DarkroomShoot shoot, Iterable<DarkroomShot> shots, {required DateTime at}) =>
      _repository.addSent(shoot.id, {for (final shot in shots) ...shot.keys}, at);

  /// Brings the shoot's album in line with it: named [name], holding [included] and none of [excluded]. Makes the
  /// album when the shoot has none yet, or its album has gone.
  Future<DarkroomShoot> syncAlbum(
    DarkroomShoot shoot, {
    required String name,
    required UserDto owner,
    required Iterable<DarkroomShot> included,
    required Iterable<DarkroomShot> excluded,
  }) async {
    final wanted = included.map(_albumAssetId).nonNulls.toSet();
    final albumId = shoot.albumId;
    final album = albumId == null ? null : await _albumService.get(albumId);
    if (album == null) {
      final created = await _albumService.createAlbum(title: name, owner: owner, assetIds: wanted.toList());
      await _repository.setAlbum(shoot.id, created.id);
      return (id: shoot.id, albumId: created.id, customName: shoot.customName);
    }

    final current = (await _albumService.getAssets(album.id)).map((asset) => asset.id).toSet();
    final toAdd = wanted.difference(current);
    final toRemove = excluded.expand((shot) => shot.remoteIds).toSet().intersection(current).difference(wanted);
    if (toAdd.isNotEmpty) {
      await _albumService.addAssets(albumId: album.id, assetIds: toAdd.toList());
    }
    if (toRemove.isNotEmpty) {
      await _albumService.removeAssets(albumId: album.id, assetIds: toRemove.toList());
    }
    if (album.name != name) {
      await _albumService.updateAlbum(album.id, name: name);
    }
    return shoot;
  }
}

// The original's server copy stands for its shot in the album, or another of its files when the original is only on
// the phone so far.
String? _albumAssetId(DarkroomShot shot) => shot.original.asset.remoteId ?? shot.remoteIds.firstOrNull;

const _tick = Duration(milliseconds: 1);
