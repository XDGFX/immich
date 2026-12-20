import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:logging/logging.dart';

/// On a signed-in cold start, keeps the native splash up until the main timeline has its first data, so the
/// splash gives way straight to the photos, and holds back work that would compete with that first query.
class ColdStart {
  static const splashTimeout = Duration(seconds: 2);

  static ColdStart instance = ColdStart();

  ColdStart({void Function()? deferFirstFrame, void Function()? allowFirstFrame, this.timeout = splashTimeout})
    : _deferFirstFrame = deferFirstFrame ?? (() => WidgetsBinding.instance.deferFirstFrame()),
      _allowFirstFrame = allowFirstFrame ?? (() => WidgetsBinding.instance.allowFirstFrame());

  final void Function() _deferFirstFrame;
  final void Function() _allowFirstFrame;
  final Duration timeout;
  final Stopwatch _sinceLaunch = Stopwatch()..start();
  final Completer<void> _released = Completer<void>();
  final Logger _log = Logger('ColdStart');
  bool _holdingSplash = false;
  bool _timelineShown = false;
  Timer? _timeoutTimer;

  bool get isHoldingSplash => _holdingSplash;

  /// Completes once the main timeline has shown its first data, or straight away when the splash is not held.
  Future<void> get released => _released.future;

  void holdSplash() {
    if (_holdingSplash || _released.isCompleted) {
      return;
    }
    _holdingSplash = true;
    _deferFirstFrame();
    _timeoutTimer = Timer(timeout, () => _release('timed out'));
  }

  void skip(String reason) => _release(reason);

  void timelineShown() {
    if (_timelineShown) {
      return;
    }
    _timelineShown = true;
    mark('Main timeline shown');
    _release('timeline shown');
  }

  void mark(String milestone) => _log.info('$milestone at ${_sinceLaunch.elapsedMilliseconds} ms');

  void _release(String reason) {
    if (_released.isCompleted) {
      return;
    }
    _timeoutTimer?.cancel();
    if (_holdingSplash) {
      _holdingSplash = false;
      _allowFirstFrame();
    }
    mark('Released ($reason)');
    _released.complete();
  }
}
