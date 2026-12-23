import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';

const _shot = 'PXL_20250101_120000000';

PhotoName _name({bool raw = false, CameraMode? mode}) => (isRaw: raw, cameraMode: mode);

void main() {
  final expected = <String, PhotoName>{
    // the camera's RAW pair
    '$_shot.RAW-01.COVER.jpg': _name(),
    '$_shot.RAW-01.jpg': _name(),
    '$_shot.RAW-02.ORIGINAL.dng': _name(raw: true),
    '$_shot.RAW-02.ORIGINAL.DNG': _name(raw: true),
    '$_shot.RAW-02.ORIGINAL (1).dng': _name(raw: true),

    // RAW files from other cameras, and names that only mention one
    'DSCF0001.RAF': _name(raw: true),
    '_DSC0001.arw': _name(raw: true),
    'RAW.jpg': _name(),
    'dng': _name(),
    '.dng': _name(),
    'scan.dng.jpg': _name(),
    'layers.psd': _name(),

    // JPEGs named after the camera's RAW, as Lightroom names its exports
    '$_shot.RAW-02.ORIGINAL.jpg': _name(),
    '$_shot.RAW-02.ORIGINAL (1).jpg': _name(),
    '$_shot.NIGHT.RAW-02.ORIGINAL (2).jpg': _name(mode: CameraMode.night),

    // camera modes
    '$_shot.PANO.jpg': _name(mode: CameraMode.panorama),
    '$_shot.LONG_EXPOSURE-01.COVER.jpg': _name(mode: CameraMode.longExposure),
    '$_shot.NIGHT.jpg': _name(mode: CameraMode.night),
    '$_shot.NIGHT.JPG': _name(mode: CameraMode.night),
    '$_shot.PORTRAIT.jpg': _name(mode: CameraMode.portrait),
    '$_shot.PORTRAIT-01.COVER.jpg': _name(mode: CameraMode.portrait),
    '$_shot.NIGHT.RAW-01.COVER.jpg': _name(mode: CameraMode.night),
    '$_shot.NIGHT.RAW-01.jpg': _name(mode: CameraMode.night),
    '$_shot.NIGHT.RAW-02.ORIGINAL.dng': _name(raw: true, mode: CameraMode.night),

    // not camera modes
    '$_shot.jpg': _name(),
    '$_shot.MP.jpg': _name(),
    '$_shot.LONG_EXPOSURE-02.ORIGINAL.jpg': _name(),
    '$_shot.PORTRAIT-02.ORIGINAL.jpg': _name(),
    '$_shot.PORTRAIT.ORIGINAL.jpg': _name(),
    '$_shot.PANORAMA.jpg': _name(),
    '$_shot.NIGHTLY.jpg': _name(),
    '$_shot.night.jpg': _name(),
    '${_shot}_NIGHT.jpg': _name(),
    '$_shot.RAW-01.NIGHT.jpg': _name(),
    'NIGHT.jpg': _name(),
    'holiday.NIGHT.jpg': _name(),
    'PXL_PORTRAIT.jpg': _name(),
    '': _name(),
  };

  for (final MapEntry(key: name, value: classification) in expected.entries) {
    test('classifies "$name"', () {
      expect(classifyPhotoName(name), classification);
    });
  }
}
