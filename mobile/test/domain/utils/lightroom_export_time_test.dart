import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/services/local_sync.service.dart';
import 'package:immich_mobile/domain/utils/lightroom_export_time.dart';

const _shot = 'PXL_20250101_153000123';
const _export = '$_shot.RAW-02.ORIGINAL.jpg';
const _inAlbum = [lightroomExportAlbumName];

// 15:30:00.123 UTC, taken where the clock read 23:30 (UTC+8)
final _takenAt = DateTime.utc(2025, 1, 1, 15, 30, 0, 123);
final _onServer = (createdAt: _takenAt, localDateTime: DateTime.utc(2025, 1, 1, 23, 30, 0, 123));

void expectPhoneTime((DateTime, Duration)? shown, DateTime instant) {
  final (dateTime, offset) = shown!;
  expect(dateTime.isAtSameMomentAs(instant), isTrue);
  expect(dateTime.isUtc, isFalse);
  expect(offset, dateTime.timeZoneOffset);
}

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

  group('lightroomExportShotTime', () {
    test('shows the wall clock where the shot was taken, from the server\'s copy', () {
      final phoneElsewhere = (createdAt: _takenAt.add(const Duration(seconds: 1)), localDateTime: null);

      final shown = lightroomExportShotTime(
        _export,
        albumNames: _inAlbum,
        onServer: _onServer,
        onPhone: phoneElsewhere,
      );

      expect(shown, (DateTime.utc(2025, 1, 1, 23, 30, 0, 123), const Duration(hours: 8)));
    });

    test('shows the time of the phone\'s copy of the shot in the phone\'s zone when the server has none', () {
      final onPhone = (createdAt: _takenAt.add(const Duration(seconds: 1)), localDateTime: null);

      expectPhoneTime(lightroomExportShotTime(_export, albumNames: _inAlbum, onPhone: onPhone), onPhone.createdAt);
    });

    test('shows the time in the name when no copy of the shot is found', () {
      expectPhoneTime(lightroomExportShotTime(_export, albumNames: _inAlbum), _takenAt);
    });

    test('treats a repeat export like the first', () {
      const repeat = '$_shot.RAW-02.ORIGINAL (2).jpg';

      expect(lightroomExportShotTime(repeat, albumNames: _inAlbum, onServer: _onServer), (
        DateTime.utc(2025, 1, 1, 23, 30, 0, 123),
        const Duration(hours: 8),
      ));
      expectPhoneTime(lightroomExportShotTime(repeat, albumNames: _inAlbum), _takenAt);
    });

    test('leaves any other file in Lightroom\'s album alone', () {
      for (final name in ['IMG_0001.jpg', '$_shot.RAW-01.COVER.jpg', '$_shot.RAW-02.ORIGINAL.dng']) {
        expect(
          lightroomExportShotTime(name, albumNames: _inAlbum, onServer: _onServer),
          isNull,
          reason: name,
        );
      }
    });

    test('leaves an export\'s name alone outside Lightroom\'s album', () {
      for (final albums in [
        <String>[],
        ['Camera'],
        ['$lightroomExportAlbumName (1)'],
        ['adobelightroom'],
      ]) {
        expect(
          lightroomExportShotTime(_export, albumNames: albums, onServer: _onServer),
          isNull,
          reason: '$albums',
        );
      }
    });
  });
}
