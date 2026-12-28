import 'dart:async';

import 'package:hooks_riverpod/hooks_riverpod.dart';

/// How long a turned picture may take to arrive before the viewer is usable without it.
const turnArrivalLimit = Duration(seconds: 30);

/// A quarter turn on its way into a file.
class AssetTurn {
  final String assetId;
  final bool clockwise;

  /// False when nothing was turned.
  final Future<bool> isSaved;
  final _settled = Completer<void>();

  AssetTurn({required this.assetId, required this.clockwise, required this.isSaved});

  /// Says that the screen shows the asset as its file now is.
  void settle() {
    if (!_settled.isCompleted) {
      _settled.complete();
    }
  }
}

/// The turn under way, during which the viewer takes no input.
class AssetTurnNotifier extends Notifier<AssetTurn?> {
  @override
  AssetTurn? build() => null;

  Future<void> start(AssetTurn turn) async {
    state = turn;
    await turn.isSaved;
    await turn._settled.future.timeout(turnArrivalLimit, onTimeout: () {});
    state = null;
  }
}

final assetTurnProvider = NotifierProvider<AssetTurnNotifier, AssetTurn?>(AssetTurnNotifier.new);
