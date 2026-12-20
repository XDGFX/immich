import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/utils/stack_labels.dart';

const _shot = 'PXL_20250101_120000000';
const _cover = '$_shot.RAW-01.COVER.jpg';
const _raw = '$_shot.RAW-02.ORIGINAL.dng';
const _export = '$_shot.RAW-02.ORIGINAL.jpg';
const _secondExport = '$_shot.RAW-02.ORIGINAL (1).jpg';
const _thirdExport = '$_shot.RAW-02.ORIGINAL (2).jpg';

void main() {
  test('the strip shows the labels, and none once they are switched off', () {
    expect(stackStripLabels([_cover, _raw], const PersonalSettings()), stackLabels([_cover, _raw]));
    expect(stackStripLabels([_cover, _raw], .off([.stackStripLabels])), ['', '']);
  });

  test('a camera pair with its exports reads JPG, RAW, EDIT and EDIT 2', () {
    expect(stackLabels([_cover, _raw, _export, _secondExport]), ['JPG', 'RAW', 'EDIT', 'EDIT 2']);
  });

  test('exports are numbered by Lightroom\'s number, wherever they sit in the stack', () {
    expect(stackLabels([_thirdExport, _raw, _secondExport, _export]), ['EDIT 3', 'RAW', 'EDIT 2', 'EDIT']);
  });

  test('the only export left is plain EDIT, whatever its number', () {
    expect(stackLabels([_secondExport, _raw]), ['EDIT', 'RAW']);
  });

  test('a file with an export\'s name is a JPG in a stack without a RAW', () {
    expect(stackLabels([_cover, _export, _secondExport]), ['JPG', 'JPG', 'JPG']);
  });

  test('any other file reads as its format', () {
    final names = ['a.JPEG', 'b.heic', 'c.png', 'd.RW2', 'e.mp4', 'no-extension', '.hidden'];

    expect(stackLabels(names), ['JPG', 'HEIC', 'PNG', 'RAW', 'MP4', '', '']);
  });
}
