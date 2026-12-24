import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/dao/user_metadata.dart';
import 'package:immich_mobile/data/db/main/table/user/metadata.drift.dart';
import 'package:immich_mobile/domain/models/memory.model.dart';
import 'package:immich_mobile/domain/models/user_metadata.model.dart';
import 'package:immich_mobile/domain/services/memory.service.dart';
import 'package:immich_mobile/domain/services/memory_notification.service.dart';
import 'package:immich_mobile/infrastructure/repositories/memory.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/memory_cover.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/memory_notification.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/memory_notification_state.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/personal_settings.repository.dart';
import 'package:mocktail/mocktail.dart';

import '../repository_context.dart';

/// Android's side: alarms that fire when the test says so, and what the user has been shown.
class _FakeNotifications extends Fake implements MemoryNotificationRepository {
  bool allowed = true;
  final Map<int, ({DateTime at, MemoryNotification notification})> alarms = {};
  final Map<int, MemoryNotification> shade = {};
  final List<MemoryNotification> shown = [];

  void fireAlarms(DateTime now) {
    for (final id in alarms.keys.toList()) {
      if (!alarms[id]!.at.isAfter(now)) {
        _post(id, alarms.remove(id)!.notification);
      }
    }
  }

  void _post(int id, MemoryNotification notification) {
    if (allowed) {
      shade[id] = notification;
      shown.add(notification);
    }
  }

  @override
  Future<bool> isAllowed() async => allowed;

  @override
  Future<Set<int>> pending() async => alarms.keys.toSet();

  @override
  Future<void> schedule(int id, DateTime at, MemoryNotification notification) async =>
      alarms[id] = (at: at, notification: notification);

  @override
  Future<void> show(int id, MemoryNotification notification) async => _post(id, notification);

  @override
  Future<void> cancel(int id) async {
    alarms.remove(id);
    shade.remove(id);
  }
}

class _MockCovers extends Mock implements MemoryCoverRepository {}

void main() {
  late MediumRepositoryContext ctx;
  late _FakeNotifications notifications;
  late _MockCovers covers;
  late String ownerId;
  late DateTime now;
  late MemoryNotificationService sut;

  // Monday, with the server's nightly run behind it
  final monday = DateTime(2026, 3, 9);
  DateTime at(int day, int hour, [int minute = 0]) => DateTime(2026, 3, 9 + day, hour, minute);

  /// A card for [days] calendar days from [day], 0 being Monday.
  Future<String> newCard(
    String title, {
    int day = 0,
    int days = 3,
    double rank = 2.5,
    String kind = 'trip',
    DateTime? createdAt,
  }) async {
    final showAt = DateTime.utc(2026, 3, 9 + day);
    final memory = await ctx.newMemory(
      ownerId: ownerId,
      type: MemoryTypeEnum.collection,
      data: MemoryData(kind: kind, title: title, subtitle: '$title subtitle', rank: rank),
      createdAt: createdAt ?? at(day - 3, 0),
      showAt: showAt,
      hideAt: showAt.add(Duration(days: days)).subtract(const Duration(milliseconds: 1)),
    );
    final asset = await ctx.newRemoteAsset(ownerId: ownerId);
    await ctx.newMemoryAsset(memoryId: memory.id, assetId: asset.id);
    return memory.id;
  }

  /// Runs the hourly worker from [from] to [to], with every alarm firing on time.
  Future<void> workHourly(DateTime from, DateTime to) async {
    for (now = from; !now.isAfter(to); now = now.add(const Duration(hours: 1))) {
      notifications.fireAlarms(now);
      await sut.plan(catchUp: true);
    }
  }

  List<String> shownTitles() => [for (final notification in notifications.shown) notification.title];

  Map<DateTime, String> planned() => {
    for (final alarm in notifications.alarms.values) alarm.at: alarm.notification.title,
  };

  setUp(() async {
    ctx = MediumRepositoryContext();
    ownerId = (await ctx.newUser()).id;
    await PersonalSettingsRepository.ensureInitialized(ctx.db);
    notifications = _FakeNotifications();
    covers = _MockCovers();
    when(() => covers.fetch(any())).thenAnswer((call) async => '/covers/${call.positionalArguments.single}');
    when(() => covers.keepOnly(any())).thenAnswer((_) async {});
    now = monday;
    sut = MemoryNotificationService(
      memories: MemoryService(MemoryRepository(ctx.db)),
      metadata: UserMetadataRepository(ctx.db),
      notifications: notifications,
      state: MemoryNotificationStateRepository(ctx.db),
      covers: covers,
      userId: () => ownerId,
      titleOf: (memory) => memory.data.title!,
      now: () => now,
    );
  });

  tearDown(() async {
    PersonalSettingsRepository.reset();
    await ctx.dispose();
  });

  test('plans the best new card of each coming morning, with its text and cover', () async {
    await newCard('Lesser', rank: 2.9);
    final best = await newCard('Best', rank: 2.1);
    await newCard('Tomorrow', day: 1);

    await sut.plan();

    expect(planned(), {at(0, 8): 'Best', at(1, 8): 'Tomorrow'});
    final notification = notifications.alarms.values.first.notification;
    expect(notification.memoryId, best);
    expect(notification.body, 'Best subtitle');
    expect(notification.coverPath, startsWith('/covers/'));
  });

  test('plans a card without its cover when the cover cannot be had', () async {
    when(() => covers.fetch(any())).thenAnswer((_) async => null);
    await newCard('Trip');

    await sut.plan();

    expect(planned(), {at(0, 8): 'Trip'});
  });

  test('shows one notification a day however often the worker runs', () async {
    await newCard('Monday best', rank: 2.1);
    await newCard('Monday second', rank: 2.2);
    await newCard('Tuesday', day: 1);

    await workHourly(monday, at(3, 23));

    expect(shownTitles(), ['Monday best', 'Tuesday']);
  });

  test('is shown by the alarm alone when the worker never runs again', () async {
    await newCard('Monday');
    await newCard('Wednesday', day: 2);

    await sut.plan(catchUp: true);
    notifications.fireAlarms(at(2, 9));

    expect(shownTitles(), ['Monday', 'Wednesday']);
  });

  test('moves on to the next best card when the best was opened in the app', () async {
    final best = await newCard('Best', rank: 2.1);
    await newCard('Second', rank: 2.2);
    await sut.plan();

    await sut.markSeen(best);

    expect(planned(), {at(0, 8): 'Second'});
  });

  test('plans nothing when the only new card was opened in the app', () async {
    final only = await newCard('Only');
    await sut.plan();

    await sut.markSeen(only);
    await workHourly(monday, at(2, 23));

    expect(shownTitles(), isEmpty);
  });

  test('takes the notification away once its card is opened in the app, and shows no other that day', () async {
    final best = await newCard('Best', rank: 2.1);
    await newCard('Second', rank: 2.2);
    await workHourly(monday, at(0, 9));
    expect(notifications.shade.values.single.memoryId, best);

    await sut.markSeen(best);
    await workHourly(at(0, 10), at(0, 23));

    expect(notifications.shade, isEmpty);
    expect(shownTitles(), ['Best']);
  });

  test("leaves a card out until its own local day", () async {
    await newCard('In four days', day: 4);

    await sut.plan();
    expect(planned(), isEmpty);

    now = at(1, 0);
    await sut.plan();
    expect(planned(), {at(4, 8): 'In four days'});
  });

  test('leaves out a card whose last day has passed', () async {
    await newCard('Over', day: -3, createdAt: at(-1, 10));

    await sut.plan(catchUp: true);

    expect(planned(), isEmpty);
  });

  test('leaves out a card that lost to another one, even while it is still on show', () async {
    await newCard('Sunday best', day: -1, rank: 2.1);
    await newCard('Sunday second', day: -1, rank: 2.2);

    await workHourly(at(-1, 0), at(1, 23));

    expect(shownTitles(), ['Sunday best']);
  });

  test('keeps a card the phone hears of too late for its first morning for the next one', () async {
    // a recap: made on the day it starts, here with the phone offline until the afternoon
    await newCard('Recap', kind: 'year_recap', rank: 0.5, days: 10, createdAt: at(0, 0));
    await newCard('Tuesday', day: 1, rank: 2.1);
    await newCard('Wednesday', day: 2, rank: 2.1);

    await workHourly(at(0, 14), at(4, 23));

    expect(shownTitles(), ['Recap', 'Wednesday']);
  });

  test('keeps a card made after the morning for the next one', () async {
    await newCard('Back here', kind: 'back_here', createdAt: at(0, 15));

    await workHourly(at(0, 16), at(2, 23));

    expect(shownTitles(), ['Back here']);
    expect(planned(), isEmpty);
  });

  test('shows nothing for an "On this day" card alone, new kind or old', () async {
    await newCard('On this day', kind: 'on_this_day', days: 1, rank: 4.1);
    final old = await ctx.newMemory(
      ownerId: ownerId,
      createdAt: at(-3, 0),
      showAt: DateTime.utc(2026, 3, 9),
      hideAt: DateTime.utc(2026, 3, 9, 23, 59),
    );
    await ctx.newMemoryAsset(
      memoryId: old.id,
      assetId: (await ctx.newRemoteAsset(ownerId: ownerId)).id,
    );

    await workHourly(monday, at(0, 23));

    expect(shownTitles(), isEmpty);
  });

  test('passes over an "On this day" card for a lesser new card', () async {
    await newCard('On this day', kind: 'on_this_day', days: 1, rank: 4.1);
    await newCard('Theme', kind: 'theme', rank: 5.5);

    await sut.plan();

    expect(planned(), {at(0, 8): 'Theme'});
  });

  test('drops what is planned when a card is deleted', () async {
    final card = await newCard('Deleted');
    await sut.plan();

    await (ctx.db.delete(ctx.db.memoryEntity)..where((row) => row.id.equals(card))).go();
    await sut.plan();

    expect(planned(), isEmpty);
  });

  group('switched off', () {
    test('by its own switch, drops what is planned, and comes back with the switch', () async {
      await newCard('Trip');
      await sut.plan();

      await PersonalSettingsRepository.maybeInstance!.write(.memoryNotifications, false);
      await sut.plan();
      expect(planned(), isEmpty);

      await PersonalSettingsRepository.maybeInstance!.write(.memoryNotifications, true);
      await sut.plan();
      expect(planned(), {at(0, 8): 'Trip'});
    });

    test('by the memories preference, as last synced, drops what is planned', () async {
      await newCard('Trip');
      await sut.plan();

      await ctx.db
          .into(ctx.db.userMetadataEntity)
          .insert(
            UserMetadataEntityCompanion.insert(
              userId: ownerId,
              key: UserMetadataKey.preferences,
              value: {
                'memories': {'enabled': false},
              },
            ),
          );
      await workHourly(monday, at(0, 23));

      expect(shownTitles(), isEmpty);
      expect(planned(), isEmpty);
    });
  });

  test('without the permission plans nothing, and still has the morning to show it once allowed', () async {
    await newCard('Trip');
    await sut.plan();
    notifications.allowed = false;

    await workHourly(monday, at(0, 9));
    expect(planned(), isEmpty);

    notifications.allowed = true;
    await workHourly(at(0, 10), at(0, 23));
    expect(shownTitles(), ['Trip']);
  });

  group('a card that arrives after 8 on its first morning', () {
    test('is shown by the worker, once', () async {
      await newCard('Late');

      await workHourly(at(0, 9), at(0, 23));

      expect(shownTitles(), ['Late']);
    });

    test('is not shown over the open app', () async {
      now = at(0, 9);
      await newCard('Late');

      await sut.plan();

      expect(shownTitles(), isEmpty);
    });

    test('waits for the next morning from noon', () async {
      await newCard('Late');

      await workHourly(at(0, MemoryNotificationService.lastHour), at(0, 23));

      expect(shownTitles(), isEmpty);
      expect(planned(), {at(1, 8): 'Late'});
    });
  });

  test('shows a late alarm itself, once', () async {
    await newCard('Trip');
    await sut.plan();

    now = at(0, 8, 20);
    await sut.plan(catchUp: true);
    notifications.fireAlarms(at(0, 8, 40));

    expect(shownTitles(), ['Trip']);
  });

  test('signing out drops what is planned and on show', () async {
    await newCard('Monday');
    await newCard('Tuesday', day: 1);
    await workHourly(monday, at(0, 9));

    await sut.clear();

    expect(notifications.alarms, isEmpty);
    expect(notifications.shade, isEmpty);
    verify(() => covers.keepOnly({})).called(1);
  });

  test('a failure stays inside', () async {
    await newCard('Trip');
    when(() => covers.keepOnly(any())).thenThrow(StateError('disk full'));

    await expectLater(sut.plan(catchUp: true), completes);
  });
}
