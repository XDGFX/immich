import 'package:collection/collection.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';

/// A photo file the darkroom reads: the asset, and what the phone's copy and the server's exif say beyond it.
class DarkroomFile {
  final BaseAsset asset;

  /// The app that wrote the file, as RemoteAsset.software or LocalAsset.software: empty for none, null when unknown.
  final String? software;

  /// When the phone's copy was last written, which for a Lightroom export is when Lightroom saved it.
  final DateTime? savedAt;

  final String? place;
  final int? fileSize;

  const DarkroomFile(this.asset, {this.software, this.savedAt, this.place, this.fileSize});

  DateTime get takenAt => asset.createdAt;
}

/// One shot: the files of one press of the shutter, shown as its best original.
class DarkroomShot {
  final DarkroomFile original;

  /// The newest Lightroom export of the shot, if it has one.
  final DarkroomFile? newestExport;

  final List<DarkroomFile> files;

  /// What identifies the shot's files across the phone and the server, as [darkroomKeys] gives them.
  final Set<String> keys;

  const DarkroomShot({required this.original, required this.newestExport, required this.files, required this.keys});

  String get id => darkroomKeys(original.asset).first;

  DateTime get takenAt => original.takenAt;

  Iterable<String> get remoteIds => files.map((file) => file.asset.remoteId).nonNulls;

  @override
  bool operator ==(Object other) => other is DarkroomShot && other.id == id;

  @override
  int get hashCode => id.hashCode;
}

/// Shots taken with no gap of [darkroomGroupGap] or more between them, in the order they were taken.
class DarkroomGroup {
  final List<DarkroomShot> shots;

  const DarkroomGroup(this.shots);

  String get id => shots.first.id;

  DateTime get start => shots.first.takenAt;

  DateTime get end => shots.last.takenAt;

  /// The place most of its shots were taken, null when none is known.
  String? get place {
    final counts = <String, int>{};
    for (final shot in shots) {
      final place = shot.original.place ?? shot.files.map((file) => file.place).nonNulls.firstOrNull;
      if (place != null) {
        counts[place] = (counts[place] ?? 0) + 1;
      }
    }
    return counts.entries.sortedBy<num>((entry) => -entry.value).firstOrNull?.key;
  }
}

/// What a group's toggle shows: every shot in, some left out, or the whole group out.
enum GroupMark { all, some, none }

/// What identifies [asset] across the phone and the server: its server id, its phone id and its checksum.
List<String> darkroomKeys(BaseAsset asset) => [
  if (asset.remoteId case final id?) 'r:$id',
  if (asset.localId case final id?) 'l:$id',
  if (asset.checksum case final checksum?) 'c:$checksum',
];

/// A shoot as the phone keeps it: [albumId] is null until the album has been made, and [customName] is a name typed
/// in place of the automatic one.
typedef DarkroomShoot = ({String id, String? albumId, String? customName});
