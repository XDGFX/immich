import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:logging/logging.dart';

/// The Android notification of a move to the locked folder, and the foreground service that keeps the app running
/// behind it while the user is in another app.
class LockMoveNotificationRepository {
  static const _serviceId = 7201;
  static const _waitingId = 7202;
  static const _title = 'Moving to the locked folder';

  /// Android crashes the app if a service is stopped before it has put its notification up.
  static const _minServiceTime = Duration(seconds: 1);

  final _log = Logger('LockMoveNotification');
  Future<void>? _started;
  bool _wanted = false;

  AndroidFlutterLocalNotificationsPlugin? get _plugin =>
      FlutterLocalNotificationsPlugin().resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();

  /// Starts the service. Android only allows it while the app is on screen.
  Future<void> start() async {
    _wanted = true;
    if (_started != null) {
      return;
    }
    _started = Future.delayed(_minServiceTime);
    await _guard(
      () => _plugin?.startForegroundService(
        _serviceId,
        _title,
        null,
        notificationDetails: _details(),
        // A restarted service would have no move to run.
        startType: AndroidServiceStartType.startNotSticky,
        foregroundServiceTypes: {AndroidServiceForegroundType.foregroundServiceTypeDataSync},
      ),
    );
  }

  Future<void> update(String text, {required int done, required int total}) async {
    if (_started == null || !_wanted) {
      return;
    }
    await _guard(
      () => _plugin?.show(
        _serviceId,
        _title,
        text,
        notificationDetails: _details(done: done, total: total),
      ),
    );
  }

  Future<void> stop() async {
    _wanted = false;
    final started = _started;
    if (started == null) {
      return;
    }
    await started;
    if (_wanted || _started != started) {
      return;
    }
    _started = null;
    await _guard(() => _plugin?.stopForegroundService());
  }

  /// Asks the user back to the app, which has to be on screen for the last step.
  Future<void> showWaiting() => _guard(
    () => _plugin?.show(
      _waitingId,
      _title,
      'Open Immich to finish the move',
      notificationDetails: const AndroidNotificationDetails(
        _channelId,
        _channelName,
        importance: Importance.low,
        priority: Priority.low,
      ),
    ),
  );

  Future<void> clearWaiting() => _guard(() => _plugin?.cancel(_waitingId));

  static const _channelId = 'immich::locked_folder_move';
  static const _channelName = 'Moves to the locked folder';

  AndroidNotificationDetails _details({int done = 0, int total = 0}) => AndroidNotificationDetails(
    _channelId,
    _channelName,
    importance: Importance.low,
    priority: Priority.low,
    ongoing: true,
    autoCancel: false,
    onlyAlertOnce: true,
    showProgress: true,
    maxProgress: total,
    progress: done,
    indeterminate: total == 0,
  );

  // The move itself does not depend on its notification.
  Future<void> _guard(Future<void>? Function() call) async {
    try {
      await call();
    } catch (error, stack) {
      _log.warning('Notification failed', error, stack);
    }
  }
}
