import 'dart:ui';

import 'package:immich_mobile/platform/system_gesture_api.g.dart';

/// Keeps the system's back gesture out of one rectangle of the app's view, for whichever owner asked last
class BackGestureExclusionRepository {
  /// Null on a platform that has no such exclusion.
  final SystemGestureApi? _api;
  Object? _owner;
  Rect? _excluded;

  BackGestureExclusionRepository(this._api);

  /// [rect] is in physical pixels, and is widened to whole ones.
  void exclude(Object owner, Rect rect) {
    final pixels = Rect.fromLTRB(
      rect.left.floorToDouble(),
      rect.top.floorToDouble(),
      rect.right.ceilToDouble(),
      rect.bottom.ceilToDouble(),
    );
    if (identical(_owner, owner) && _excluded == pixels) {
      return;
    }

    _owner = owner;
    _excluded = pixels;
    _api
        ?.setBackGestureExclusion(pixels.left.toInt(), pixels.top.toInt(), pixels.right.toInt(), pixels.bottom.toInt())
        .ignore();
  }

  /// Does nothing unless [owner] holds the exclusion, so a widget that hides late cannot clear another's.
  void release(Object owner) {
    if (!identical(_owner, owner)) {
      return;
    }

    _owner = null;
    _excluded = null;
    _api?.clearBackGestureExclusion().ignore();
  }
}
