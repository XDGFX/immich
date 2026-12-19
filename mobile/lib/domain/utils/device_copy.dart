import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';

/// How far the phone's capture time may be from the server's: the phone keeps whole seconds, and gives the time the
/// file was written when it cannot read the capture time.
const deviceCopyTimeTolerance = Duration(minutes: 1);

/// The phone's copy of [asset] among [sameName], every file on the phone with exactly its name.
///
/// For a file the phone has not hashed, which has no checksum to match on. Null unless the name is that of one file.
LocalAsset? deviceCopyByName(BaseAsset asset, List<LocalAsset> sameName) {
  if (sameName.length != 1) {
    return null;
  }
  final candidate = sameName.single;
  final checksum = candidate.checksum;
  final isOtherFile = checksum != null && asset.checksum != null && checksum != asset.checksum;
  final sameMoment = candidate.createdAt.difference(asset.createdAt).abs() <= deviceCopyTimeTolerance;
  return candidate.type == asset.type && sameMoment && !isOtherFile ? candidate : null;
}
