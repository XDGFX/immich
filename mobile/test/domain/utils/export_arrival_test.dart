import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/utils/export_arrival.dart';

const _export = 'PXL_20250101_153000123.RAW-02.ORIGINAL.jpg';
const _lightroom = 'Adobe Lightroom 9.4.3 (Android)';
final _now = DateTime.utc(2025, 1, 5, 10);

DeviceFile _file(
  String id, {
  String name = _export,
  String? software = _lightroom,
  Duration age = const Duration(minutes: 1),
}) => (id: id, name: name, software: software, addedAt: _now.subtract(age));

void main() {
  test(
    'a resume syncs and cues exports only while they are shown at once, and syncs without the cue when it is off',
    () {
      expect(resumeExportSync(const PersonalSettings()), ResumeExportSync.syncAndCue);
      expect(resumeExportSync(.off([.cueArrivingExports])), ResumeExportSync.sync);
      expect(resumeExportSync(.off([.lightroomExportsInTimeline])), ResumeExportSync.none);
    },
  );

  group('justArrivedExports', () {
    test('finds an export the sync added just now', () {
      expect(justArrivedExports([_file('new')], known: {}, now: _now), ['new']);
    });

    test('lists several newest first', () {
      final files = [
        _file('older', age: const Duration(minutes: 3)),
        _file('newest', name: 'PXL_20250101_153000123.RAW-02.ORIGINAL (2).jpg'),
        _file('middle', age: const Duration(minutes: 2)),
      ];

      expect(justArrivedExports(files, known: {}, now: _now), ['newest', 'middle', 'older']);
    });

    test('ignores a file the database already had', () {
      expect(justArrivedExports([_file('known')], known: {'known'}, now: _now), isEmpty);
    });

    test('ignores an export added longer ago than the window, as on a first sync', () {
      final old = _file('old', age: exportArrivalWindow + const Duration(seconds: 1));
      final edge = _file('edge', age: exportArrivalWindow);

      expect(justArrivedExports([old, edge], known: {}, now: _now), ['edge']);
    });

    test('finds an export Lightroom saved under another name', () {
      final cover = _file('cover', name: 'PXL_20250101_153000123.RAW-02.ORIGINAL.COVER.jpg');

      expect(justArrivedExports([cover], known: {}, now: _now), ['cover']);
    });

    test('ignores a file Lightroom did not write, and its RAW copies', () {
      final files = [
        _file('camera', name: 'PXL_20250101_153000123.RAW-01.jpg', software: 'HDR+ 1.0.888945374zd'),
        _file('unread', software: null),
        _file('raw', name: 'PXL_20250101_153000123.RAW-02.ORIGINAL.dng'),
      ];

      expect(justArrivedExports(files, known: {}, now: _now), isEmpty);
    });
  });

  test('the chip names one edit, or counts several', () {
    expect(exportArrivalText(1), 'Edit added');
    expect(exportArrivalText(3), '3 edits added');
  });
}
