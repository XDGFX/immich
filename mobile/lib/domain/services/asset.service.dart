import 'package:immich_mobile/domain/models/album/local_album.model.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/asset_edit.model.dart';
import 'package:immich_mobile/domain/models/exif.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/domain/models/tag.model.dart';
import 'package:immich_mobile/domain/utils/device_copy.dart';
import 'package:immich_mobile/domain/utils/lightroom_target.dart';
import 'package:immich_mobile/domain/utils/made_by.dart';
import 'package:immich_mobile/domain/utils/shot_stack.dart';
import 'package:immich_mobile/entities/store.entity.dart';
import 'package:immich_mobile/extensions/platform_extensions.dart';
import 'package:immich_mobile/infrastructure/repositories/local_asset.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/personal_settings.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/remote_asset.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/remote_exif.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/trashed_local_asset.repository.dart';
import 'package:immich_mobile/platform/media_file_api.g.dart';
import 'package:immich_mobile/repositories/asset_api.repository.dart';
import 'package:immich_mobile/repositories/asset_media.repository.dart';
import 'package:immich_mobile/utils/option.dart';
import 'package:logging/logging.dart';
import 'package:maplibre_gl/maplibre_gl.dart';
import 'package:path/path.dart' as p;

/// How long after its upload a photo is still stacked with its shot when the attempt at upload missed it.
const stackRetryWindow = Duration(days: 7);

/// Formats without an orientation the server could change, so it keeps a turn as an edit and the phone's file as it is.
const _unturnableExtensions = {'.png', '.webp', '.jxl', '.bmp', '.mkv', '.webm', '.avi'};

enum RotateResult {
  /// The file itself was turned, everywhere it is.
  file,

  /// The server turns the picture it shows and keeps the file.
  edit,

  /// The file was turned on the server only.
  phoneCopyUnchanged,

  /// Android was not allowed to change the phone's copy, so nothing was turned.
  refused,
}

class AssetService {
  static final _log = Logger('AssetService');

  final RemoteAssetRepository _remoteRepository;
  final RemoteExifRepository _exifRepository;
  final LocalAssetRepository _localRepository;
  final AssetApiRepository _apiRepository;
  final AssetMediaRepository _mediaRepository;
  final TrashedLocalAssetRepository _trashedLocalRepository;
  final MediaFileApi _mediaFileApi;

  const AssetService({
    required this._remoteRepository,
    required this._exifRepository,
    required this._localRepository,
    required this._apiRepository,
    required this._mediaRepository,
    required this._trashedLocalRepository,
    required this._mediaFileApi,
  });

  Future<BaseAsset?> getAsset(BaseAsset asset) {
    final id = asset is LocalAsset ? asset.id : (asset as RemoteAsset).id;
    return asset is LocalAsset ? _localRepository.get(id) : _remoteRepository.get(id);
  }

  Stream<BaseAsset?> watchAsset(BaseAsset asset) {
    final id = asset is LocalAsset ? asset.id : (asset as RemoteAsset).id;
    return asset is LocalAsset ? _localRepository.watch(id) : _remoteRepository.watch(id);
  }

  Future<List<LocalAsset?>> getLocalAssetsByChecksum(String checksum) {
    return _localRepository.getByChecksum(checksum);
  }

  /// The phone's copy of [asset] when no checksum links them yet: the one file of that name. See [deviceCopyByName].
  Future<LocalAsset?> getLocalCopyByName(BaseAsset asset) async {
    return deviceCopyByName(asset, await _localRepository.getByName(asset.name));
  }

  Future<List<RemoteAsset>> getAllRemoteAssetDebugByChecksum(String checksum) {
    return _remoteRepository.getAllDebugForChecksum(checksum);
  }

  Future<RemoteAsset?> getRemoteAsset(String id) {
    return _remoteRepository.get(id);
  }

  Future<List<RemoteAsset>> getStack(RemoteAsset asset) async {
    if (asset.stackId == null) {
      return const [];
    }

    final stack = await _remoteRepository.getStackChildren(asset);
    return [asset, ...stack];
  }

  Stream<ExifInfo?> watchExif(BaseAsset asset) {
    if (!asset.hasRemote) {
      return Stream.value(null);
    }

    final id = asset is LocalAsset ? asset.remoteId! : (asset as RemoteAsset).id;
    return _remoteRepository.watchExif(id);
  }

  Future<List<(String, String)>> getPlaces(String userId) {
    return _remoteRepository.getPlaces(userId);
  }

  Future<(int local, int remote)> getAssetCounts() async {
    return (await _localRepository.getCount(), await _remoteRepository.getCount());
  }

  Future<int> getLocalHashedCount() {
    return _localRepository.getHashedCount();
  }

  Future<List<LocalAlbum>> getSourceAlbums(String localAssetId, {BackupSelection? backupSelection}) {
    return _localRepository.getSourceAlbums(localAssetId, backupSelection: backupSelection);
  }

  Future<void> restoreTrash(List<String> remoteIds) async {
    if (remoteIds.isEmpty) {
      return;
    }

    await _apiRepository.restoreTrash(remoteIds);
    await _remoteRepository.restoreTrash(remoteIds);
  }

  Future<void> stack(String userId, List<String> remoteIds) async {
    if (remoteIds.isEmpty) {
      return;
    }

    final stack = await _apiRepository.stack(remoteIds);
    await _remoteRepository.stack(userId, stack);
  }

  Future<void> unstack(List<String> stackIds) async {
    if (stackIds.isEmpty) {
      return;
    }

    await _remoteRepository.unStack(stackIds);
    await _apiRepository.unStack(stackIds);
  }

  Future<void> update(
    List<String> remoteIds, {
    Option<bool> isFavorite = const .none(),
    Option<AssetVisibility> visibility = const .none(),
    Option<LatLng> location = const .none(),
    Option<String> dateTime = const .none(),
  }) async {
    if (remoteIds.isEmpty) {
      return;
    }

    final parsedDateTime = dateTime.map((dt) => DateTime.parse(dt));
    final offset = RegExp(r'[+-]\d{2}:\d{2}$').firstMatch(dateTime.unwrapOrNull ?? '')?.group(0);

    await _apiRepository.update(
      remoteIds,
      isFavorite: isFavorite,
      visibility: visibility,
      location: location,
      dateTimeOriginal: dateTime,
    );
    await _remoteRepository.updateAssets(
      remoteIds,
      isFavorite: isFavorite,
      visibility: visibility,
      createdAt: parsedDateTime,
    );
    await _exifRepository.updateExif(
      remoteIds,
      location: location,
      dateTimeOriginal: parsedDateTime,
      timeZone: .fromNullable(offset).map((o) => 'UTC$o'),
    );
  }

  Future<void> trash(List<String> remoteIds) async {
    if (remoteIds.isEmpty) {
      return;
    }

    await _apiRepository.delete(remoteIds, false);
    await _remoteRepository.trash(remoteIds);
  }

  Future<void> delete(List<String> remoteIds) async {
    if (remoteIds.isEmpty) {
      return;
    }

    await _apiRepository.delete(remoteIds, true);
    await _remoteRepository.deleteAssets(remoteIds);
  }

  Future<void> applyEdits(String remoteId, List<AssetEdit> edits) async {
    if (edits.isEmpty) {
      await _apiRepository.removeEdits(remoteId);
    } else {
      await _apiRepository.editAsset(remoteId, edits);
    }
  }

  /// Turns the original file on the server and then, by the same bytes, the phone's copy of it.
  /// Calls [onStart] once nothing is left to ask.
  Future<RotateResult> rotate(RemoteAsset asset, {required bool clockwise, void Function()? onStart}) async {
    final checksum = asset.checksum;
    final isFileTurned = !asset.isEdited && !_unturnableExtensions.contains(p.extension(asset.name).toLowerCase());
    final copies = CurrentPlatform.isAndroid && isFileTurned && checksum != null
        ? (await _localRepository.getByChecksum(checksum)).nonNulls.map((copy) => copy.id).toList()
        : const <String>[];
    // Asked first, so that a refusal does not leave the phone and the server with different files.
    if (copies.isNotEmpty && !await _mediaFileApi.requestWrite(copies)) {
      return .refused;
    }
    onStart?.call();

    final rotation = await _apiRepository.rotate(asset.id, clockwise ? 90 : 270);
    if (rotation.patches.isEmpty) {
      return .edit;
    }

    final patched = <String, PatchedMedia>{};
    for (final id in copies) {
      try {
        patched[id] = await _mediaFileApi.patch(id, rotation.patches, rotation.checksum);
      } catch (error, stack) {
        _log.severe('Failed to turn the phone copy $id of ${asset.id}', error, stack);
      }
    }
    if (patched.isNotEmpty) {
      await _localRepository.applyQuarterTurn(remoteId: asset.id, checksum: rotation.checksum, copies: patched);
    }
    return patched.length == copies.length ? .file : .phoneCopyUnchanged;
  }

  Future<int> deleteLocal(List<String> localIds, {bool trash = true}) async {
    if (localIds.isEmpty) {
      return 0;
    }

    final deletedIds = await _mediaRepository.deleteAll(localIds, trash: trash);
    if (deletedIds.isEmpty) {
      return 0;
    }

    if (trash && CurrentPlatform.isAndroid && Store.get(StoreKey.manageLocalMediaAndroid, false)) {
      await _trashedLocalRepository.applyTrashedAssets(deletedIds);
    } else {
      await _localRepository.deleteAssets(deletedIds);
    }
    return deletedIds.length;
  }

  Future<LocalAsset?> getLocalAsset(String id) {
    return _localRepository.get(id);
  }

  Future<List<Tag>> getTags(String assetId) {
    return _apiRepository.getAssetTags(assetId);
  }

  Future<void> stackEditedUpload(String localId, String remoteId, String? checksum) async {
    // a manual upload of an asset that was never hashed has no checksum yet, so we need to fetch it from the server
    final uploadedChecksum = checksum ?? await _apiRepository.getChecksum(remoteId);
    try {
      // previous_checksum still points at the version the server had before this upload
      final previousId = await _localRepository.getPreviousRemoteId(localId);
      if (previousId != null && previousId != remoteId) {
        await _apiRepository.stack([remoteId, previousId]);
      }
    } finally {
      // the upload went through even when the stack call did not, so this version is the new base
      await _localRepository.updatePreviousChecksum(localId, uploadedChecksum);
    }
  }

  Future<void> stackShotUpload(String remoteId, String name, {PersonalSettings? settings}) async {
    final current = settings ?? PersonalSettingsRepository.current;
    final stackCameraFiles = current[PersonalSetting.stackRawWithJpg];
    final stackExports = current[PersonalSetting.stackLightroomExports];
    final hasCameraName = shotKey(name) != null;
    final uploadedByLightroom =
        stackExports &&
        (await _localRepository.getByName(name)).any((asset) => editAppOf(asset.software) == EditApp.lightroom);
    if (!uploadedByLightroom && !(hasCameraName && (stackCameraFiles || stackExports))) {
      return;
    }

    final members = <String, ShotMember>{};
    final savedTimes = <String, DateTime>{};
    Future<void> include(Iterable<String> ids) async {
      final found = await Future.wait(ids.where((id) => !members.containsKey(id)).toSet().map(_shotMemberOrNull));
      final kept = [
        for (final member in found)
          if (member != null && !member.isTrashed) member,
      ];
      members.addAll({for (final member in kept) member.id: member});
      savedTimes.addAll(await _localRepository.getLightroomSavedTimes(kept.map((member) => member.checksum)));
    }

    bool isExport(ShotMember member) => savedTimes.containsKey(member.checksum);
    String? cameraKeyOf(ShotMember member) => isExport(member) ? null : shotKey(member.name);

    await include([remoteId]);
    final uploaded = members[remoteId];
    if (uploaded == null) {
      return;
    }

    // Lightroom dates an export with its RAW's capture time, to the millisecond.
    if (stackExports && isExport(uploaded)) {
      await include(
        await _ownedIds(
          _remoteRepository.getOwnedTakenAt(uploaded.takenAt),
          () => _apiRepository.searchTakenAt(uploaded.takenAt),
          uploaded.ownerId,
          members.keys,
        ),
      );
    }
    for (final key in members.values.map(cameraKeyOf).nonNulls.toSet()) {
      final prefix = shotNamePrefix(key);
      await include(
        await _ownedIds(
          _remoteRepository.getOwnedByNamePrefix(prefix),
          () => _apiRepository.searchByFileName(prefix),
          uploaded.ownerId,
          members.keys,
        ),
      );
    }
    final cameraFiles = members.values.where((member) => cameraKeyOf(member) != null).toList();
    if (stackExports) {
      for (final takenAt in cameraFiles.map((file) => file.takenAt).toSet()) {
        await include(
          await _ownedIds(
            _remoteRepository.getOwnedTakenAt(takenAt),
            () => _apiRepository.searchTakenAt(takenAt),
            uploaded.ownerId,
            members.keys,
          ),
        );
      }
    }

    final exports = members.values.where(isExport).toList();
    if (stackExports && exports.isNotEmpty) {
      final exportTimes = {for (final export in exports) export.takenAt};
      final shotFiles = members.values
          .where((member) => cameraKeyOf(member) != null || (!isExport(member) && exportTimes.contains(member.takenAt)))
          .toList();
      final withExports = shotFiles.isEmpty ? null : exportStack([...exports, ...shotFiles], savedTimes);
      if (withExports != null) {
        await _apiRepository.stack(withExports.ids);
        if (withExports.unheart.isNotEmpty) {
          await _apiRepository.update(withExports.unheart, isFavorite: const .some(false));
        }
      }
      return;
    }

    final cameraPartners = cameraFiles.where((file) => file.id != remoteId).toList();
    if (!stackCameraFiles || cameraKeyOf(uploaded) == null || cameraPartners.isEmpty) {
      return;
    }
    final ids = shotStackAssetIds(uploaded, cameraPartners);
    if (ids != null) {
      await _apiRepository.stack(ids);
    }
  }

  /// Stacks the recent uploads that [stackShotUpload] missed, as when the app was closed or lost the server.
  ///
  /// A shot whose files are in more than one stack is left alone: they were stacked by hand.
  Future<void> stackMissedShots({PersonalSettings? settings}) async {
    final current = settings ?? PersonalSettingsRepository.current;
    if (!current[PersonalSetting.stackRawWithJpg] && !current[PersonalSetting.stackLightroomExports]) {
      return;
    }

    final uploads = await _remoteRepository.getUnstackedUploads(DateTime.now().subtract(stackRetryWindow));
    final exports = await _localRepository.getLightroomSavedTimes(uploads.map((upload) => upload.checksum).nonNulls);
    final tried = <String>{};
    for (final upload in uploads) {
      if (tried.contains(upload.id)) {
        continue;
      }
      final key = shotKey(upload.name);
      final List<RemoteAsset> shot;
      if (exports.containsKey(upload.checksum)) {
        shot = await _remoteRepository.getOwnedTakenAt(upload.createdAt);
      } else if (key != null) {
        shot = await _remoteRepository.getOwnedByNamePrefix(shotNamePrefix(key));
      } else {
        continue;
      }
      final stacks = shot.map((file) => file.stackId).nonNulls.toSet();
      if (shot.every((file) => file.id == upload.id) || stacks.length > 1) {
        continue;
      }
      tried.addAll(shot.map((file) => file.id));
      try {
        await stackShotUpload(upload.id, upload.name, settings: current);
      } catch (error, stack) {
        // one shot the server refuses must not keep the rest from stacking
        _log.warning('Failed to stack the shot of ${upload.id}', error, stack);
      }
    }
  }

  /// My assets [onPhone] finds, or when the phone knows of none beyond [known], those the server finds.
  Future<List<String>> _ownedIds(
    Future<List<RemoteAsset>> onPhone,
    Future<List<({String id, String name, String ownerId, bool isHidden})>> Function() onServer,
    String ownerId,
    Iterable<String> known,
  ) async {
    final phoneIds = [for (final asset in await onPhone) asset.id];
    if (phoneIds.any((id) => !known.contains(id))) {
      return phoneIds;
    }
    // the server rows may not have synced to the phone yet
    return [
      for (final asset in await onServer())
        if (asset.ownerId == ownerId && !asset.isHidden) asset.id,
    ];
  }

  Future<ShotMember?> _shotMemberOrNull(String id) async {
    try {
      return await _apiRepository.getShotMember(id);
    } catch (_) {
      // a phone row the server has since deleted; the rest of the shot still stacks
      return null;
    }
  }
}
