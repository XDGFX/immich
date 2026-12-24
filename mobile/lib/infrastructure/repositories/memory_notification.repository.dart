import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:timezone/timezone.dart';

typedef MemoryNotification = ({String memoryId, String title, String? body, String? coverPath});

/// Android's notifications for memory cards, on a channel of their own.
class MemoryNotificationRepository {
  static const channelId = 'immich::memories';

  final FlutterLocalNotificationsPlugin _plugin;

  const MemoryNotificationRepository(this._plugin);

  Future<bool> isAllowed() async =>
      await _plugin
          .resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>()
          ?.areNotificationsEnabled() ??
      false;

  /// Ids that are scheduled and have not been shown yet.
  Future<Set<int>> pending() async => {for (final request in await _plugin.pendingNotificationRequests()) request.id};

  /// Shows the notification at or after [at], even with the app closed. Replaces what [id] had scheduled.
  Future<void> schedule(int id, DateTime at, MemoryNotification notification) => _plugin.zonedSchedule(
    id,
    notification.title,
    notification.body,
    TZDateTime.from(at, UTC),
    _details(notification),
    payload: linkTo(notification.memoryId),
    androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
    uiLocalNotificationDateInterpretation: UILocalNotificationDateInterpretation.absoluteTime,
  );

  Future<void> show(int id, MemoryNotification notification) => _plugin.show(
    id,
    notification.title,
    notification.body,
    _details(notification),
    payload: linkTo(notification.memoryId),
  );

  /// Unschedules the notification, and takes it away if it is on show.
  Future<void> cancel(int id) => _plugin.cancel(id);

  /// The link of the notification whose tap started the app, if one did.
  Future<Uri?> launchLink() async {
    final launch = await _plugin.getNotificationAppLaunchDetails();
    return launch != null && launch.didNotificationLaunchApp ? parseLink(launch.notificationResponse?.payload) : null;
  }

  static String linkTo(String memoryId) =>
      Uri(scheme: 'immich', host: 'memory', queryParameters: {'id': memoryId}).toString();

  static Uri? parseLink(String? payload) => payload == null || payload.isEmpty ? null : Uri.tryParse(payload);

  static NotificationDetails _details(MemoryNotification notification) {
    final cover = notification.coverPath == null ? null : FilePathAndroidBitmap(notification.coverPath!);
    return NotificationDetails(
      android: AndroidNotificationDetails(
        channelId,
        StaticTranslations.instance.memories,
        icon: 'notification_icon',
        onlyAlertOnce: true,
        largeIcon: cover,
        styleInformation: cover == null ? null : BigPictureStyleInformation(cover, hideExpandedLargeIcon: true),
      ),
    );
  }
}
