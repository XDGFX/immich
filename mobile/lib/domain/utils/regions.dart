import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:immich_mobile/domain/models/search_term.model.dart';

/// A named area with no entry in a photo's location, such as a mountain range or a national park.
class Region {
  final List<String> names;

  /// Outer rings and holes alike, in thousandths of a degree: x, y, x, y.
  final List<Int32List> _rings;
  late final _bounds = _boundsOf(_rings);

  Region(this.names, List<List<int>> rings) : _rings = [for (final ring in rings) Int32List.fromList(ring)];

  bool containsPlace(PhotoPlace place) => switch (place) {
    PhotoPlace(:final latitude?, :final longitude?) => contains(latitude, longitude),
    _ => false,
  };

  /// Whether any of the whole degree up from [latitude] and [longitude] might be in it.
  bool mayReach(int latitude, int longitude) {
    final (left, top, right, bottom) = _bounds;
    return longitude * 1000 <= right &&
        (longitude + 1) * 1000 >= left &&
        latitude * 1000 <= bottom &&
        (latitude + 1) * 1000 >= top;
  }

  bool contains(double latitude, double longitude) {
    final (x, y) = (longitude * 1000, latitude * 1000);
    final (left, top, right, bottom) = _bounds;
    if (x < left || x > right || y < top || y > bottom) {
      return false;
    }

    var inside = false;
    for (final ring in _rings) {
      for (var i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        final (xi, yi, xj, yj) = (ring[i], ring[i + 1], ring[j], ring[j + 1]);
        if ((yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) {
          inside = !inside;
        }
      }
    }
    return inside;
  }

  static (int, int, int, int) _boundsOf(List<Int32List> rings) {
    var (left, top, right, bottom) = (180000, 90000, -180000, -90000);
    for (final ring in rings) {
      for (var i = 0; i < ring.length; i += 2) {
        left = math.min(left, ring[i]);
        right = math.max(right, ring[i]);
        top = math.min(top, ring[i + 1]);
        bottom = math.max(bottom, ring[i + 1]);
      }
    }
    return (left, top, right, bottom);
  }
}

/// Reads what `scripts/build_search_regions.py` writes.
List<Region> decodeRegions(Uint8List compressed) => [
  for (final region in (jsonDecode(utf8.decode(gzip.decode(compressed))) as List).cast<Map<String, dynamic>>())
    Region((region['names'] as List).cast(), [for (final ring in region['rings'] as List) (ring as List).cast()]),
];
