import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/utils/made_by.dart';

void main() {
  test('Lightroom is named by its Software or CreatorTool, whatever the version and platform', () {
    for (final software in [
      'Adobe Lightroom 9.4.3 (Android)',
      'Adobe Lightroom 7.0 (iOS)',
      'Adobe Lightroom',
      'Adobe Photoshop Lightroom 6.7 (Macintosh)',
      'Adobe Photoshop Lightroom Classic 13.4 (Macintosh)',
    ]) {
      expect(editAppOf(software), EditApp.lightroom, reason: software);
    }
  });

  test('another photo editor is an edit app, but its file is no Lightroom export', () {
    for (final software in [
      'Adobe Photoshop 25.3 (Macintosh)',
      'Snapseed 2.0',
      'Google',
      'VSCO Android Version: v258 (16075)',
      'Capture One 16 Macintosh',
      'darktable 5.2.1',
      'DxO PhotoLab 9.4',
      'paint.net 5.0',
    ]) {
      expect(editAppOf(software), EditApp.other, reason: software);
      expect(
        isAppEdit(name: 'P1000123.jpg', software: software),
        true,
        reason: software,
      );
      expect(
        isLightroomExport(name: 'P1000123.jpg', software: software),
        false,
        reason: software,
      );
    }
    expect(isAppEdit(name: 'P1000123.dng', software: 'DxO PureRAW 4'), false);
  });

  test('a camera, a copy Google made, a converter or nothing is no edit app', () {
    for (final software in [
      null,
      '',
      'HDR+ 1.0.888945374zd',
      'Picasa',
      'google/sailfish/sailfish:10',
      'Adobe DNG Converter 16.0',
      'MediaTek Camera Application',
      'Digital Camera X-T5 Ver1.00',
    ]) {
      expect(editAppOf(software), isNull, reason: software);
    }
  });
}
