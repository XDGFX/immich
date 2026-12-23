import 'dart:io';

import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/services/asset.service.dart';
import 'package:immich_mobile/domain/utils/lightroom_target.dart';
import 'package:immich_mobile/infrastructure/repositories/lightroom.repository.dart';
import 'package:immich_mobile/platform/connectivity_api.g.dart';
import 'package:immich_mobile/platform/lightroom_api.g.dart';

enum LightroomOutcome { opened, notInstalled, fileMissing, noNetwork, downloadFailed }

/// Fetches the original of [target] to the cache, null when that fails or is cancelled.
typedef OriginalDownload = Future<File?> Function(BaseAsset target, String remoteId);

class LightroomService {
  final AssetService _assetService;
  final LightroomRepository _repository;
  final ConnectivityApi _connectivityApi;

  const LightroomService(this._assetService, this._repository, this._connectivityApi);

  /// Opens the file "Edit in LR" offers for [shown]: its copy on this device, or failing that one from [download].
  Future<LightroomOutcome> open(BaseAsset shown, {required OriginalDownload download}) async {
    final target = await _findTarget(shown);
    if (target == null) {
      return LightroomOutcome.fileMissing;
    }

    final mimeType = imageMimeType(target.name);
    final deviceId = target.localId ?? await _deviceId(target);
    if (deviceId != null) {
      final result = await _repository.openDeviceImage(deviceId, mimeType);
      // The gallery can have lost a file that the local table still lists.
      if (result != LightroomOpenResult.fileMissing) {
        return _outcome(result);
      }
    }

    final remoteId = target.remoteId;
    if (remoteId == null) {
      return LightroomOutcome.fileMissing;
    }
    // The downloader holds a task until a network appears, so offline it would neither finish nor fail.
    if ((await _connectivityApi.getCapabilities()).isEmpty) {
      return LightroomOutcome.noNetwork;
    }

    final file = await download(target, remoteId);
    if (file == null) {
      return LightroomOutcome.downloadFailed;
    }
    return _outcome(await _repository.openCachedFile(file.path, mimeType));
  }

  /// The MediaStore id of the phone's copy of each of [originals], null for one that has to be downloaded.
  Future<List<String?>> deviceCopies(List<BaseAsset> originals) async {
    final ids = [for (final original in originals) original.localId ?? await _deviceId(original)];
    final missing = (await _repository.missingDeviceImages(ids.nonNulls.toList())).toSet();
    return [for (final id in ids) missing.contains(id) ? null : id];
  }

  Future<bool> hasNetwork() async => (await _connectivityApi.getCapabilities()).isNotEmpty;

  /// Hands device images and downloaded files to Lightroom's import, all in one go.
  Future<LightroomOutcome> send({required List<String> mediaIds, required List<String> cachedPaths}) async =>
      _outcome(await _repository.send(mediaIds, cachedPaths));

  Future<BaseAsset?> _findTarget(BaseAsset shown) async {
    final remoteId = shown.remoteId;
    final remote = switch (shown) {
      RemoteAsset() => shown,
      _ => remoteId == null ? null : await _assetService.getRemoteAsset(remoteId),
    };
    final stack = remote == null ? const <RemoteAsset>[] : await _assetService.getStack(remote);
    final key = shotKey(shown.name);
    final deviceAssets = stack.isEmpty && key != null
        ? await _repository.getDeviceAssetsNamedFrom(key)
        : const <LocalAsset>[];

    return lightroomTarget(
      shown,
      stack: stack.where((asset) => !asset.isTrashed).toList(growable: false),
      deviceAssets: deviceAssets,
    );
  }

  // Stack members are read from the server's table and carry no device id.
  Future<String?> _deviceId(BaseAsset target) async {
    final checksum = target.checksum;
    final hashed = checksum == null ? const <LocalAsset?>[] : await _assetService.getLocalAssetsByChecksum(checksum);
    // Only files in albums chosen for backup are hashed, so any other copy is known by its name alone.
    final copy = hashed.nonNulls.firstOrNull ?? await _assetService.getLocalCopyByName(target);
    return copy?.id;
  }
}

LightroomOutcome _outcome(LightroomOpenResult result) => switch (result) {
  LightroomOpenResult.opened => LightroomOutcome.opened,
  LightroomOpenResult.notInstalled => LightroomOutcome.notInstalled,
  LightroomOpenResult.fileMissing => LightroomOutcome.fileMissing,
};
