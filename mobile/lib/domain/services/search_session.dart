import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/search_cutoff.model.dart';
import 'package:immich_mobile/domain/models/search_narrowing.model.dart';
import 'package:immich_mobile/domain/services/search.service.dart';
import 'package:immich_mobile/infrastructure/repositories/search_api.repository.dart';
import 'package:immich_mobile/models/search/search_filter.model.dart';

/// The next photos of a search. The first [strong] of them are best matches.
typedef SearchBatch = ({List<BaseAsset> assets, int strong});

/// One search, a batch at a time.
abstract interface class SearchSession {
  /// Null if it failed, to be asked again.
  Future<SearchBatch?> next();

  bool get hasMore;

  /// Whether the photos so far can be told apart as best matches and the rest.
  bool get isDivided;
}

/// The server's results in the server's order.
class ServerSession implements SearchSession {
  /// How many to ask for once most of a page has been left out, which is the most the server gives.
  static const _sparsePageSize = 1000;

  final SearchService _service;
  final SearchFilter _filter;
  final SearchNarrowing? _narrowing;

  /// Whether to find where the best matches end. Otherwise none of them are.
  final bool _divides;

  String? _nextPage;
  SearchCutoff? _cutoff;
  bool _isPastCutoff = false;
  int _pageSize = SearchApiRepository.smartPageSize;

  ServerSession(this._service, this._filter, {this._narrowing, this._divides = true});

  @override
  bool hasMore = true;

  @override
  bool get isDivided => !_divides || _cutoff != null;

  @override
  Future<SearchBatch?> next() async {
    final findsCutoff = _divides && _filter.isSmart && _nextPage == null;
    final (result, cutoff) = await (
      _service.search(_filter, _nextPage, narrowing: _narrowing, size: _pageSize),
      findsCutoff ? _service.findCutoff(_filter, narrowing: _narrowing) : Future.value(_cutoff),
    ).wait;
    if (result == null) {
      return null;
    }

    _cutoff = cutoff;
    _nextPage = result.nextPage;
    hasMore = _nextPage != null;
    if (_filter.isSmart && result.wanted.length * 2 < result.assets.length) {
      _pageSize = _sparsePageSize;
    }

    final position = cutoff == null || _isPastCutoff ? 0 : cutoff.positionIn(result);
    _isPastCutoff = _isPastCutoff || (cutoff != null && position != null);
    return (
      assets: result.wanted,
      strong: result.assets.take(position ?? result.assets.length).where(result.isWanted).length,
    );
  }
}

/// Photos already known by id, a page at a time from the phone's database.
class ListedSession implements SearchSession {
  static const _pageSize = 100;

  final Future<List<BaseAsset>> Function(List<String> ids) _getAssets;
  final List<String> _ids;
  final bool _areStrong;
  int _start = 0;

  ListedSession(this._getAssets, this._ids, {this._areStrong = false, this.isDivided = true});

  @override
  final bool isDivided;

  @override
  bool get hasMore => _start < _ids.length;

  @override
  Future<SearchBatch?> next() async {
    final ids = _ids.skip(_start).take(_pageSize).toList();
    final assets = await _getAssets(ids);
    _start += ids.length;
    return (assets: assets, strong: _areStrong ? assets.length : 0);
  }
}

/// Every photo closer than the cut-off, put in order by what the phone knows of them.
class StrongMatchSession implements SearchSession {
  /// How many photos to ask for each time, the first small as most searches need no more. It ends as a stop for words
  /// that fit most of the library.
  static const _pageSizes = [250, 1000, 1000, 1000];

  final SearchService _service;
  final SearchFilter _filter;
  final SearchNarrowing _narrowing;
  final bool _areBest;

  /// Splits them into the ones to show first, and those to show after with [_orderRest].
  final ({List<BaseAsset> first, List<BaseAsset> rest}) Function(List<BaseAsset> strong) _rank;
  final Future<List<BaseAsset>> Function(List<BaseAsset> rest)? _orderRest;

  Future<List<BaseAsset>?>? _strong;
  List<BaseAsset>? _rest;
  bool _lacksCutoff = false;

  StrongMatchSession(
    this._service,
    this._filter, {
    required this._narrowing,
    required this._rank,
    this._orderRest,
    this._areBest = false,
  });

  @override
  final bool isDivided = true;

  @override
  bool hasMore = true;

  /// Whether the server can say where strong matches end. True if it can't be reached, as that may not last.
  Future<bool> get isDivisible async {
    await (_strong ??= _load());
    return !_lacksCutoff;
  }

  @override
  Future<SearchBatch?> next() async {
    final rest = _rest;
    if (rest != null) {
      final ordered = await _orderRest?.call(rest) ?? rest;
      hasMore = false;
      return (assets: ordered, strong: 0);
    }

    final strong = await (_strong ??= _load());
    if (strong == null) {
      _strong = null;
      return null;
    }
    final ranked = _rank(strong);
    _rest = ranked.rest;
    hasMore = ranked.rest.isNotEmpty;
    return (assets: ranked.first, strong: _areBest ? ranked.first.length : 0);
  }

  Future<List<BaseAsset>?> _load() async {
    final strong = <BaseAsset>[];
    SearchCutoff? cutoff;
    String? page;
    for (final size in _pageSizes) {
      final (result, found) = await (
        _service.search(_filter, page, narrowing: _narrowing, size: size),
        cutoff == null ? _service.findCutoff(_filter, narrowing: _narrowing) : Future.value(cutoff),
      ).wait;
      if (result == null || found == null) {
        _lacksCutoff = result != null;
        return null;
      }
      cutoff = found;
      page = result.nextPage;
      final position = cutoff.positionIn(result);
      strong.addAll(result.assets.take(position ?? result.assets.length).where(result.isWanted));
      if (position != null || page == null) {
        break;
      }
    }
    return strong;
  }
}

/// Searches one after another, showing each photo once.
class ChainedSession implements SearchSession {
  final List<SearchSession> _sessions;

  /// What to show if the rest come to nothing.
  final SearchSession? _fallback;
  final _shown = <String>{};
  int _index = 0;

  ChainedSession(List<SearchSession> sessions, {this._fallback}) : _sessions = [...sessions];

  @override
  bool get hasMore => _index < _sessions.length;

  @override
  bool get isDivided => _sessions[hasMore ? _index : _sessions.length - 1].isDivided;

  @override
  Future<SearchBatch?> next() async {
    final session = _sessions[_index];
    final batch = await session.next();
    if (batch == null) {
      return null;
    }

    final strong = <BaseAsset>[];
    final rest = <BaseAsset>[];
    for (final (i, asset) in batch.assets.indexed) {
      if (_shown.add(asset.id)) {
        (i < batch.strong ? strong : rest).add(asset);
      }
    }
    if (!session.hasMore) {
      _index++;
    }
    final fallback = _fallback;
    if (!hasMore && _shown.isEmpty && fallback != null && !_sessions.contains(fallback)) {
      _sessions.add(fallback);
    }
    return (assets: [...strong, ...rest], strong: strong.length);
  }
}
