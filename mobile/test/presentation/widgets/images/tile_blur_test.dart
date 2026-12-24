import 'dart:ui' as ui;

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/presentation/widgets/images/tile_blur.dart';

// The landscape hash of native/crates/native_core/tests/thumbhash.rs, and its expected pixels
const _landscape = '3PcNNYSFeXh/d3eld0iHZoZgVwh2';
const _size = ui.Size(32, 23);
const _pixels = {
  (0, 0): [48, 83, 154],
  (29, 1): [109, 123, 156],
  (1, 11): [84, 92, 96],
  (20, 11): [143, 144, 141],
  (30, 10): [164, 161, 153],
  (1, 22): [98, 84, 35],
  (30, 22): [79, 60, 13],
};

// The mesh interpolates between its points, where the decoder evaluates each pixel
const _tolerance = 16;

void main() {
  test('paints the colours the full decoder gives', () async {
    final recorder = ui.PictureRecorder();
    ui.Canvas(recorder).drawVertices(tileBlur(_landscape, ui.Offset.zero & _size)!, ui.BlendMode.dst, ui.Paint());
    final image = await recorder.endRecording().toImage(_size.width.toInt(), _size.height.toInt());
    final bytes = (await image.toByteData())!;

    for (final MapEntry(key: (x, y), value: expected) in _pixels.entries) {
      final start = (y * _size.width.toInt() + x) * 4;
      for (var i = 0; i < 3; i++) {
        expect(bytes.getUint8(start + i), closeTo(expected[i], _tolerance), reason: 'channel $i of pixel $x,$y');
      }
    }
  });

  test('has nothing to paint for what is not a thumbhash', () {
    for (final hash in ['', 'AAAA', 'not base64!', '3PcNNYSF']) {
      expect(tileBlur(hash, ui.Offset.zero & _size), isNull, reason: hash);
    }
  });
}
