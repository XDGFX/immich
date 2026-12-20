import 'package:collection/collection.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';

const _mimeTypes = {
  'dng': 'image/x-adobe-dng',
  'rw2': 'image/x-panasonic-rw2',
  'jpg': 'image/jpeg',
  'jpeg': 'image/jpeg',
  'png': 'image/png',
  'heic': 'image/heic',
  'heif': 'image/heif',
  'avif': 'image/avif',
  'webp': 'image/webp',
  'gif': 'image/gif',
  'tif': 'image/tiff',
  'tiff': 'image/tiff',
};

String _extension(String name) {
  final dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.substring(dot + 1).toLowerCase();
}

bool isRawName(String name) => classifyPhotoName(name).isRaw;

String imageMimeType(String name) => _mimeTypes[_extension(name)] ?? 'image/*';

/// What the files of one Pixel RAW+JPEG shot share: the name up to ".RAW-". Null for any other name.
String? shotKey(String name) {
  final end = name.indexOf('.RAW-');
  return end <= 0 ? null : name.substring(0, end);
}

/// How the name of every file of the shot [key] starts.
String shotNamePrefix(String key) => '$key.RAW-';

/// The asset "Edit in LR" opens for [shown], or null when it offers nothing.
///
/// [stack] is every member of the stack [shown] belongs to, empty when it is not stacked.
BaseAsset? lightroomTarget(
  BaseAsset shown, {
  List<BaseAsset> stack = const [],
  List<BaseAsset> deviceAssets = const [],
}) {
  if (!shown.isImage) {
    return null;
  }
  if (isRawName(shown.name)) {
    return shown;
  }
  if (stack.isNotEmpty) {
    return stack.firstWhereOrNull((asset) => isRawName(asset.name)) ?? shown;
  }

  final key = shotKey(shown.name);
  if (key == null) {
    return shown;
  }
  return deviceAssets.firstWhereOrNull((asset) => isRawName(asset.name) && shotKey(asset.name) == key) ?? shown;
}
