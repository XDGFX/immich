import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';

const stackLabelRaw = 'RAW';
const stackLabelEdit = 'EDIT';

// Lightroom names a repeat export of one RAW "… (1).jpg", "… (2).jpg" and so on.
final _repeatExport = RegExp(r' \((\d+)\)\.[^.]+$');

int _exportNumber(String name) => int.tryParse(_repeatExport.firstMatch(name)?.group(1) ?? '') ?? 0;

String _format(String name) {
  final dot = name.lastIndexOf('.');
  final extension = dot <= 0 ? '' : name.substring(dot + 1).toUpperCase();
  return extension == 'JPEG' ? 'JPG' : extension;
}

/// What each file of a stack is, in the order of [names]: [stackLabelRaw], [stackLabelEdit] for a Lightroom export
/// of the stack's RAW, with its place from the second export on, and otherwise the file's format.
List<String> stackLabels(List<String> names) {
  final kinds = names.map(classifyPhotoName).toList(growable: false);
  final hasRaw = kinds.any((kind) => kind.isRaw);
  final exports = [
    for (final (index, kind) in kinds.indexed)
      if (hasRaw && kind.isLightroomExport) index,
  ];
  exports.sort((a, b) {
    final byNumber = _exportNumber(names[a]).compareTo(_exportNumber(names[b]));
    return byNumber != 0 ? byNumber : a.compareTo(b);
  });

  return [
    for (final (index, name) in names.indexed)
      if (kinds[index].isRaw)
        stackLabelRaw
      else
        switch (exports.indexOf(index)) {
          -1 => _format(name),
          0 => stackLabelEdit,
          final place => '$stackLabelEdit ${place + 1}',
        },
  ];
}

/// The labels the viewer's stack strip shows for [names]: none while [PersonalSetting.stackStripLabels] is off.
List<String> stackStripLabels(List<String> names, PersonalSettings settings) =>
    settings[.stackStripLabels] ? stackLabels(names) : List.filled(names.length, '');
