import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/photo_library.model.dart';
import 'package:immich_mobile/domain/models/search_term.model.dart';

void main() {
  final noon = DateTime.utc(2023, 5, 1, 12);
  const hour = Duration(hours: 1);

  LibraryPhoto photo(
    String id,
    DateTime taken, {
    String? country,
    double latitude = 45,
    String owner = 'owner',
    String? make = 'Camera',
  }) => LibraryPhoto(
    id: id,
    ownerId: owner,
    createdAt: taken,
    localTime: taken,
    make: make,
    place: country == null ? null : PhotoPlace(country: country, latitude: latitude, longitude: 0),
  );

  /// Where a photo at noon was taken, between one [before] it and one [after].
  Whereabouts guess({
    String before = 'France',
    String after = 'France',
    Duration since = hour,
    Duration until = hour,
    String? make = 'Camera',
    String otherOwner = 'owner',
  }) {
    final unlocated = photo('unlocated', noon, make: make);
    final library = PhotoLibrary([
      photo('before', noon.subtract(since), country: before),
      unlocated,
      photo('after', noon.add(until), country: after, owner: otherOwner),
    ]);
    final there = {
      for (final photo in library.photos)
        if (photo.place?.country == 'France') photo.id,
    };
    return library.whereaboutsOf(unlocated, there);
  }

  group('a photo without a location', () {
    test('is probably where the photos either side of it are', () => expect(guess(), Whereabouts.probablyThere));

    test('is probably elsewhere if both sides are', () {
      expect(guess(before: 'Spain', after: 'Italy'), Whereabouts.elsewhere);
    });

    test('could be anywhere when its neighbours disagree', () {
      expect(guess(after: 'Spain'), Whereabouts.unknown);
    });

    test('is still placed when they are as far apart as allowed, and not beyond', () {
      const half = Duration(days: 7);
      expect(guess(since: PhotoLibrary.maxGuessGap - hour), Whereabouts.probablyThere);
      expect(guess(since: PhotoLibrary.maxGuessGap), Whereabouts.unknown);
      expect(guess(since: half, until: half), Whereabouts.unknown);
    });

    test('could be anywhere if no camera took it', () => expect(guess(make: null), Whereabouts.unknown));

    test("is not placed by another person's photos", () {
      expect(guess(otherOwner: 'partner'), Whereabouts.unknown);
    });
  });

  test('a photo without a location is in the hemisphere of the nearest one in time that has one', () {
    final unlocated = photo('unlocated', noon);
    final library = PhotoLibrary([
      photo('sydney', noon.subtract(hour * 2), country: 'Australia', latitude: -33),
      unlocated,
      photo('paris', noon.add(hour * 3), country: 'France'),
    ]);

    expect(library.isSouthern(unlocated), isTrue);
  });
}
