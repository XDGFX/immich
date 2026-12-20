import 'dart:math';

typedef PlacePosition = ({double latitude, double longitude});

/// Picks where the Library page's Places card centres: a random place, then that place's photo.
///
/// [places] are (city, asset id) pairs as the Places page lists them, one per city, so a city with
/// thousands of photos is no likelier than one with a single photo. [positions] holds the
/// coordinates of those photos by asset id; a place whose photo has none is skipped. Returns null
/// when no place has a position.
PlacePosition? pickPlacesCentre(List<(String, String)> places, Map<String, PlacePosition> positions, Random random) {
  final candidates = [for (final (_, assetId) in places) ?positions[assetId]];
  if (candidates.isEmpty) {
    return null;
  }
  return candidates[random.nextInt(candidates.length)];
}
