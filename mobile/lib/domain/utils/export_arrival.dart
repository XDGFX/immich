import 'package:immich_mobile/domain/utils/lightroom_export_time.dart';

/// Whether a Lightroom export that a resume finds is cued in the timeline and by a chip.
const cueArrivingExports = true;

/// How recently a file must have been added to the phone to count as just exported.
const exportArrivalWindow = Duration(minutes: 10);

/// A file in one of the phone's albums: [addedAt] is when the file was written, the closest the database has to when
/// it was added.
typedef DeviceFile = ({String id, String name, Iterable<String> albumNames, DateTime addedAt});

/// The ids among [after], newest first, that are Lightroom exports a sync has just found: not in [known] before it, and
/// added within [exportArrivalWindow] of [now], so that a first sync over old exports finds none.
List<String> justArrivedExports(Iterable<DeviceFile> after, {required Set<String> known, required DateTime now}) {
  final arrived =
      after
          .where(
            (file) =>
                !known.contains(file.id) &&
                isLightroomExportIn(file.name, file.albumNames) &&
                now.difference(file.addedAt) <= exportArrivalWindow,
          )
          .toList()
        ..sort((a, b) => b.addedAt.compareTo(a.addedAt));
  return [for (final file in arrived) file.id];
}

/// What the chip says for [count] exports arriving at once.
String exportArrivalText(int count) => count == 1 ? 'Edit added' : '$count edits added';
