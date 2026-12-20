import 'package:immich_mobile/domain/services/local_sync.service.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';

/// Whether a Lightroom export only on the phone takes its shot's time in the main timeline and the detail sheet.
const lightroomExportsAtShotTime = true;

/// How far from the time in an export's name its shot's own files are looked for; merged_asset.drift uses the same.
const shotFileWindow = Duration(minutes: 10);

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

/// Whether [name], in the device albums [albumNames], is a file Lightroom exported from a Pixel RAW.
bool isLightroomExportIn(String name, Iterable<String> albumNames) =>
    albumNames.contains(lightroomExportAlbumName) && classifyPhotoName(name).isLightroomExport;

/// One of the camera's own files of a shot: when it was taken, and the wall clock there when the server has read it.
typedef ShotFile = ({DateTime createdAt, DateTime? localDateTime});

/// The date and time, with its UTC offset, to show for a Lightroom export: its shot's, not what Android dated it.
///
/// The server's copy of the shot ([onServer]) knows the wall clock where it was taken; failing that, a copy on the
/// phone ([onPhone]) or the name give the instant, shown in the phone's zone as for any file on the phone. Null when
/// [name] in [albumNames] is not a Lightroom export, or nothing dates it.
(DateTime, Duration)? lightroomExportShotTime(
  String name, {
  required Iterable<String> albumNames,
  ShotFile? onServer,
  ShotFile? onPhone,
}) {
  if (!isLightroomExportIn(name, albumNames)) {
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
