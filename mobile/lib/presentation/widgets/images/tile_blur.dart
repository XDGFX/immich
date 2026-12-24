import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

/// Points along each side of the mesh a blur is drawn with; the colours between them are interpolated.
const int _kMeshSide = 6;

final Uint16List _meshTriangles = Uint16List.fromList([
  for (var y = 0; y < _kMeshSide - 1; y++)
    for (var x = 0; x < _kMeshSide - 1; x++) ...[
      y * _kMeshSide + x,
      y * _kMeshSide + x + 1,
      (y + 1) * _kMeshSide + x,
      y * _kMeshSide + x + 1,
      (y + 1) * _kMeshSide + x,
      (y + 1) * _kMeshSide + x + 1,
    ],
]);

/// The colours of [thumbHash] over [rect], cropped as [ui.BoxFit.cover] would; null when it is not a thumbhash.
///
/// Unlike ThumbHashProvider's image this is there in the frame that asks for it, which a tile passed at speed needs.
ui.Vertices? tileBlur(String thumbHash, ui.Rect rect) {
  final colors = _meshColors(thumbHash, rect.width / rect.height);
  if (colors == null) {
    return null;
  }
  final positions = Float32List(_kMeshSide * _kMeshSide * 2);
  for (var i = 0; i < _kMeshSide * _kMeshSide; i++) {
    positions[i * 2] = rect.left + rect.width * (i % _kMeshSide) / (_kMeshSide - 1);
    positions[i * 2 + 1] = rect.top + rect.height * (i ~/ _kMeshSide) / (_kMeshSide - 1);
  }
  return ui.Vertices.raw(ui.VertexMode.triangles, positions, colors: colors, indices: _meshTriangles);
}

/// The decoder of https://github.com/evanw/thumbhash, evaluated only at the mesh's points.
Int32List? _meshColors(String thumbHash, double aspectRatio) {
  final Uint8List hash;
  try {
    hash = base64.decode(base64.normalize(thumbHash));
  } on FormatException {
    return null;
  }
  if (hash.length < 5) {
    return null;
  }

  final header = hash[0] | hash[1] << 8 | hash[2] << 16;
  final header2 = hash[3] | hash[4] << 8;
  final hasAlpha = header >> 23 != 0;
  final isLandscape = header2 >> 15 != 0;
  final longSide = hasAlpha ? 5 : 7;
  final shortSide = header2 & 7;
  final lx = isLandscape ? longSide : shortSide;
  final ly = isLandscape ? shortSide : longSide;
  if (lx == 0 || ly == 0) {
    return null;
  }

  var nibble = hasAlpha ? 12 : 10;
  List<(int, int, double)>? channel(int nx, int ny, double scale) {
    final terms = <(int, int, double)>[];
    for (var cy = 0; cy < ny; cy++) {
      for (var cx = cy == 0 ? 1 : 0; cx * ny < nx * (ny - cy); cx++, nibble++) {
        if (nibble >> 1 >= hash.length) {
          return null;
        }
        final value = hash[nibble >> 1] >> ((nibble & 1) << 2) & 15;
        terms.add((cx, cy, (value / 7.5 - 1) * scale));
      }
    }
    return terms;
  }

  final lTerms = channel(math.max(3, lx), math.max(3, ly), (header >> 18 & 31) / 31);
  final pTerms = channel(3, 3, (header2 >> 3 & 63) / 63 * 1.25);
  final qTerms = channel(3, 3, (header2 >> 9 & 63) / 63 * 1.25);
  if (lTerms == null || pTerms == null || qTerms == null) {
    return null;
  }

  final hashAspectRatio = lx / ly;
  final shownWidth = math.min(1.0, aspectRatio / hashAspectRatio);
  final shownHeight = math.min(1.0, hashAspectRatio / aspectRatio);
  List<List<double>> cosines(double shown) => [
    for (var i = 0; i < _kMeshSide; i++)
      [for (var c = 0; c < 7; c++) math.cos(math.pi * c * ((1 - shown) / 2 + shown * i / (_kMeshSide - 1)))],
  ];
  final columns = cosines(shownWidth);
  final rows = cosines(shownHeight);

  final colors = Int32List(_kMeshSide * _kMeshSide);
  for (var i = 0; i < colors.length; i++) {
    final fx = columns[i % _kMeshSide];
    final fy = rows[i ~/ _kMeshSide];
    double at(double average, List<(int, int, double)> terms) {
      var value = average;
      for (final (cx, cy, amount) in terms) {
        value += amount * fx[cx] * fy[cy] * 2;
      }
      return value;
    }

    final l = at((header & 63) / 63, lTerms);
    final p = at((header >> 6 & 63) / 31.5 - 1, pTerms);
    final q = at((header >> 12 & 63) / 31.5 - 1, qTerms);
    final b = l - 2 / 3 * p;
    final r = (3 * l - b + q) / 2;
    final g = r - q;
    int byte(double value) => (value.clamp(0.0, 1.0) * 255).round();
    colors[i] = 0xFF << 24 | byte(r) << 16 | byte(g) << 8 | byte(b);
  }
  return colors;
}
