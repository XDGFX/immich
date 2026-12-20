import 'package:collection/collection.dart';
import 'package:immich_mobile/domain/utils/made_by.dart';

/// How far from the time in an export's name its shot's own files are looked for; merged_asset.drift uses the same.
const shotFileWindow = Duration(minutes: 10);

/// How close to the time in an export's name a camera JPG of another name counts as its shot's: Lightroom can name an
/// export a few milliseconds off its shot. merged_asset.drift uses the same.
const shotFileNear = Duration(seconds: 1);

/// The part of a Pixel name that names its shot, `PXL_yyyyMMdd_HHmmssSSS`.
String pixelShotOf(String name) => name.substring(0, 22);

/// Of [files], the one that is [exportName]'s shot's camera file: one of its shot's name, else a camera JPG within
/// [shotFileNear] of the time in the name. Null when none is.
T? shotFileOf<T>(
  String exportName,
  Iterable<T> files, {
  required String Function(T) name,
  required DateTime Function(T) createdAt,
}) {
  final named = pixelNameInstant(exportName);
  if (named == null) {
    return null;
  }
  final shot = pixelShotOf(exportName);
  bool isOriginal(T file) => name(file).startsWith('$shot.RAW-01.') || name(file) == '$shot.RAW-02.ORIGINAL.dng';
  bool isNear(T file) =>
      RegExp(r'^PXL_\d{8}_\d{9}\.RAW-01\.').hasMatch(name(file)) &&
      createdAt(file).difference(named).abs() <= shotFileNear;
  return files.firstWhereOrNull(isOriginal) ?? files.firstWhereOrNull(isNear);
}

final _pixelName = RegExp(r'^PXL_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})(\d{3})');

/// The UTC instant a Pixel camera writes into its file names, `PXL_yyyyMMdd_HHmmssSSS…`; null for any other name.
DateTime? pixelNameInstant(String name) {
  final match = _pixelName.firstMatch(name);
  if (match == null) {
    return null;
  }
  final [year, month, day, hour, minute, second, millisecond] = [for (var i = 1; i <= 7; i++) int.parse(match[i]!)];
  final instant = DateTime.utc(year, month, day, hour, minute, second, millisecond);
  return instant.month == month && instant.day == day ? instant : null;
}

/// One of the camera's own files of a shot: when it was taken, and the wall clock there when the server has read it.
typedef ShotFile = ({DateTime createdAt, DateTime? localDateTime});

/// The date and time, with its UTC offset, to show for a Lightroom export: its shot's, not what Android dated it.
///
/// The server's copy of the shot ([onServer]) knows the wall clock where it was taken; failing that, a copy on the
/// phone ([onPhone]) or the name give the instant, shown in the phone's zone as for any file on the phone. Null when
/// the file is not a Lightroom export, or nothing dates it.
(DateTime, Duration)? lightroomExportShotTime(
  String name, {
  required String? software,
  ShotFile? onServer,
  ShotFile? onPhone,
}) {
  if (!isLightroomExport(name: name, software: software)) {
    return null;
  }

  final shot = onServer ?? onPhone;
  final wallClock = shot?.localDateTime;
  if (shot != null && wallClock != null) {
    final offset = Duration(minutes: wallClock.difference(shot.createdAt).inSeconds ~/ 60);
    return (shot.createdAt.toUtc().add(offset), offset);
  }

  final instant = shot?.createdAt ?? pixelNameInstant(name);
  if (instant == null) {
    return null;
  }
  final local = instant.toLocal();
  return (local, local.timeZoneOffset);
}
