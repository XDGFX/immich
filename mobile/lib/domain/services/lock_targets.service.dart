import 'package:collection/collection.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/infrastructure/repositories/local_asset.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/remote_asset.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';

/// Finds what a move to the locked folder must take along with the selection.
class LockTargetsService {
  final RemoteAssetRepository _remoteRepository;
  final LocalAssetRepository _localRepository;
  final TimelineRepository _timelineRepository;

  const LockTargetsService(this._remoteRepository, this._localRepository, this._timelineRepository);

  /// The [selection] and every other file of its stacks, on the server and on the phone.
  Future<List<BaseAsset>> withStacks(Iterable<BaseAsset> selection, String userId) async {
    final targets = [...selection];
    for (final asset in selection) {
      for (final member in await _stackMembers(asset, userId)) {
        if (!targets.any(member.refersToSameAsset)) {
          targets.add(member);
        }
      }
    }
    return targets;
  }

  Future<List<BaseAsset>> _stackMembers(BaseAsset asset, String userId) async {
    final remoteId = asset.remoteId;
    final remote = asset is RemoteAsset ? asset : (remoteId == null ? null : await _remoteRepository.get(remoteId));
    if (remote != null && remote.ownerId != userId) {
      return const [];
    }
    if (remote == null || remote.stackId == null) {
      return _timelineRepository.phoneShotStack([userId], asset);
    }

    final children = await _remoteRepository.getStackChildren(remote);
    return Future.wait(children.where((child) => !child.isTrashed).map(_withPhoneCopy));
  }

  Future<RemoteAsset> _withPhoneCopy(RemoteAsset asset) async {
    final checksum = asset.checksum;
    if (asset.localId != null || checksum == null) {
      return asset;
    }
    final copies = await _localRepository.getByChecksum(checksum);
    return asset.copyWith(localId: copies.nonNulls.firstOrNull?.id);
  }
}
