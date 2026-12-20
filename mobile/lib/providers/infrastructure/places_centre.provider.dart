import 'dart:math';

import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/db/main/query/place_positions.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/utils/places_centre.dart';
import 'package:immich_mobile/providers/infrastructure/asset.provider.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:maplibre_gl/maplibre_gl.dart';

const kPlacesCardStockCentre = LatLng(21.44950, -157.91959);
const kPlacesCardStockZoom = 8.0;
const kPlacesCardPlaceZoom = 10.0;

/// Whether the Places card centres on one of the user's own places rather than the stock spot.
bool placesCardCentresOnOwnPlace(Ref ref) => ref.watch(personalSettingProvider(PersonalSetting.placesFromOwnPhotos));

/// The Places card's centre for this visit to the Library page, or null for the stock spot.
final placesCardCentreProvider = FutureProvider.autoDispose<LatLng?>((ref) async {
  if (!placesCardCentresOnOwnPlace(ref)) {
    return null;
  }

  // read, not watch: a refreshed places list must not move the map mid-visit.
  final places = await ref.read(placesProvider.future);
  final positions = await ref.read(driftProvider).placePositions([for (final (_, assetId) in places) assetId]);

  final pick = pickPlacesCentre(places, positions, Random());
  return pick == null ? null : LatLng(pick.latitude, pick.longitude);
});
