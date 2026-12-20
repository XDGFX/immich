import 'package:immich_mobile/domain/utils/photo_name.dart';

enum PhotoFormat { raw, jpg, heic, png, video, other }

/// In the order the viewer lists them.
enum PhotoTrait { edited, motion, panorama, night, portrait, longExposure }

/// What kind of file a photo is: its format, named as the viewer shows it, what else is true of it, and its place
/// in its stack when it has one.
typedef PhotoKind = ({
  PhotoFormat format,
  String formatName,
  List<PhotoTrait> traits,
  ({int place, int count})? stackPlace,
});

const _formatNames = {
  PhotoFormat.raw: 'RAW',
  PhotoFormat.jpg: 'JPG',
  PhotoFormat.heic: 'HEIC',
  PhotoFormat.png: 'PNG',
  PhotoFormat.video: 'VIDEO',
};

const _unknownFormatName = 'PHOTO';

const _formatsByExtension = {
  'jpg': PhotoFormat.jpg,
  'jpeg': PhotoFormat.jpg,
  'heic': PhotoFormat.heic,
  'heif': PhotoFormat.heic,
  'png': PhotoFormat.png,
};

const _traitsByCameraMode = {
  CameraMode.panorama: PhotoTrait.panorama,
  CameraMode.night: PhotoTrait.night,
  CameraMode.portrait: PhotoTrait.portrait,
  CameraMode.longExposure: PhotoTrait.longExposure,
};

/// The kind of the file [name]. [stackNames] are the names of its stack's files in the strip's order, and
/// [stackIndex] is its own place among them.
PhotoKind photoKind(
  String name, {
  required bool isVideo,
  required bool isMotionPhoto,
  required bool isFavorite,
  required bool isEdited,
  List<String> stackNames = const [],
  int stackIndex = -1,
}) {
  final stackPlace = stackNames.length > 1 && stackIndex >= 0 && stackIndex < stackNames.length
      ? (place: stackIndex + 1, count: stackNames.length)
      : null;
  if (isVideo) {
    return (format: .video, formatName: _formatNames[PhotoFormat.video]!, traits: const [], stackPlace: stackPlace);
  }

  final classified = classifyPhotoName(name);
  final dot = name.lastIndexOf('.');
  final extension = dot <= 0 ? '' : name.substring(dot + 1).toLowerCase();
  final format = classified.isRaw ? PhotoFormat.raw : _formatsByExtension[extension] ?? PhotoFormat.other;
  final formatName = _formatNames[format] ?? (extension.isEmpty ? _unknownFormatName : extension.toUpperCase());

  // Other files carry the same name as a Lightroom export; the owner's exports are favourites or stacked on the RAW.
  final stackHasRaw = stackNames.any((stackName) => classifyPhotoName(stackName).isRaw);
  final isLightroomEdit = classified.isLightroomExport && (isFavorite || stackHasRaw);
  final cameraTrait = _traitsByCameraMode[classified.cameraMode];

  return (
    format: format,
    formatName: formatName,
    traits: [if (isEdited || isLightroomEdit) PhotoTrait.edited, if (isMotionPhoto) PhotoTrait.motion, ?cameraTrait],
    stackPlace: stackPlace,
  );
}
