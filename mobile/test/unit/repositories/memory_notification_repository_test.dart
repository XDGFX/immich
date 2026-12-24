import 'package:flutter/services.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/infrastructure/repositories/memory_notification.repository.dart';

void main() {
  const channel = MethodChannel('dexterous.com/flutter/local_notifications');
  late List<MethodCall> calls;
  late Map<String, Object?> answers;
  late MemoryNotificationRepository sut;

  setUp(() {
    TestWidgetsFlutterBinding.ensureInitialized();
    calls = [];
    answers = {};
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return answers[call.method];
    });
    sut = MemoryNotificationRepository(FlutterLocalNotificationsPlugin());
  });

  test('schedules the instant asked for, on its own channel, with the cover and the link', () async {
    final at = DateTime.now().add(const Duration(days: 1));

    await sut.schedule(7, at, (memoryId: 'memory-1', title: 'Title', body: 'Body', coverPath: '/covers/1'));

    final sent = (calls.single.arguments as Map).cast<String, Object?>();
    final scheduled = DateTime.parse(sent['scheduledDateTimeISO8601']! as String);
    expect(scheduled.isAtSameMomentAs(at), isTrue);
    expect(sent['timeZoneName'], 'UTC');
    expect(MemoryNotificationRepository.parseLink(sent['payload']! as String)!.queryParameters['id'], 'memory-1');
    final android = (sent['platformSpecifics']! as Map).cast<String, Object?>();
    expect(android['channelId'], MemoryNotificationRepository.channelId);
    expect((android['styleInformation']! as Map)['bigPicture'], '/covers/1');
  });

  test('is not allowed when Android refuses notifications', () async {
    answers['areNotificationsEnabled'] = false;

    expect(await sut.isAllowed(), isFalse);
  });

  test('has a launch link only when a notification started the app', () async {
    Map<String, Object?> launch({required bool byNotification}) => {
      'notificationLaunchedApp': byNotification,
      'notificationResponse': {
        'notificationId': 7,
        'notificationResponseType': 0,
        'payload': MemoryNotificationRepository.linkTo('memory-1'),
      },
    };

    answers['getNotificationAppLaunchDetails'] = launch(byNotification: false);
    expect(await sut.launchLink(), isNull);

    answers['getNotificationAppLaunchDetails'] = launch(byNotification: true);
    expect((await sut.launchLink())!.queryParameters['id'], 'memory-1');
  });
}
