import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/providers/infrastructure/asset.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/places_centre.provider.dart';

void main() {
  test('with places from your own photos switched off, the card keeps the stock spot without reading places', () async {
    var placesRead = false;
    final container = ProviderContainer(
      overrides: [
        personalSettingsProvider.overrideWithValue(PersonalSettings.off([.placesFromOwnPhotos])),
        placesProvider.overrideWith((ref) {
          placesRead = true;
          return [];
        }),
      ],
    );
    addTearDown(container.dispose);

    expect(await container.read(placesCardCentreProvider.future), isNull);
    expect(placesRead, isFalse);
  });
}
