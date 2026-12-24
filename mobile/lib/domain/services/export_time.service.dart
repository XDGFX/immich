import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/services/asset.service.dart';
import 'package:immich_mobile/domain/utils/capture_time.dart';
import 'package:immich_mobile/domain/utils/made_by.dart';
import 'package:immich_mobile/infrastructure/repositories/export_shot.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/personal_settings.repository.dart';
import 'package:immich_mobile/utils/option.dart';
import 'package:logging/logging.dart';

/// Gives Lightroom exports the day and time zone of the shot they were made from.
class ExportTimeService {
  final ExportShotRepository _shotRepository;
  final AssetService _assetService;
  final _log = Logger('ExportTimeService');

  ExportTimeService({required this._shotRepository, required this._assetService});

  bool get _isOn => PersonalSettingsRepository.current[PersonalSetting.exportsAtShotTime];

  /// Places the exports that are only on the phone. Needs no server.
  Future<void> placeOnPhone() async {
    if (!_isOn) {
      return;
    }
    try {
      await _shotRepository.placeOnShotDay();
    } catch (error, stack) {
      _log.warning('Failed to place exports on their shots\' days', error, stack);
    }
  }

  /// Corrects the uploaded exports on the server. One it cannot reach stays misplaced, so the next run tries it again.
  Future<void> correctOnServer() async {
    if (!_isOn) {
      return;
    }
    try {
      for (final (:remoteId, :takenAt, :shotOffset) in await _shotRepository.misplacedOnServer()) {
        await _assetService.update([remoteId], dateTime: Option.some(isoWithOffset(takenAt, shotOffset)));
      }
    } catch (error, stack) {
      _log.warning('Failed to correct the time zone of exports on the server', error, stack);
    }
  }

  /// The UTC offset to show a phone-only [asset] in; null for the phone's own.
  Future<Duration?> shotOffsetOf(BaseAsset asset) async {
    if (asset is! LocalAsset || asset.hasRemote || !isLightroomExport(name: asset.name, software: asset.software)) {
      return null;
    }
    return _shotRepository.shotOffsetOf(asset);
  }
}
