import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/utils/capture_time.dart';
import 'package:immich_mobile/providers/infrastructure/asset_viewer/asset.provider.dart';
import 'package:immich_mobile/providers/infrastructure/asset_viewer/lightroom_export_time.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/utils/timezone.dart';

/// The viewer's date and time for [BaseAsset], from what the phone already holds.
final shownTimeProvider = Provider.autoDispose.family<ShownTime, BaseAsset>((ref, asset) {
  final exifInfo = ref.watch(assetExifProvider(asset)).valueOrNull;
  final shotTime = ref.watch(lightroomExportShotTimeProvider(asset)).valueOrNull;
  final whereTaken = ref.watch(personalSettingProvider(PersonalSetting.timesWhereTaken));

  final (wallClock, offset) = shotTime ?? resolveCaptureTime(asset, exifInfo);
  return shownTime(
    wallClock,
    offset,
    whereTaken: whereTaken,
    phoneOffsetAt: (instant) => instant.toLocal().timeZoneOffset,
  );
});
