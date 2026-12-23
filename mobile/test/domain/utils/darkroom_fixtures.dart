import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/darkroom.model.dart';

const lightroom = 'Adobe Lightroom 9.4.3 (Android)';
final morning = DateTime.utc(2026, 3, 14, 9);

/// A photo on the server, [at] after [morning]; [onPhone] gives it a phone copy.
DarkroomFile serverFile(
  String id, {
  Duration at = Duration.zero,
  String? name,
  String? stackId,
  String? software,
  DateTime? savedAt,
  String? place,
  int? fileSize,
  bool onPhone = false,
}) => DarkroomFile(
  RemoteAsset(
    id: id,
    localId: onPhone ? 'phone-$id' : null,
    name: name ?? '$id.jpg',
    ownerId: 'owner',
    checksum: 'checksum-$id',
    type: AssetType.image,
    createdAt: morning.add(at),
    updatedAt: morning.add(at),
    stackId: stackId,
    isEdited: false,
  ),
  software: software,
  savedAt: savedAt,
  place: place,
  fileSize: fileSize,
);

/// A photo only on the phone, [at] after [morning].
DarkroomFile phoneFile(String id, {Duration at = Duration.zero, String? name, String? software, DateTime? savedAt}) =>
    DarkroomFile(
      LocalAsset(
        id: id,
        name: name ?? '$id.jpg',
        checksum: 'checksum-$id',
        type: AssetType.image,
        createdAt: morning.add(at),
        updatedAt: savedAt ?? morning.add(at),
        playbackStyle: AssetPlaybackStyle.image,
        isEdited: false,
      ),
      software: software,
      savedAt: savedAt,
    );
