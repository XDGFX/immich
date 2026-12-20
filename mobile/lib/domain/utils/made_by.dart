import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';

enum EditApp { lightroom }

/// What a file says wrote it, and when it says it was taken, read only for a file an app wrote.
typedef MadeBy = ({String software, DateTime? takenAt});

final _editApps = {RegExp(r'^Adobe Lightroom\b'): EditApp.lightroom};

/// The edit app named by a file's EXIF Software or XMP CreatorTool; null for a camera or any other app.
EditApp? editAppOf(String? software) {
  if (software == null || software.isEmpty) {
    return null;
  }
  for (final MapEntry(key: pattern, value: app) in _editApps.entries) {
    if (pattern.hasMatch(software)) {
      return app;
    }
  }
  return null;
}

/// Whether a file is a Lightroom export: Lightroom wrote it, and it is not one of the RAW copies Lightroom keeps.
bool isLightroomExport({required String name, required String? software}) =>
    editAppOf(software) == EditApp.lightroom && !classifyPhotoName(name).isRaw;

/// Whether the app hearts [asset] as it first finds it on the phone.
bool heartsOnArrival(LocalAsset asset, PersonalSettings settings) =>
    settings[PersonalSetting.starLightroomExports] && isLightroomExport(name: asset.name, software: asset.software);
