import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';

const stackLabelRaw = 'RAW';
const stackLabelEdit = 'EDIT';

/// A file of a stack: [exportedAt] is when Lightroom saved it, null for a file Lightroom did not export.
typedef StackFile = ({String name, DateTime? exportedAt});

String _format(String name) {
  final dot = name.lastIndexOf('.');
  final extension = dot <= 0 ? '' : name.substring(dot + 1).toUpperCase();
  return extension == 'JPEG' ? 'JPG' : extension;
}

/// What each of [files] is, in their order: [stackLabelRaw], [stackLabelEdit] for a Lightroom export, numbered from
/// the second export Lightroom saved, and otherwise the file's format.
List<String> stackLabels(List<StackFile> files) {
  final exports = [
    for (final (index, file) in files.indexed)
      if (file.exportedAt != null) index,
  ];
  exports.sort((a, b) {
    final bySavedTime = files[a].exportedAt!.compareTo(files[b].exportedAt!);
    return bySavedTime != 0 ? bySavedTime : a.compareTo(b);
  });

  return [
    for (final (index, file) in files.indexed)
      switch (exports.indexOf(index)) {
        -1 when classifyPhotoName(file.name).isRaw => stackLabelRaw,
        -1 => _format(file.name),
        0 => stackLabelEdit,
        final place => '$stackLabelEdit ${place + 1}',
      },
  ];
}

/// The labels the viewer's stack strip shows for [files]: none while [PersonalSetting.stackStripLabels] is off.
List<String> stackStripLabels(List<StackFile> files, PersonalSettings settings) =>
    settings[.stackStripLabels] ? stackLabels(files) : List.filled(files.length, '');
