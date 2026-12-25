import 'package:flutter/widgets.dart';
import 'package:immich_mobile/platform/screen_privacy_api.g.dart';

/// Keeps the screen out of the recent apps preview and screenshots for as long as anything holds it private.
class ScreenPrivacyRepository {
  /// Null on a platform that cannot.
  final ScreenPrivacyApi? _api;
  final _holders = <Object>{};
  AppLifecycleListener? _untilResumed;

  ScreenPrivacyRepository(this._api);

  void hold(Object holder) {
    if (_holders.add(holder) && _holders.length == 1) {
      _api?.setPrivate(true).ignore();
    }
  }

  /// The system may take its preview after the app has left the foreground, so the screen stays private until the app
  /// is back.
  void release(Object holder) {
    if (!_holders.remove(holder)) {
      return;
    }

    final state = WidgetsBinding.instance.lifecycleState;
    if (state == null || state == AppLifecycleState.resumed) {
      _clearIfUnheld();
      return;
    }
    _untilResumed ??= AppLifecycleListener(
      onResume: () {
        _untilResumed?.dispose();
        _untilResumed = null;
        _clearIfUnheld();
      },
    );
  }

  void _clearIfUnheld() {
    if (_holders.isEmpty) {
      _api?.setPrivate(false).ignore();
    }
  }
}
