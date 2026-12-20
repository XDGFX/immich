import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/utils/photo_kind.dart';

const _shot = 'PXL_20250101_120000000';
const _cover = '$_shot.RAW-01.COVER.jpg';
const _raw = '$_shot.RAW-02.ORIGINAL.dng';
const _export = '$_shot.RAW-02.ORIGINAL.jpg';

PhotoKind _kind(
  String name, {
  bool isVideo = false,
  bool isMotionPhoto = false,
  bool isFavorite = false,
  bool isEdited = false,
  List<String> stackNames = const [],
  int stackIndex = -1,
}) => photoKind(
  name,
  isVideo: isVideo,
  isMotionPhoto: isMotionPhoto,
  isFavorite: isFavorite,
  isEdited: isEdited,
  stackNames: stackNames,
  stackIndex: stackIndex,
);

void main() {
  group('format', () {
    final expected = <String, (PhotoFormat, String)>{
      'DSCF0001.RAF': (.raw, 'RAW'),
      '_DSC0001.arw': (.raw, 'RAW'),
      'IMG_0001.CR3': (.raw, 'RAW'),
      'P1000001.RW2': (.raw, 'RAW'),
      'DSC_0001.NEF': (.raw, 'RAW'),
      _raw: (.raw, 'RAW'),
      _cover: (.jpg, 'JPG'),
      'holiday.JPEG': (.jpg, 'JPG'),
      'IMG_0001.HEIC': (.heic, 'HEIC'),
      'IMG_0001.heif': (.heic, 'HEIC'),
      'Screenshot.png': (.png, 'PNG'),
      'sticker.webp': (.other, 'WEBP'),
      'layers.psd': (.other, 'PSD'),
      'scan.dng.jpg': (.jpg, 'JPG'),
      'no-extension': (.other, 'PHOTO'),
      '.dng': (.other, 'PHOTO'),
    };

    for (final MapEntry(key: name, value: (format, formatName)) in expected.entries) {
      test('of "$name" is $formatName', () {
        final kind = _kind(name);
        expect((kind.format, kind.formatName), (format, formatName));
      });
    }

    test('of a video is video whatever its name, with no traits', () {
      final kind = _kind('$_shot.NIGHT.mp4', isVideo: true, isEdited: true);
      expect((kind.format, kind.formatName), (PhotoFormat.video, 'VIDEO'));
      expect(kind.traits, isEmpty);
    });
  });

  group('traits', () {
    test('a plain photo has none', () {
      expect(_kind('$_shot.jpg').traits, isEmpty);
    });

    test("a Lightroom export is edited when it is a favourite or stacked on its RAW, and not otherwise", () {
      expect(_kind(_export, isFavorite: true).traits, [PhotoTrait.edited]);
      expect(_kind(_export, stackNames: [_cover, _raw, _export], stackIndex: 2).traits, [PhotoTrait.edited]);
      expect(_kind(_export).traits, isEmpty);
      expect(_kind(_export, stackNames: [_cover, _export], stackIndex: 1).traits, isEmpty);
    });

    test("a photo edited in Immich's editor is edited", () {
      expect(_kind('$_shot.jpg', isEdited: true).traits, [PhotoTrait.edited]);
    });

    test('a motion photo is motion', () {
      expect(_kind('$_shot.MP.jpg', isMotionPhoto: true).traits, [PhotoTrait.motion]);
    });

    test("the camera's modes come from the name", () {
      expect(_kind('$_shot.PANO.jpg').traits, [PhotoTrait.panorama]);
      expect(_kind('$_shot.NIGHT.jpg').traits, [PhotoTrait.night]);
      expect(_kind('$_shot.PORTRAIT-01.COVER.jpg').traits, [PhotoTrait.portrait]);
      expect(_kind('$_shot.LONG_EXPOSURE-01.COVER.jpg').traits, [PhotoTrait.longExposure]);
    });

    test('traits come in the order of PhotoTrait', () {
      final kind = _kind('$_shot.NIGHT.RAW-02.ORIGINAL.jpg', isFavorite: true, isMotionPhoto: true);
      expect(kind.traits, [PhotoTrait.edited, PhotoTrait.motion, PhotoTrait.night]);
    });
  });

  group('stack place', () {
    test('is the place counted from one, and the stack size', () {
      expect(_kind(_raw, stackNames: [_cover, _raw, _export], stackIndex: 1).stackPlace, (place: 2, count: 3));
    });

    test('is absent outside a stack, alone in one, or off its end', () {
      expect(_kind(_raw).stackPlace, isNull);
      expect(_kind(_raw, stackNames: [_raw], stackIndex: 0).stackPlace, isNull);
      expect(_kind(_raw, stackNames: [_cover, _raw], stackIndex: -1).stackPlace, isNull);
      expect(_kind(_raw, stackNames: [_cover, _raw], stackIndex: 2).stackPlace, isNull);
    });

    test('is kept for a video in a stack', () {
      expect(_kind('clip.mp4', isVideo: true, stackNames: [_cover, 'clip.mp4'], stackIndex: 1).stackPlace, (
        place: 2,
        count: 2,
      ));
    });
  });
}
