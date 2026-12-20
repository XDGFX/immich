import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/providers/infrastructure/places_centre.provider.dart';
import 'package:immich_mobile/providers/tab.provider.dart';
import 'package:immich_mobile/widgets/map/map_thumbnail.dart';

/// The map on the Library page's Places card, centred on a place picked afresh on each visit.
class PlacesCardMap extends ConsumerWidget {
  const PlacesCardMap({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // The Library tab stays alive between visits, so coming back to it is what starts a new pick.
    ref.listen(tabProvider, (previous, next) {
      if (next == TabEnum.library && previous != TabEnum.library) {
        ref.invalidate(placesCardCentreProvider);
      }
    });

    final centre = ref.watch(placesCardCentreProvider);
    // Hold the map back until the pick is known, so it never shows the stock spot first.
    if (!centre.hasValue && !centre.hasError) {
      return const SizedBox.expand();
    }

    final pick = centre.valueOrNull;
    final target = pick ?? kPlacesCardStockCentre;
    return MapThumbnail(
      key: ValueKey(target),
      zoom: pick == null ? kPlacesCardStockZoom : kPlacesCardPlaceZoom,
      centre: target,
      showAttribution: false,
      themeMode: context.isDarkTheme ? ThemeMode.dark : ThemeMode.light,
    );
  }
}
