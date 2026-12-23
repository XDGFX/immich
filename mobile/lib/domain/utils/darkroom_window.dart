import 'package:collection/collection.dart';
import 'package:immich_mobile/domain/models/darkroom.model.dart';
import 'package:immich_mobile/domain/utils/darkroom.dart';

/// The stretch of the library the darkroom has loaded, which grows a batch at a time in either direction.
///
/// A full batch can stop part way through a group, so the group at its far end is left for the next batch, unless
/// that would leave nothing new.
class DarkroomWindow {
  final List<DarkroomFile> files;
  final bool reachedStart;
  final bool reachedEnd;
  final List<DarkroomShot> shots;
  final List<DarkroomGroup> groups;

  factory DarkroomWindow(List<DarkroomFile> files, {bool reachedStart = false, bool reachedEnd = false}) {
    final shots = darkroomShots(files);
    return DarkroomWindow._(
      List.unmodifiable(files),
      shots,
      darkroomGroups(shots),
      reachedStart: reachedStart,
      reachedEnd: reachedEnd,
    );
  }

  const DarkroomWindow._(this.files, this.shots, this.groups, {required this.reachedStart, required this.reachedEnd});

  static final empty = DarkroomWindow(const []);

  /// When the oldest file loaded was taken: the next older batch is taken before it.
  DateTime? get oldest => files.map((file) => file.takenAt).minOrNull;

  /// When the newest file loaded was taken: the next newer batch is taken after it.
  DateTime? get newest => files.map((file) => file.takenAt).maxOrNull;

  /// This with [batch], files taken before any here, added. [isFull] is whether the batch held as many as were asked
  /// for, so that older files may remain.
  DarkroomWindow withOlder(List<DarkroomFile> batch, {required bool isFull}) {
    var added = batch;
    if (isFull) {
      final groups = DarkroomWindow([...files, ...batch]).groups;
      if (groups.length >= 2) {
        final boundary = _floorSecond(groups[1].start);
        final kept = batch.where((file) => !file.takenAt.isBefore(boundary)).toList();
        final keepsOwn = files.every((file) => !file.takenAt.isBefore(boundary));
        if (kept.isNotEmpty && keepsOwn) {
          added = kept;
        }
      }
    }
    return DarkroomWindow([...added, ...files], reachedStart: !isFull, reachedEnd: reachedEnd);
  }

  /// This with [batch], files taken after any here, added. [isFull] as for [withOlder].
  DarkroomWindow withNewer(List<DarkroomFile> batch, {required bool isFull}) {
    var added = batch;
    if (isFull) {
      final groups = DarkroomWindow([...files, ...batch]).groups;
      if (groups.length >= 2) {
        final boundary = _floorSecond(groups.last.start);
        final kept = batch.where((file) => file.takenAt.isBefore(boundary)).toList();
        final keepsOwn = files.every((file) => file.takenAt.isBefore(boundary));
        if (kept.isNotEmpty && keepsOwn) {
          added = kept;
        }
      }
    }
    return DarkroomWindow([...files, ...added], reachedStart: reachedStart, reachedEnd: !isFull);
  }

  DarkroomShot? shotOf(Iterable<String> keys) {
    final wanted = keys.toSet();
    return shots.firstWhereOrNull((shot) => shot.keys.any(wanted.contains));
  }
}

DateTime _floorSecond(DateTime time) =>
    DateTime.fromMillisecondsSinceEpoch(time.millisecondsSinceEpoch ~/ 1000 * 1000, isUtc: true);
