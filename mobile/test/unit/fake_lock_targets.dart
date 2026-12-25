import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/services/lock_targets.service.dart';

/// Adds [stackMates] to every selection.
class FakeLockTargets implements LockTargetsService {
  var stackMates = <BaseAsset>[];

  @override
  Future<List<BaseAsset>> withStacks(Iterable<BaseAsset> selection, String userId) async => [
    ...selection,
    ...stackMates,
  ];
}
