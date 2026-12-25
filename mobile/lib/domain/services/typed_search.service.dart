import 'package:collection/collection.dart';
import 'package:immich_mobile/data/db/main/dao/search_library.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/photo_library.model.dart';
import 'package:immich_mobile/domain/models/search_narrowing.model.dart';
import 'package:immich_mobile/domain/models/search_term.model.dart';
import 'package:immich_mobile/domain/services/exact_filter.service.dart';
import 'package:immich_mobile/domain/services/search.service.dart';
import 'package:immich_mobile/domain/services/search_parser.dart';
import 'package:immich_mobile/domain/services/search_session.dart';
import 'package:immich_mobile/domain/utils/regions.dart';
import 'package:immich_mobile/domain/utils/search_names.dart';
import 'package:immich_mobile/domain/utils/typed_words.dart';
import 'package:immich_mobile/domain/utils/wall_dates.dart';
import 'package:immich_mobile/models/search/search_filter.model.dart';
import 'package:logging/logging.dart';

/// A search under way, with the terms understood in its text, and those of them that no photo matches.
typedef StartedSearch = ({SearchSession session, List<SearchTerm> terms, Set<SearchTerm> unmatched});

/// Understands the text of a search, and puts the photos that fit it best first.
class TypedSearchService {
  /// The most photos with no location to put in order. Any more keep the order they had.
  static const _mostOrdered = 500;

  /// The most photos to ask the server for by id. For any more, it searches them all and the phone sorts them out.
  static const _mostSent = 1000;

  final SearchService _searchService;
  final SearchLibraryDao _library;
  final Future<List<Region>> Function() _loadRegions;
  final ExactFilterService _exactFilters;
  final DateTime Function() _now;
  final _log = Logger('TypedSearchService');

  TypedSearchService(
    this._searchService,
    this._library,
    this._loadRegions,
    this._exactFilters, {
    this._now = DateTime.now,
  });

  /// Starts [filter]. If nothing in its text is understood, or finding out fails, it goes to the server as it is.
  ///
  /// Whatever happens, no photo shows that isn't known to pass the filters tapped.
  Future<StartedSearch> start(SearchFilter filter) async {
    if (filter.exactFilters.isEmpty) {
      return _start(filter, null);
    }
    try {
      final passing = await _exactFilters.photosPassing(filter.exactFilters);
      if (passing.isNotEmpty && filter.hasWords) {
        return await _start(filter, passing);
      }
      final search = _TypedSearch(
        _searchService,
        _library,
        await _library.getLibrary(),
        filter,
        ParsedSearch.plain(''),
        const [],
        passing,
      );
      return _plain(await search.listed());
    } catch (error, stackTrace) {
      _log.severe('Failed to filter the library', error, stackTrace);
      return _plain(ListedSession(_library.getAssets, const [], isDivided: false));
    }
  }

  Future<StartedSearch> _start(SearchFilter filter, Set<String>? passing) async {
    try {
      final typed = (filter.context?.trim().isEmpty ?? true) || (filter.assetId?.isNotEmpty ?? false)
          ? null
          : await _understand(filter, passing);
      if (typed != null) {
        return typed;
      }
    } catch (error, stackTrace) {
      _log.warning('Failed to understand the search', error, stackTrace);
    }
    return _plain(ServerSession(_searchService, filter, narrowing: _narrowingTo(passing)));
  }

  static StartedSearch _plain(SearchSession session) => (session: session, terms: const [], unmatched: const {});

  static SearchNarrowing? _narrowingTo(Set<String>? passing) => passing == null
      ? null
      : SearchNarrowing(
          photoIds: passing.length <= _mostSent ? passing : const {},
          isWanted: (id, _) => passing.contains(id),
        );

  Future<StartedSearch?> _understand(SearchFilter filter, Set<String>? passing) async {
    final text = filter.context!;
    final parsed = SearchParser(await _namesFor(text)).parse(text, now: _now(), dismissed: filter.dismissedTerms);
    final terms = parsed.terms.where((term) => !_isSetByHand(term, filter)).toList();
    if (terms.isEmpty) {
      return parsed.leftover.isEmpty || parsed.leftover == text
          ? null
          : _plain(
              ServerSession(
                _searchService,
                filter.copyWith(context: parsed.leftover),
                narrowing: _narrowingTo(passing),
              ),
            );
    }

    final library = await _library.getLibrary();
    final typed = _TypedSearch(_searchService, _library, library, filter, parsed, terms, passing);
    final unmatched = await typed.filtersWithoutPhotos();
    final applied = terms.whereNot(unmatched.contains).toList();
    if (applied.isEmpty) {
      return (session: typed.asWords, terms: terms, unmatched: unmatched);
    }
    final search = _TypedSearch(_searchService, _library, library, filter, parsed, applied, passing);
    final session = await search.start();
    if (session != null) {
      return (session: session, terms: terms, unmatched: {...unmatched, ...await search.namesWithoutPhotos()});
    }

    // Ranking needs a cut-off. Without one the places and people go back to being words, and the rest still filters.
    final filters = applied.where((term) => !_ranks(term)).toList();
    if (filters.isEmpty) {
      return null;
    }
    final words = parsed.without((term) => !_ranks(term));
    final unranked = ParsedSearch(text: text, terms: filters, leftover: words, without: parsed.without);
    final plain = await _TypedSearch(_searchService, _library, library, filter, unranked, filters, passing).start();
    return plain == null
        ? null
        : (session: plain, terms: terms.where((term) => !_ranks(term)).toList(), unmatched: unmatched);
  }

  Future<SearchNames> _namesFor(String text) async {
    final (places, people, regions) = await (_library.getPlaces(), _library.getPeople(), _loadRegions()).wait;
    final words = ' ${nameKey(text)} ';
    final mentioned = regions
        .where((region) => region.names.any((name) => words.contains(' ${nameKey(name)} ')))
        .toList();
    final photographed = mentioned.isEmpty ? const <PhotoPlace>[] : (await _library.getLibrary()).places;
    return SearchNames(
      places: places,
      people: people,
      regions: mentioned.where((region) => photographed.any(region.containsPlace)),
    );
  }

  static bool _isSetByHand(SearchTerm term, SearchFilter filter) => switch (term) {
    PlaceTerm() => filter.location != const SearchLocationFilter(),
    PersonTerm() => filter.people.isNotEmpty,
    DateTerm() => filter.date.span != null,
    FavouriteTerm() => filter.display.isFavorite,
    MediaTerm() => filter.mediaType != AssetType.other,
  };
}

/// Whether a term typed in the search box puts photos in order, rather than leaving any out.
bool _ranks(SearchTerm term) => term is PlaceTerm || term is PersonTerm;

class _TypedSearch {
  final SearchService _service;
  final SearchLibraryDao _repository;
  final PhotoLibrary _library;

  /// As set by hand, with the text as typed.
  final SearchFilter _typed;

  /// [_typed] with the terms it can hold.
  final SearchFilter _filter;
  final ParsedSearch _parsed;
  final List<SearchTerm> _terms;
  final List<PlaceTerm> _places;
  final List<PersonTerm> _people;
  final List<DateTerm> _dates;

  /// The photos that pass the filters tapped, if there are any.
  final Set<String>? _passing;

  /// The photos each person is in.
  late final _photosOfEach = Future.wait([
    for (final term in _people) _repository.getPhotoIdsOf(term.people.map((person) => person.id)),
  ]);

  /// The photos with a location in the place.
  late final _there = _photosThere();
  late Set<String> _showing;

  _TypedSearch(this._service, this._repository, this._library, this._typed, this._parsed, this._terms, this._passing)
    : _filter = _withTerms(_typed, _terms),
      _places = _terms.whereType<PlaceTerm>().toList(),
      _people = _terms.whereType<PersonTerm>().toList(),
      _dates = _terms.whereType<DateTerm>().toList();

  static SearchFilter _withTerms(SearchFilter filter, List<SearchTerm> terms) {
    final media = terms.whereType<MediaTerm>().firstOrNull;
    return filter.copyWith(
      display: terms.any((term) => term is FavouriteTerm) ? filter.display.copyWith(isFavorite: true) : filter.display,
      mediaType: media == null ? filter.mediaType : (media.isVideo ? AssetType.video : AssetType.image),
    );
  }

  /// The text as typed, searched for as nothing but words.
  SearchSession get asWords =>
      ServerSession(_service, _typed, narrowing: TypedSearchService._narrowingTo(_passing), divides: false);

  /// The photos that pass every filter and nothing more, newest first.
  Future<SearchSession> listed() async => _listed(await _wantedPhotos(), isDivided: false);

  /// The terms that would leave every photo out: each one that does alone, or else all of them if they do together.
  Future<Set<SearchTerm>> filtersWithoutPhotos() async {
    final photos = await _photosPassing(_typed.copyWith(tags: const {}));
    bool passes(LibraryPhoto photo, SearchTerm term) => switch (term) {
      DateTerm(:final rule) => _isInDate(rule, photo.localTime, photo),
      FavouriteTerm() => photo.isFavorite,
      MediaTerm(:final isVideo) => photo.type == (isVideo ? AssetType.video : AssetType.image),
      PlaceTerm() || PersonTerm() => true,
    };
    final filters = _terms.where((term) => !_ranks(term)).toSet();
    final alone = filters.where((term) => !photos.any((photo) => passes(photo, term))).toSet();
    final undated = filters.where((term) => term is! DateTerm);
    final havePhotos = photos.any(
      (photo) => _isInDates(photo.localTime, photo) && undated.every((term) => passes(photo, term)),
    );
    return alone.isNotEmpty || havePhotos ? alone : filters;
  }

  /// The places and people with no photo among those that pass every filter.
  Future<Set<SearchTerm>> namesWithoutPhotos() async {
    final photos = (await _photosPassing(
      _filter.copyWith(tags: const {}),
    )).where((photo) => _isInDates(photo.localTime, photo));
    final showing = await _photosOfEach;
    bool isThere(LibraryPhoto photo, Set<String> there) => switch (_library.whereaboutsOf(photo, there)) {
      Whereabouts.there || Whereabouts.probablyThere => true,
      Whereabouts.unknown || Whereabouts.elsewhere => false,
    };
    return {
      for (final term in _places)
        if (_photosIn([term]) case final there when !photos.any((photo) => isThere(photo, there))) term,
      for (final (i, term) in _people.indexed)
        if (!photos.any((photo) => showing[i].contains(photo.id))) term,
    };
  }

  /// Null if photos can't be told apart by how well they match, which ranking needs.
  Future<SearchSession?> start() async {
    _showing = await _photosShowing();
    final leftover = _parsed.leftover;
    final fallback = asWords;
    if (_places.isEmpty && _people.isEmpty) {
      return ChainedSession([
        leftover.isEmpty
            ? _listed(await _wantedPhotos(), isDivided: false)
            : ServerSession(_service, _filter.copyWith(context: leftover), narrowing: _narrowing),
      ], fallback: fallback);
    }

    // The words for the picture search: a date or a media type says nothing of what a photo shows.
    final described = _filter.copyWith(context: _parsed.without((term) => !_ranks(term)));
    if (leftover.isEmpty) {
      return ChainedSession([
        ..._listedByRank(await _wantedPhotos()),
        ServerSession(_service, described, narrowing: _narrowing, divides: false),
      ], fallback: fallback);
    }

    final shown = _filter.copyWith(context: leftover);
    final (hasPlace, hasPeople) = (_places.isNotEmpty, _people.isNotEmpty);
    final best = _strong(shown, described, inPlace: hasPlace, ofPeople: hasPeople, areBest: true);
    if (!await best.isDivisible) {
      return null;
    }
    return ChainedSession([
      best,
      if (hasPlace && hasPeople) ...[
        _strong(shown, described, ofPeople: true),
        _strong(shown, described, inPlace: true),
      ],
      ServerSession(_service, shown, narrowing: _narrowing, divides: false),
    ], fallback: fallback);
  }

  late final _narrowing = _narrow(TypedSearchService._narrowingTo(_passing));

  SearchNarrowing _narrow(SearchNarrowing? tapped) => SearchNarrowing(
    dates: _wantedSpans,
    isWanted: _dates.isEmpty
        ? tapped?.isWanted
        : (id, localTime) => _isInDates(localTime, _library[id]) && (_passing?.contains(id) ?? true),
    photoIds: tapped?.photoIds ?? const {},
  );

  bool _isInDate(DateRule rule, DateTime localTime, LibraryPhoto? photo) => photo == null
      ? rule.contains(localTime, southern: false) || rule.contains(localTime, southern: true)
      : rule.contains(localTime, southern: _library.isSouthern(photo));

  bool _isInDates(DateTime localTime, LibraryPhoto? photo) =>
      DateRule.allow([for (final date in _dates) date.rule], (rule) => _isInDate(rule, localTime, photo));

  late final _wantedSpans = () {
    final once = _dates.where((date) => !date.rule.isEveryYear);
    return WallSpan.joined([
      for (final date in once.isEmpty ? _dates : once)
        ...date.rule.spansWithin(firstYear: _library.firstYear, lastYear: _library.lastYear),
    ]);
  }();

  Set<String> _photosIn(List<PlaceTerm> places) => {
    for (final photo in _library.photos)
      if (photo.place case final place? when places.every((term) => term.contains(place))) photo.id,
  };

  Set<String> _photosThere() {
    final inAll = _photosIn(_places);
    return inAll.isNotEmpty
        ? inAll
        : {
            for (final term in _places) ..._photosIn([term]),
          };
  }

  Future<Set<String>> _photosShowing() async {
    if (_people.isEmpty) {
      return const {};
    }
    final each = await _photosOfEach;
    final all = each.reduce((a, b) => a.intersection(b));
    return all.isNotEmpty ? all : each.expand((ids) => ids).toSet();
  }

  Whereabouts _whereaboutsOf(String id) {
    final photo = _library[id];
    return photo == null ? Whereabouts.unknown : _library.whereaboutsOf(photo, _there);
  }

  StrongMatchSession _strong(
    SearchFilter shown,
    SearchFilter described, {
    bool inPlace = false,
    bool ofPeople = false,
    bool areBest = false,
  }) => StrongMatchSession(
    _service,
    shown,
    narrowing: _narrowing.to(
      place: inPlace ? _placeNarrowing : null,
      personIds: ofPeople ? {for (final term in _people) ...term.people.map((person) => person.id)} : const {},
    ),
    areBest: areBest,
    rank: (strong) {
      final wanted = ofPeople ? strong.where((asset) => _showing.contains(asset.id)).toList() : strong;
      if (!inPlace) {
        return (first: wanted, rest: const []);
      }
      final byPlace = wanted.groupListsBy((asset) => _whereaboutsOf(asset.id));
      return (
        first: [...?byPlace[Whereabouts.there], ...?byPlace[Whereabouts.probablyThere]],
        rest: byPlace[Whereabouts.unknown] ?? const [],
      );
    },
    orderRest: inPlace ? (rest) => _byFullText(rest, described) : null,
  );

  /// Photos that say nothing of where they are, those that look most like the place first.
  Future<List<BaseAsset>> _byFullText(List<BaseAsset> assets, SearchFilter described) async {
    final ids = assets.take(TypedSearchService._mostOrdered).map((asset) => asset.id).toSet();
    final result = await _service.search(
      described,
      null,
      narrowing: SearchNarrowing(photoIds: ids),
      size: ids.length,
    );
    final order = {for (final (i, asset) in (result?.assets ?? const <BaseAsset>[]).indexed) asset.id: i};
    int rankOf(BaseAsset asset) => order[asset.id] ?? order.length;
    final ranked = [...assets];
    mergeSort(ranked, compare: (a, b) => rankOf(a).compareTo(rankOf(b)));
    return ranked;
  }

  /// Every town with a photo in the place, and the country of any photo there that has no town.
  PlaceNarrowing get _placeNarrowing {
    final places = _there.map((id) => _library[id]!.place!);
    return (
      cities: places.map((place) => place.city).nonNulls.toSet(),
      countries: places.where((place) => place.city == null).map((place) => place.country).nonNulls.toSet(),
    );
  }

  SearchSession _listed(Iterable<LibraryPhoto> photos, {bool areStrong = false, bool isDivided = true}) =>
      ListedSession(
        _repository.getAssets,
        [for (final photo in photos) photo.id],
        areStrong: areStrong,
        isDivided: isDivided,
      );

  List<SearchSession> _listedByRank(List<LibraryPhoto> photos) {
    final shown = _people.isEmpty ? photos : photos.where((photo) => _showing.contains(photo.id));
    if (_places.isEmpty) {
      return [_listed(shown, areStrong: true)];
    }
    final byPlace = shown.groupListsBy((photo) => _library.whereaboutsOf(photo, _there));
    return [
      _listed([...?byPlace[Whereabouts.there], ...?byPlace[Whereabouts.probablyThere]], areStrong: true),
      if (_people.isNotEmpty) _listed([...?byPlace[Whereabouts.unknown], ...?byPlace[Whereabouts.elsewhere]]),
    ];
  }

  /// The photos that pass every filter, typed or set by hand, newest first.
  Future<List<LibraryPhoto>> _wantedPhotos() async => [
    for (final photo in await _photosPassing(_filter))
      if (_isInDates(photo.localTime, photo)) photo,
  ];

  Future<List<LibraryPhoto>> _photosPassing(SearchFilter filter) async {
    final tags = filter.tags ?? const {};
    final (inAlbums, tagged, showing) = await (
      filter.display.isNotInAlbum ? _repository.getPhotoIdsInAlbums() : Future.value(const <String>{}),
      tags.isEmpty ? Future.value(null) : _photosTagged(),
      Future.wait([
        for (final person in filter.people) _repository.getPhotoIdsOf([person.id]),
      ]),
    ).wait;
    final visibility = filter.display.isArchive ? AssetVisibility.archive : AssetVisibility.timeline;
    final span = filter.date.span;
    final rating = filter.rating.rating;
    bool isSame(String? wanted, String? own) => wanted == null || wanted == own;
    return [
      for (final photo in _library.photos)
        if ((_passing?.contains(photo.id) ?? true) &&
            photo.visibility == visibility &&
            (filter.mediaType == AssetType.other || photo.type == filter.mediaType) &&
            (!filter.display.isFavorite || photo.isFavorite) &&
            isSame(filter.location.country, photo.place?.country) &&
            isSame(filter.location.state, photo.place?.state) &&
            isSame(filter.location.city, photo.place?.city) &&
            isSame(filter.camera.make, photo.make) &&
            isSame(filter.camera.model, photo.model) &&
            (rating.isNone || photo.rating == rating.unwrapOrNull) &&
            (span == null || span.contains(photo.localTime)) &&
            !inAlbums.contains(photo.id) &&
            (tagged == null || tagged.contains(photo.id)) &&
            showing.every((ids) => ids.contains(photo.id)))
          photo,
    ];
  }

  /// The phone doesn't know which photos have a tag, so that comes from the server.
  Future<Set<String>> _photosTagged() async {
    final ids = <String>{};
    String? page;
    do {
      final result = await _service.search(_filter.copyWith(context: null), page);
      if (result == null) {
        throw StateError('Failed to list the photos with a tag');
      }
      ids.addAll(result.assets.map((asset) => asset.id));
      page = result.nextPage;
    } while (page != null);
    return ids;
  }
}
