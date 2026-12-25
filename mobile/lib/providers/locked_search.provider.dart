import 'dart:async';

import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/server/locked_search.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/locked_search.model.dart';
import 'package:immich_mobile/infrastructure/repositories/remote_asset.repository.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';

enum LockedSearchStatus { idle, loading, done, failed }

typedef LockedSearchState = ({List<RemoteAsset> assets, LockedSearchStatus status});

/// The search open on a page of the locked folder. It goes when its page does, so that locking leaves none of it.
final lockedSearchProvider = StateNotifierProvider.autoDispose.family<LockedSearchNotifier, LockedSearchState, Object>(
  (ref, _) => LockedSearchNotifier(
    ref.watch(lockedSearchApiRepositoryProvider),
    ref.watch(driftProvider).remoteAssetRepository,
  ),
);

class LockedSearchNotifier extends StateNotifier<LockedSearchState> {
  final LockedSearchApiRepository _api;
  final RemoteAssetRepository _remoteAssets;

  LockedSearch? _search;
  String? _next;
  List<RemoteAsset> _found = const [];
  Set<String> _gone = const {};
  StreamSubscription<Set<String>>? _goneSubscription;

  LockedSearchNotifier(this._api, this._remoteAssets) : super((assets: const [], status: .idle));

  Future<void> search(LockedSearch search) async {
    _reset();
    _search = search;
    await _load();
  }

  Future<void> loadMore() async {
    if (_next != null && state.status == .done) {
      await _load();
    }
  }

  void clear() {
    _reset();
    _show(.idle);
  }

  void _reset() {
    unawaited(_goneSubscription?.cancel());
    _goneSubscription = null;
    _search = null;
    _next = null;
    _found = const [];
    _gone = const {};
  }

  Future<void> _load() async {
    final search = _search!;
    _show(.loading);
    try {
      final page = await _api.search(search, cursor: _next);
      if (!mounted || !identical(search, _search)) {
        return;
      }
      _next = page.next;
      _found = [..._found, ...page.assets];
      _show(.done);
      _watchGone();
    } catch (_) {
      // Not logged: the error can hold the text searched for
      if (mounted && identical(search, _search)) {
        _show(.failed);
      }
    }
  }

  /// Drops results as they are deleted or moved out of the locked folder.
  void _watchGone() {
    unawaited(_goneSubscription?.cancel());
    _goneSubscription = _remoteAssets
        .watchDeletedAssetIds(_found.map((asset) => asset.id), AssetVisibility.locked)
        .listen((ids) {
          _gone = ids;
          _show(state.status);
        });
  }

  void _show(LockedSearchStatus status) {
    state = (
      assets: [
        for (final asset in _found)
          if (!_gone.contains(asset.id)) asset,
      ],
      status: status,
    );
  }

  @override
  void dispose() {
    unawaited(_goneSubscription?.cancel());
    super.dispose();
  }
}
