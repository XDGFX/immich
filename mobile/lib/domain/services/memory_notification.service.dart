import 'package:collection/collection.dart';
import 'package:immich_mobile/data/db/main/dao/user_metadata.dart';
import 'package:immich_mobile/domain/models/memory.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/services/memory.service.dart';
import 'package:immich_mobile/infrastructure/repositories/memory_cover.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/memory_notification.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/memory_notification_state.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/personal_settings.repository.dart';
import 'package:logging/logging.dart';

/// Tells the user about the best new memory card, at most once a day, in the morning.
///
/// The server makes cards days ahead, so each run leaves Android an alarm for every coming morning it knows a card for.
/// Showing one then needs neither the network nor the app.
class MemoryNotificationService {
  static const morningHour = 8;

  /// From this hour, a card that missed its alarm is no longer shown.
  static const lastHour = 12;

  /// The server makes cards up to three days ahead.
  static const _daysAhead = 3;

  /// Each day has an id of its own, so that planning tomorrow leaves today's notification alone.
  static const _firstId = 7100;
  static const _idCount = 7;

  static final _log = Logger('MemoryNotificationService');

  final MemoryService _memories;
  final UserMetadataRepository _metadata;
  final MemoryNotificationRepository _notifications;
  final MemoryNotificationStateRepository _state;
  final MemoryCoverRepository _covers;
  final String? Function() _userId;
  final String Function(Memory memory) _titleOf;
  final DateTime Function() _now;

  const MemoryNotificationService({
    required this._memories,
    required this._metadata,
    required this._notifications,
    required this._state,
    required this._covers,
    required this._userId,
    required this._titleOf,
    this._now = DateTime.now,
  });

  /// Brings the planned notifications in line with the memories on the phone.
  ///
  /// With [catchUp], also shows today's at once if its alarm has not: for the background worker, as the app itself is
  /// already showing the card.
  Future<void> plan({bool catchUp = false}) => _guard('plan', () => _plan(catchUp: catchUp));

  /// Notes that a card was opened, so that it is not announced again.
  Future<void> markSeen(String memoryId) => _guard('mark a memory as seen', () async {
    await _state.markSeen(memoryId);
    final announced = await _state.announced();
    for (final MapEntry(key: day, value: announcedId) in announced.entries) {
      if (announcedId == memoryId) {
        await _notifications.cancel(_idOf(day));
      }
    }
    await _plan(catchUp: false);
  });

  /// Drops every notification, planned or on show, for when the user signs out.
  Future<void> clear() => _guard('clear', () async {
    for (var id = _firstId; id < _firstId + _idCount; id++) {
      await _notifications.cancel(id);
    }
    await _covers.keepOnly(const {});
  });

  Future<void> _plan({required bool catchUp}) async {
    final now = _now();
    final today = _dayOf(now);
    await _state.forgetOld(now);

    final announced = await _state.announced();
    final pending = await _notifications.pending();
    final cards = await _newCards({
      for (final MapEntry(key: day, value: memoryId) in announced.entries)
        if (day.isBefore(today)) memoryId,
    });
    final covers = <String>{};
    var lastAnnounced = announced.keys.where((day) => day.isBefore(today)).maxOrNull;

    for (var i = 0; i <= _daysAhead; i++) {
      final day = today.add(Duration(days: i));
      final card = _bestOf(cards, day, since: lastAnnounced);
      final id = _idOf(day);
      final morning = _morningOf(day);
      covers.addAll([?card?.cover.id]);

      if (!morning.isAfter(now)) {
        final isPending = pending.contains(id);
        if (await _planToday(day, card, announced: announced[day], isPending: isPending, catchUp: catchUp)) {
          lastAnnounced = day;
        }
      } else if (card == null) {
        await _withdraw(day);
      } else {
        final notification = await _describe(card);
        await _state.announce(day, card.id);
        await _notifications.schedule(id, morning, notification);
        lastAnnounced = day;
      }
    }
    await _covers.keepOnly(covers);
  }

  /// Handles a day whose alarm was due already, though Android may still be holding it back. Returns whether the day has
  /// its notification, shown or still held back.
  Future<bool> _planToday(
    DateTime day,
    Memory? card, {
    required String? announced,
    required bool isPending,
    required bool catchUp,
  }) async {
    final wasShown = announced != null && !isPending;
    if (wasShown) {
      return true;
    }
    final isHeldBack = isPending && announced == card?.id;
    if (isPending && !isHeldBack) {
      await _withdraw(day);
    }
    if (card == null || !catchUp || _now().hour >= lastHour) {
      return isHeldBack;
    }

    final notification = await _describe(card);
    await _notifications.cancel(_idOf(day));
    // Noted first, so that a worker stopped in between misses a notification rather than repeating it.
    await _state.announce(day, card.id);
    await _notifications.show(_idOf(day), notification);
    return true;
  }

  Future<void> _withdraw(DateTime day) async {
    await _notifications.cancel(_idOf(day));
    await _state.withdraw(day);
  }

  Future<MemoryNotification> _describe(Memory card) async => (
    memoryId: card.id,
    title: _titleOf(card),
    body: card.data.subtitle,
    coverPath: await _covers.fetch(card.cover.id),
  );

  /// Every card worth a notification that has not had one; none while notifications are off.
  Future<List<Memory>> _newCards(Set<String> alreadyAnnounced) async {
    final userId = _userId();
    if (userId == null ||
        !PersonalSettingsRepository.current[PersonalSetting.memoryNotifications] ||
        !((await _metadata.getPreferences(userId))?.memoriesEnabled ?? true) ||
        !await _notifications.isAllowed()) {
      return const [];
    }

    final seen = await _state.seen();
    return [
      for (final memory in await _memories.getAll(userId))
        if (!memory.isOnThisDay &&
            memory.seenAt == null &&
            !seen.contains(memory.id) &&
            !alreadyAnnounced.contains(memory.id))
          memory,
    ];
  }

  /// The best card on show on [day] whose first morning came after that of the last notification, on [since].
  static Memory? _bestOf(List<Memory> cards, DateTime day, {required DateTime? since}) => minBy(
    cards.where((card) {
      final hideDay = card.hideAt == null ? null : _dayOf(card.hideAt!.toUtc());
      final firstMorning = _firstMorningOf(card);
      return (hideDay == null || !hideDay.isBefore(day)) &&
          !firstMorning.isAfter(day) &&
          (since == null || firstMorning.isAfter(since));
    }),
    (card) => card.laneRank,
  );

  /// The day of the first morning that finds the card made and on show.
  static DateTime _firstMorningOf(Memory card) {
    final showDay = card.showAt == null ? null : _dayOf(card.showAt!.toUtc());
    final createdAt = card.createdAt.toLocal();
    final createdDay = _dayOf(createdAt);
    final firstMorning = createdAt.isBefore(_morningOf(createdDay))
        ? createdDay
        : createdDay.add(const Duration(days: 1));
    return showDay != null && showDay.isAfter(firstMorning) ? showDay : firstMorning;
  }

  /// The calendar day, held as midnight UTC like a memory's `showAt`.
  static DateTime _dayOf(DateTime time) => DateTime.utc(time.year, time.month, time.day);

  static DateTime _morningOf(DateTime day) => DateTime(day.year, day.month, day.day, morningHour);

  static int _idOf(DateTime day) => _firstId + day.difference(DateTime.utc(1970)).inDays % _idCount;

  static Future<void> _guard(String action, Future<void> Function() run) async {
    try {
      await run();
    } catch (error, stack) {
      _log.warning('Memory notifications: could not $action', error, stack);
    }
  }
}
