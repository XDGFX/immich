import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/dao/search_library.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/exact_filter.model.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/models/photo_library.model.dart';
import 'package:immich_mobile/domain/models/search_term.model.dart';
import 'package:immich_mobile/domain/services/exact_filter.service.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';
import 'package:immich_mobile/domain/utils/regions.dart';
import 'package:immich_mobile/domain/utils/wall_dates.dart';
import 'package:mocktail/mocktail.dart';

class _MockLibrary extends Mock implements SearchLibraryDao {}

const _paris = PhotoPlace(city: 'Paris', state: 'Île-de-France', country: 'France', latitude: 48.8, longitude: 2.3);
const _sydney = PhotoPlace(
  city: 'Sydney',
  state: 'New South Wales',
  country: 'Australia',
  latitude: -33.8,
  longitude: 151.2,
);
const _shared = Person(id: 'rose-again', name: 'Rose Field');

void main() {
  final july = DateTime.utc(2023, 7, 10, 12);
  LibraryPhoto photo(
    String id, {
    String name = 'IMG_1.jpg',
    String? software,
    bool isEdited = false,
    bool isHearted = false,
    bool isCover = true,
    AssetType type = AssetType.image,
    AssetVisibility visibility = AssetVisibility.timeline,
    PhotoPlace? place,
    DateTime? taken,
  }) => LibraryPhoto(
    id: id,
    ownerId: 'owner',
    name: name,
    software: software,
    isEdited: isEdited,
    isFavorite: isHearted,
    isStackCover: isCover,
    type: type,
    visibility: visibility,
    place: place,
    createdAt: taken ?? july,
    localTime: taken ?? july,
  );

  final photos = [
    photo('paris', place: _paris, taken: DateTime.utc(2023, 1, 5)),
    photo('sydney', place: _sydney, taken: DateTime.utc(2024, 1, 5)),
    // Between two photos in Paris, so a typed place would guess it is there too.
    photo('unlocated', taken: DateTime.utc(2023, 1, 6)),
    photo('paris-again', place: _paris, taken: DateTime.utc(2023, 1, 7)),
    photo('clip', type: AssetType.video, name: 'PXL_20230710_120000000.NIGHT.mp4'),
    photo('pano', name: 'PXL_20230710_120000000.PANO.jpg'),
    photo('night', name: 'PXL_20230710_120000000.NIGHT.jpg'),
    photo('portrait', name: 'PXL_20230710_120000000.PORTRAIT.jpg'),
    photo('long', name: 'PXL_20230710_120000000.LONG_EXPOSURE-01.COVER.jpg'),
    photo('edit', software: 'Adobe Lightroom 9.1 (Android)'),
    photo('hearted-edit', software: 'Adobe Lightroom 9.1 (Android)', isHearted: true),
    photo('named-like-an-edit', name: 'IMG_1-Edit.jpg'),
    photo('raw-kept-by-lightroom', name: 'IMG_1.dng', software: 'Adobe Lightroom 9.1 (Android)'),
    photo('edited-in-immich', isEdited: true),
    photo('hearted', isHearted: true),
    photo('stack-export', software: 'Adobe Lightroom 9.1 (Android)', isHearted: true),
    photo('stack-camera', isCover: false),
  ];
  final covers = {
    for (final photo in photos)
      if (photo.isStackCover) photo.id,
  };

  late _MockLibrary library;
  late ExactFilterService sut;

  setUp(() {
    library = _MockLibrary();
    when(() => library.getLibrary()).thenAnswer((_) async => PhotoLibrary(photos));
    when(() => library.getPeople()).thenAnswer(
      (_) async => const [
        Person(id: 'rose', name: 'Rose Field'),
        _shared,
        Person(id: 'ada', name: 'Ada Moss'),
        Person(id: 'nobody', name: 'Norman Lost'),
      ],
    );
    when(() => library.getPhotoIdsOf(any())).thenAnswer((call) async {
      final ids = call.positionalArguments.single as Iterable<String>;
      return {
        if (ids.contains('rose')) ...{'paris', 'sydney'},
        if (ids.contains('rose-again')) 'edit',
        if (ids.contains('ada')) ...{'sydney', 'hearted'},
      };
    });
    sut = ExactFilterService(
      library,
      () async => [
        Region(
          const ['Paris Basin'],
          const [
            [0, 47000, 4000, 47000, 4000, 50000, 0, 50000],
          ],
        ),
        Region(
          const ['Nowhere Range'],
          const [
            [10000, 10000, 11000, 10000, 11000, 11000],
          ],
        ),
      ],
      now: () => DateTime(2024, 12, 25),
    );
  });

  group('lists every photo that matches and nothing else', () {
    const isIn2023 = {'paris', 'unlocated', 'paris-again'};
    final edits = {'edit', 'hearted-edit', 'edited-in-immich', 'stack-export'};
    final hearted = {'hearted-edit', 'hearted', 'stack-export'};
    final cases = <String, (Set<ExactFilter>, Set<String>)>{
      'country': ({PlaceFilter.country('France')}, {'paris', 'paris-again'}),
      'state': ({PlaceFilter.state('New South Wales', 'Australia')}, {'sydney'}),
      'city': ({PlaceFilter.city('Sydney', 'Australia')}, {'sydney'}),
      'either of two places': (
        {PlaceFilter.city('Sydney', 'Australia'), PlaceFilter.country('France')},
        {'paris', 'paris-again', 'sydney'},
      ),
      'person, whichever of the same name': (
        {
          const PersonFilter('Rose Field', {'rose', 'rose-again'}),
        },
        {'paris', 'sydney', 'edit'},
      ),
      'two people together': (
        {
          const PersonFilter('Rose Field', {'rose', 'rose-again'}),
          const PersonFilter('Ada Moss', {'ada'}),
        },
        {'sydney'},
      ),
      'date': ({DateFilter('January 2023', DateRule.span(WallSpan.months(2023, 1)))}, isIn2023),
      'season, by hemisphere': (
        {DateFilter('summer', DateRule.everySeason(Season.summer))},
        // July is winter for the rest, as the nearest photo in time with a location is Sydney's.
        {'sydney'},
      ),
      'photo': ({const PhotoTypeFilter(PhotoType.photo)}, covers.difference({'clip'})),
      'video': ({const PhotoTypeFilter(PhotoType.video)}, {'clip'}),
      'panorama': ({const PhotoTypeFilter(PhotoType.panorama)}, {'pano'}),
      'Night Sight': ({const CameraModeFilter(CameraMode.night)}, {'night'}),
      'portrait': ({const CameraModeFilter(CameraMode.portrait)}, {'portrait'}),
      'long exposure': ({const CameraModeFilter(CameraMode.longExposure)}, {'long'}),
      'edited': ({const EditedFilter(isEdited: true)}, edits),
      'not edited': ({const EditedFilter(isEdited: false)}, covers.difference(edits)),
      'hearted': ({const HeartedFilter(isHearted: true)}, hearted),
      'not hearted': ({const HeartedFilter(isHearted: false)}, covers.difference(hearted)),
      'edited and not hearted': (
        {const EditedFilter(isEdited: true), const HeartedFilter(isHearted: false)},
        {'edit', 'edited-in-immich'},
      ),
      'a person in a place': (
        {
          const PersonFilter('Rose Field', {'rose'}),
          PlaceFilter.country('France'),
        },
        {'paris'},
      ),
    };
    for (final MapEntry(key: name, value: (filters, expected)) in cases.entries) {
      test(name, () async => expect(await sut.photosPassing(filters), expected));
    }
  });

  test('tapping the opposite of a filter replaces it, and another place joins the first', () {
    final filters = {const HeartedFilter(isHearted: true), PlaceFilter.city('Paris', 'France')};

    expect(filters.adding(const HeartedFilter(isHearted: false)).adding(PlaceFilter.city('Sydney', 'Australia')), {
      PlaceFilter.city('Paris', 'France'),
      const HeartedFilter(isHearted: false),
      PlaceFilter.city('Sydney', 'Australia'),
    });
  });

  group('suggests', () {
    Future<List<ExactFilter>> suggested(String text, {Set<ExactFilter> applied = const {}}) async => [
      for (final suggestion in await sut.suggest(text, applied: applied)) suggestion.filter,
    ];

    const night = CameraModeFilter(CameraMode.night);
    final firsts = <String, ExactFilter>{
      'fra': PlaceFilter.country('France'),
      'syd': PlaceFilter.city('Sydney', 'Australia'),
      'new south': PlaceFilter.state('New South Wales', 'Australia'),
      'wales': PlaceFilter.state('New South Wales', 'Australia'),
      'paris b': PlaceFilter.region(Region(const ['Paris Basin'], const [])),
      'ros': const PersonFilter('Rose Field', {}),
      'field': const PersonFilter('Rose Field', {}),
      'jan': DateFilter('january', DateRule.everyYear(1)),
      '2023': DateFilter('2023', DateRule.everyYear(1)),
      'january 2023': DateFilter('January 2023', DateRule.everyYear(1)),
      'pics': const PhotoTypeFilter(PhotoType.photo),
      'clips': const PhotoTypeFilter(PhotoType.video),
      'pano': const PhotoTypeFilter(PhotoType.panorama),
      'night': night,
      'portrait': const CameraModeFilter(CameraMode.portrait),
      'long exp': const CameraModeFilter(CameraMode.longExposure),
      'edits': const EditedFilter(isEdited: true),
      'unedited': const EditedFilter(isEdited: false),
      'favourite': const HeartedFilter(isHearted: true),
      'unhearted': const HeartedFilter(isHearted: false),
      'not hearted': const HeartedFilter(isHearted: false),
    };
    for (final MapEntry(key: text, value: filter) in firsts.entries) {
      test('"$text"', () async => expect((await suggested(text)).first, filter));
    }

    test('one person for one name, with the photos of all who have it', () async {
      final people = (await suggested('rose')).whereType<PersonFilter>().toList();

      expect(people.single.personIds, {'rose', 'rose-again'});
    });

    test('dates that let through the photos taken then', () async {
      Future<Set<String>> passing(String text) async => sut.photosPassing({(await suggested(text)).first});

      expect(await passing('january 2023'), {'paris', 'unlocated', 'paris-again'});
      expect(await passing('jan'), {'paris', 'unlocated', 'paris-again', 'sydney'});
      expect(await passing('2024'), {'sydney'});
    });

    test('no place, date or person without a photo', () async {
      expect(await suggested('nowhere'), isEmpty);
      expect(await suggested('germany'), isEmpty);
      expect(await suggested('1995'), isEmpty);
      expect((await suggested('norman')).whereType<PersonFilter>(), isEmpty);
    });

    test('the filters that need no name when nothing is typed', () async {
      expect(await suggested(' '), ExactFilterService.named.keys);
    });

    test('towns of one name apart, by country', () async {
      const texas = PhotoPlace(city: 'Paris', state: 'Texas', country: 'United States');
      when(() => library.getLibrary()).thenAnswer((_) async => PhotoLibrary([...photos, photo('texas', place: texas)]));

      final paris = (await suggested(
        'paris',
      )).whereType<PlaceFilter>().where((place) => place.level == PlaceLevel.city);

      expect(paris, unorderedEquals([PlaceFilter.city('Paris', 'France'), PlaceFilter.city('Paris', 'United States')]));
      expect(await sut.photosPassing({PlaceFilter.city('Paris', 'France')}), {'paris', 'paris-again'});
    });

    test('a place by its other name only after the names that are shown', () async {
      const beijing = PhotoPlace(city: 'Beijing', state: 'Beijing', country: 'China');
      when(
        () => library.getLibrary(),
      ).thenAnswer((_) async => PhotoLibrary([...photos, photo('beijing', place: beijing)]));

      final places = (await suggested('p')).whereType<PlaceFilter>().map((place) => place.name);

      expect(places, ['Paris', 'Paris Basin', 'China']);
    });

    test('the places with most photos first, so that rare ones cannot crowd them out', () async {
      PhotoPlace town(String name) => PhotoPlace(city: name, state: 'Dorset', country: 'United Kingdom');
      when(() => library.getLibrary()).thenAnswer(
        (_) async => PhotoLibrary([
          for (final name in ['Wab', 'Wac', 'Wad', 'Wae']) photo(name, place: town(name)),
          for (var i = 0; i < 3; i++) photo('wareham-$i', place: town('Wareham')),
          for (var i = 0; i < 2; i++) photo('wool-$i', place: town('Wool')),
        ]),
      );

      final places = (await suggested('w')).whereType<PlaceFilter>().map((place) => place.name);

      expect(places.take(2), ['Wareham', 'Wool']);
    });

    test('nothing for what the text rules out', () async {
      expect(await suggested('not in fra'), isEmpty);
    });

    test('nothing already tapped', () async {
      expect(await suggested('night', applied: {night}), isEmpty);
    });

    test('for the last words, leaving the rest to search for', () async {
      expect((await sut.suggest('black dog in fra')).first, (
        filter: PlaceFilter.country('France'),
        leftover: 'black dog',
      ));
      expect((await sut.suggest('trip to fra')).first.leftover, '');
    });
  });
}
