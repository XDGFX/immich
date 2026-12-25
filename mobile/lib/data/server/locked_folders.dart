import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/server/api_repository.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart' hide AssetVisibility;
import 'package:immich_mobile/extensions/asset_extensions.dart';
import 'package:immich_mobile/providers/api.provider.dart';
import 'package:openapi/api.dart';

final lockedFoldersApiRepositoryProvider = Provider(
  (ref) => LockedFoldersApiRepository(ref.watch(apiServiceProvider).viewApi),
);

/// The server's folders, for the files in the locked folder.
class LockedFoldersApiRepository extends ApiRepository {
  final ViewsApi _api;

  const LockedFoldersApiRepository(this._api);

  /// Every folder that has a locked file directly in it.
  Future<List<String>> getPaths() => checkNull(_api.getUniqueOriginalPaths(visibility: AssetVisibility.locked));

  /// The locked files directly in the folder at [path].
  Future<List<RemoteAsset>> getAssets(String path) async {
    final assets = await checkNull(_api.getAssetsByOriginalPath(path, visibility: AssetVisibility.locked));
    return [for (final asset in assets) asset.toDto()];
  }
}
