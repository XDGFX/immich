import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/server/locked_folders.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';

/// The folders that hold locked files. Like their files, they are forgotten once no page shows them.
final lockedFolderPathsProvider = FutureProvider.autoDispose<List<String>>(
  (ref) => ref.watch(lockedFoldersApiRepositoryProvider).getPaths(),
);

/// The locked files directly in a folder, newest first, without any deleted or moved out since.
final lockedFolderAssetsProvider = StreamProvider.autoDispose.family<List<RemoteAsset>, String>((ref, path) async* {
  final remoteAssets = ref.watch(driftProvider).remoteAssetRepository;
  final assets = await ref.watch(lockedFoldersApiRepositoryProvider).getAssets(path)
    ..sort((a, b) => b.createdAt.compareTo(a.createdAt));
  yield* remoteAssets
      .watchDeletedAssetIds(assets.map((asset) => asset.id), AssetVisibility.locked)
      .map((gone) => assets.where((asset) => !gone.contains(asset.id)).toList());
});
