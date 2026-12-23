import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/utils/stack_labels.dart';

const _shot = 'PXL_20250101_120000000';
final _firstSave = DateTime.utc(2025, 1, 2, 9);
final _secondSave = DateTime.utc(2025, 1, 2, 10);
final _thirdSave = DateTime.utc(2025, 1, 2, 11);

StackFile _file(String name) => (name: name, exportedAt: null);
StackFile _export(String name, DateTime savedAt) => (name: name, exportedAt: savedAt);

final _cover = _file('$_shot.RAW-01.COVER.jpg');
final _raw = _file('$_shot.RAW-02.ORIGINAL.dng');

void main() {
  test('the strip shows the labels, and none once they are switched off', () {
    expect(stackStripLabels([_cover, _raw], const PersonalSettings()), stackLabels([_cover, _raw]));
    expect(stackStripLabels([_cover, _raw], .off([.stackStripLabels])), ['', '']);
  });

  test('a camera pair with its exports reads JPG, RAW, EDIT and EDIT 2', () {
    final labels = stackLabels([
      _cover,
      _raw,
      _export('$_shot.RAW-02.ORIGINAL.jpg', _firstSave),
      _export('$_shot.RAW-02.ORIGINAL (1).jpg', _secondSave),
    ]);
    expect(labels, ['JPG', 'RAW', stackLabelEdit, '$stackLabelEdit 2']);
  });

  test('exports are numbered in the order Lightroom saved them, wherever they sit in the stack', () {
    final labels = stackLabels([
      _export('c.jpg', _thirdSave),
      _raw,
      _export('b.jpg', _secondSave),
      _export('a.jpg', _firstSave),
    ]);
    expect(labels, ['$stackLabelEdit 3', 'RAW', '$stackLabelEdit 2', stackLabelEdit]);
  });

  test('a Lightroom export is an edit whatever its name, with or without a RAW in the stack', () {
    expect(stackLabels([_export('P1000123.jpg', _firstSave), _file('P1000123.RW2')]), [stackLabelEdit, 'RAW']);
    expect(stackLabels([_file('P1000124.jpg'), _export('P1000124-2.jpg', _firstSave)]), ['JPG', stackLabelEdit]);
  });

  test('a file named as Lightroom names its exports reads as its format when Lightroom did not write it', () {
    expect(stackLabels([_cover, _raw, _file('$_shot.RAW-02.ORIGINAL.jpg')]), ['JPG', 'RAW', 'JPG']);
  });

  test('any other file reads as its format', () {
    final names = ['a.JPEG', 'b.heic', 'c.png', 'd.RW2', 'e.mp4', 'no-extension', '.hidden'];

    expect(stackLabels([for (final name in names) _file(name)]), ['JPG', 'HEIC', 'PNG', 'RAW', 'MP4', '', '']);
  });
}
