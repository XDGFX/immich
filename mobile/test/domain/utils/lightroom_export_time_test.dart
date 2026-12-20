import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/utils/lightroom_export_time.dart';

const _shot = 'PXL_20250101_153000123';
const _export = '$_shot.RAW-02.ORIGINAL.jpg';
const _lightroom = 'Adobe Lightroom 9.4.3 (Android)';

// 15:30:00.123 UTC, taken where the clock read 23:30 (UTC+8)
final _takenAt = DateTime.utc(2025, 1, 1, 15, 30, 0, 123);
final _onServer = (createdAt: _takenAt, localDateTime: DateTime.utc(2025, 1, 1, 23, 30, 0, 123));

void expectPhoneTime((DateTime, Duration)? shown, DateTime instant) {
  final (dateTime, offset) = shown!;
  expect(dateTime.isAtSameMomentAs(instant), isTrue);
  expect(dateTime.isUtc, isFalse);
  expect(offset, dateTime.timeZoneOffset);
}

typedef File = ({String name, DateTime createdAt});
void main() {
  group('pixelNameInstant', () {
    test('reads the name as UTC', () {
      expect(pixelNameInstant(_export), _takenAt);
      expect(pixelNameInstant('$_shot.NIGHT.RAW-02.ORIGINAL (3).jpg'), _takenAt);
    });

    test('is null for a name without a Pixel time', () {
      expect(pixelNameInstant('IMG_20250101_153000123.jpg'), isNull);
      expect(pixelNameInstant('PXL_2025_12.RAW-02.ORIGINAL.jpg'), isNull);
      expect(pixelNameInstant('PXL_20251340_153000123.RAW-02.ORIGINAL.jpg'), isNull);
    });
  });

  group('shotFileOf', () {
    File? shotFile(String exportName, List<File> files) =>
        shotFileOf(exportName, files, name: (file) => file.name, createdAt: (file) => file.createdAt);

    test("prefers a file of the shot's name, wherever its time", () {
      final named = (name: '$_shot.RAW-02.ORIGINAL.dng', createdAt: _takenAt.add(const Duration(minutes: 5)));
      final near = (name: 'PXL_20250101_153000200.RAW-01.jpg', createdAt: _takenAt);

      expect(shotFile(_export, [near, named]), named);
    });

    test('takes a camera JPG of another name only within shotFileNear of the time in the name', () {
      const offName = 'PXL_20250101_153000223.RAW-01.jpg';
      final camera = (name: '$_shot.RAW-01.COVER.jpg', createdAt: _takenAt);
      final tooFar = (name: '$_shot.RAW-01.COVER.jpg', createdAt: _takenAt.subtract(shotFileNear * 2));

      expect(shotFile(offName, [camera]), camera);
      expect(shotFile(offName, [tooFar]), isNull);
      expect(shotFile(offName, [(name: 'IMG_0001.jpg', createdAt: _takenAt)]), isNull);
    });
  });

  group('lightroomExportShotTime', () {
    test('shows the wall clock where the shot was taken, from the server\'s copy', () {
      final phoneElsewhere = (createdAt: _takenAt.add(const Duration(seconds: 1)), localDateTime: null);

      final shown = lightroomExportShotTime(
        _export,
        software: _lightroom,
        onServer: _onServer,
        onPhone: phoneElsewhere,
      );

      expect(shown, (DateTime.utc(2025, 1, 1, 23, 30, 0, 123), const Duration(hours: 8)));
    });

    test('shows the time of the phone\'s copy of the shot in the phone\'s zone when the server has none', () {
      final onPhone = (createdAt: _takenAt.add(const Duration(seconds: 1)), localDateTime: null);

      expectPhoneTime(lightroomExportShotTime(_export, software: _lightroom, onPhone: onPhone), onPhone.createdAt);
    });

    test('shows the time in the name when no copy of the shot is found', () {
      expectPhoneTime(lightroomExportShotTime(_export, software: _lightroom), _takenAt);
    });

    test('treats a repeat export like the first', () {
      const repeat = '$_shot.RAW-02.ORIGINAL (2).jpg';

      expect(lightroomExportShotTime(repeat, software: _lightroom, onServer: _onServer), (
        DateTime.utc(2025, 1, 1, 23, 30, 0, 123),
        const Duration(hours: 8),
      ));
      expectPhoneTime(lightroomExportShotTime(repeat, software: _lightroom), _takenAt);
    });

    test('dates a Lightroom export whatever its name', () {
      for (final name in ['$_shot.RAW-02.ORIGINAL.COVER.jpg', '$_shot.RAW-01.jpg']) {
        expect(lightroomExportShotTime(name, software: _lightroom, onServer: _onServer), (
          DateTime.utc(2025, 1, 1, 23, 30, 0, 123),
          const Duration(hours: 8),
        ), reason: name);
      }
    });

    test('leaves alone a file Lightroom did not write, and its RAW copies', () {
      for (final software in [null, '', 'HDR+ 1.0.888945374zd']) {
        expect(
          lightroomExportShotTime(_export, software: software, onServer: _onServer),
          isNull,
          reason: software,
        );
      }
      expect(lightroomExportShotTime('$_shot.RAW-02.ORIGINAL.dng', software: _lightroom, onServer: _onServer), isNull);
    });
  });
}
