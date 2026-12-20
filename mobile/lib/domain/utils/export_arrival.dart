import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/utils/made_by.dart';

/// What a resume does with Lightroom's album before the full sync: nothing, as stock, unless its exports are always in
/// the timeline; then sync it alone, and cue the exports that sync finds unless [PersonalSetting.cueArrivingExports] is
/// off.
enum ResumeExportSync { none, sync, syncAndCue }

ResumeExportSync resumeExportSync(PersonalSettings settings) =>
    switch ((settings[PersonalSetting.lightroomExportsInTimeline], settings[PersonalSetting.cueArrivingExports])) {
      (false, _) => .none,
      (true, false) => .sync,
      (true, true) => .syncAndCue,
    };

/// How recently a file must have been added to the phone to count as just exported.
const exportArrivalWindow = Duration(minutes: 10);

/// A file on the phone: [software] is the app that wrote it, and [addedAt] when the file was written, the closest the
/// database has to when it was added.
typedef DeviceFile = ({String id, String name, String? software, DateTime addedAt});

/// The ids among [after], newest first, that are Lightroom exports a sync has just found: not in [known] before it, and
/// added within [exportArrivalWindow] of [now], so that a first sync over old exports finds none.
List<String> justArrivedExports(Iterable<DeviceFile> after, {required Set<String> known, required DateTime now}) {
  final arrived =
      after
          .where(
            (file) =>
                !known.contains(file.id) &&
                isLightroomExport(name: file.name, software: file.software) &&
                now.difference(file.addedAt) <= exportArrivalWindow,
          )
          .toList()
        ..sort((a, b) => b.addedAt.compareTo(a.addedAt));
  return [for (final file in arrived) file.id];
}

/// What the chip says for [count] exports arriving at once.
String exportArrivalText(int count) => count == 1 ? 'Edit added' : '$count edits added';
