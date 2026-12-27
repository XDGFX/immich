import 'dart:async';

import 'package:hooks_riverpod/hooks_riverpod.dart';

/// A quarter turn on its way into a file. [isSaved] is false when nothing was turned.
typedef AssetTurn = ({bool clockwise, Future<bool> isSaved});

/// The turns under way, by the id of the asset on the server.
class AssetTurnsNotifier extends Notifier<Map<String, AssetTurn>> {
  @override
  Map<String, AssetTurn> build() => const {};

  void start(String assetId, AssetTurn turn) {
    state = {...state, assetId: turn};
    unawaited(turn.isSaved.whenComplete(() => state = {...state}..remove(assetId)));
  }
}

final assetTurnsProvider = NotifierProvider<AssetTurnsNotifier, Map<String, AssetTurn>>(AssetTurnsNotifier.new);
