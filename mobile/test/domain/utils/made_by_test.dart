import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/utils/made_by.dart';

void main() {
  test('Lightroom is named by its Software or CreatorTool, whatever the version and platform', () {
    for (final software in ['Adobe Lightroom 9.4.3 (Android)', 'Adobe Lightroom 7.0 (iOS)', 'Adobe Lightroom']) {
      expect(editAppOf(software), EditApp.lightroom, reason: software);
    }
  });

  test('a camera, another app or nothing is no edit app', () {
    for (final software in [null, '', 'HDR+ 1.0.888945374zd', 'Snapseed']) {
      expect(editAppOf(software), isNull, reason: software);
    }
  });
}
