import 'package:drift/drift.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/domain/utils/places_centre.dart';

extension PlacePositionsQuery on Drift {
  /// The exif coordinates of the given server assets, by asset id; assets without both are left out.
  Future<Map<String, PlacePosition>> placePositions(List<String> assetIds) async {
    if (assetIds.isEmpty) {
      return const {};
    }

    final exif = remoteExifEntity;
    final query = exif.selectOnly()
      ..addColumns([exif.assetId, exif.latitude, exif.longitude])
      ..where(exif.assetId.isIn(assetIds) & exif.latitude.isNotNull() & exif.longitude.isNotNull());

    return {
      for (final row in await query.get())
        row.read(exif.assetId)!: (latitude: row.read(exif.latitude)!, longitude: row.read(exif.longitude)!),
    };
  }
}
