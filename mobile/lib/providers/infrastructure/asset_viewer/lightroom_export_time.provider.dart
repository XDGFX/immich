import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/infrastructure/repositories/lightroom_export_shot.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/user.provider.dart';

/// The shot's date, time and UTC offset for a Lightroom export only on the phone; null for any other asset.
final lightroomExportShotTimeProvider = FutureProvider.autoDispose.family<(DateTime, Duration)?, BaseAsset>((
  ref,
  asset,
) async {
  final userId = ref.watch(currentUserProvider.select((user) => user?.id));
  final atShotTime = ref.watch(personalSettingProvider(PersonalSetting.lightroomExportsAtShotTime));
  if (!atShotTime || asset is! LocalAsset || asset.hasRemote || userId == null) {
    return null;
  }
  return ref.watch(driftProvider).timelineRepository.shotTimeOfExport(asset, userId: userId);
});
