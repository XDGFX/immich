import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/services/export_time.service.dart';
import 'package:immich_mobile/infrastructure/repositories/export_shot.repository.dart';
import 'package:immich_mobile/providers/infrastructure/asset.provider.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';

final exportTimeServiceProvider = Provider(
  (ref) => ExportTimeService(
    shotRepository: ExportShotRepository(ref.watch(driftProvider)),
    assetService: ref.watch(assetServiceProvider),
  ),
);

/// The UTC offset where the shot of a phone-only Lightroom export was taken; null for any other asset.
final exportShotOffsetProvider = FutureProvider.autoDispose.family<Duration?, BaseAsset>(
  (ref, asset) => ref.watch(exportTimeServiceProvider).shotOffsetOf(asset),
);
