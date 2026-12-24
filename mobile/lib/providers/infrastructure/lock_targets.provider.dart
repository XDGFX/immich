import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/services/lock_targets.service.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';

final lockTargetsServiceProvider = Provider((ref) {
  final db = ref.watch(driftProvider);
  return LockTargetsService(db.remoteAssetRepository, db.localAssetRepository, db.timelineRepository);
});
