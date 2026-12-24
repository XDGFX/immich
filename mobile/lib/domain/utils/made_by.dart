import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';

/// [lightroom] is Lightroom on a phone or a computer; [other] is any other app that edits photos.
enum EditApp { lightroom, other }

/// What a file says wrote it, and when it says it was taken, read only for a file an app wrote.
typedef MadeBy = ({String software, DateTime? takenAt});

// Google Photos' editor writes just "Google". Left out: Picasa, which Google writes on the smaller copy it makes of any
// photo.
final _editApps = {
  RegExp(r'^Adobe (Photoshop )?Lightroom\b'): EditApp.lightroom,
  RegExp(
    r'^(Adobe Photoshop|Affinity Photo|Aperture|Capture One|(Corel )?PaintShop|darktable|DxO|Evoto|GIMP|Luminar|ON1|'
    r'Paint\.NET|PhotoScape|Photomator|PicsArt|Pixelmator|Polarr|RawTherapee|SILKYPIX|Snapseed|Topaz|VSCO)\b',
    caseSensitive: false,
  ): EditApp.other,
  RegExp(r'^Google$'): EditApp.other,
};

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

/// Whether a file is an edit of a photo by any edit app, and not a RAW such an app keeps or converts.
bool isAppEdit({required String name, required String? software}) =>
    editAppOf(software) != null && !classifyPhotoName(name).isRaw;

/// Whether the app hearts [asset] as it first finds it on the phone.
bool heartsOnArrival(LocalAsset asset, PersonalSettings settings) =>
    settings[PersonalSetting.starLightroomExports] && isLightroomExport(name: asset.name, software: asset.software);
