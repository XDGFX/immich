import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/darkroom.model.dart';
import 'package:immich_mobile/domain/utils/darkroom.dart';

import 'darkroom_fixtures.dart';

List<String> _ids(Iterable<DarkroomShot> shots) => [for (final shot in shots) shot.original.asset.id];

DarkroomGroup _group(List<DarkroomFile> files) => DarkroomGroup(darkroomShots(files));

Set<String> _keysOf(DarkroomGroup group, {int take = 1 << 30}) => {
  for (final shot in group.shots.take(take)) ...shot.keys,
};

void main() {
  group('darkroomShots', () {
    test('a server stack is one shot shown by its RAW, with its newest Lightroom export', () {
      final shots = darkroomShots([
        serverFile('jpg', stackId: 'stack', software: ''),
        serverFile('raw', name: 'P1000123.RW2', stackId: 'stack'),
        serverFile('old-edit', stackId: 'stack', software: lightroom, savedAt: morning.add(const Duration(days: 1))),
        serverFile('new-edit', stackId: 'stack', software: lightroom, savedAt: morning.add(const Duration(days: 2))),
      ]);

      expect(_ids(shots), ['raw']);
      expect(shots.single.newestExport?.asset.id, 'new-edit');
    });

    test('a shot without a RAW is shown by its JPG', () {
      final shot = darkroomShots([serverFile('jpg', software: '')]).single;

      expect(shot.original.asset.id, 'jpg');
      expect(darkroomKindLabel(shot), 'JPG');
    });

    test('a RAW carries no kind label', () {
      expect(darkroomKindLabel(darkroomShots([serverFile('raw', name: 'P1000123.RW2')]).single), isNull);
    });

    test('the unstacked RAW and JPG of one Pixel shot are one shot', () {
      final shots = darkroomShots([
        serverFile('jpg', name: 'PXL_20260314_090000123.RAW-01.COVER.jpg'),
        phoneFile('raw', name: 'PXL_20260314_090000123.RAW-02.ORIGINAL.dng'),
      ]);

      expect(shots.single.original.asset.name, endsWith('.dng'));
    });

    test('an unstacked export joins the shot taken in its second, whatever its name', () {
      final shots = darkroomShots([
        serverFile('raw', name: 'P1000123.RW2', at: const Duration(milliseconds: 100)),
        serverFile('other', at: const Duration(seconds: 5)),
        phoneFile('edit', name: 'IMG_0001.jpg', software: lightroom, at: const Duration(milliseconds: 900)),
      ]);

      expect(_ids(shots), ['raw', 'other']);
      expect(shots.first.newestExport?.asset.id, 'edit');
      expect(shots.first.keys, containsAll(darkroomKeys(shots.first.newestExport!.asset)));
    });

    test('a file named like an export is a camera file unless Lightroom wrote it', () {
      final shots = darkroomShots([phoneFile('jpg', name: 'PXL_20260314_090000123.RAW-02.ORIGINAL.jpg', software: '')]);

      expect(shots.single.original.asset.id, 'jpg');
      expect(shots.single.newestExport, isNull);
    });

    test("an export with no shot in its second, and Lightroom's own RAW copy, show nothing", () {
      final shots = darkroomShots([
        phoneFile('edit', software: lightroom),
        phoneFile('raw-copy', name: 'P1000123.dng', software: lightroom, at: const Duration(minutes: 1)),
      ]);

      expect(shots, isEmpty);
    });
  });

  group('darkroomGroups', () {
    test('a gap of darkroomGroupGap starts a new group, and a shorter one does not', () {
      final justUnder = darkroomGroupGap - const Duration(seconds: 1);
      final groups = darkroomGroups(
        darkroomShots([
          serverFile('a'),
          serverFile('b', at: justUnder),
          serverFile('c', at: justUnder + darkroomGroupGap),
        ]),
      );

      expect(
        [for (final group in groups) _ids(group.shots)],
        [
          ['a', 'b'],
          ['c'],
        ],
      );
    });

    test("a group's place is the one most of its shots were taken in", () {
      final group = _group([
        serverFile('a', place: 'Hobart'),
        serverFile('b', place: 'Bruny Island', at: const Duration(minutes: 1)),
        serverFile('c', place: 'Bruny Island', at: const Duration(minutes: 2)),
        serverFile('d', at: const Duration(minutes: 3)),
      ]);

      expect(group.place, 'Bruny Island');
    });
  });

  group('group toggle', () {
    final group = _group([serverFile('a'), serverFile('b', at: const Duration(minutes: 1))]);

    test('marks a whole group, part of one and none of one', () {
      expect(groupMark(group, _keysOf(group)), GroupMark.all);
      expect(groupMark(group, _keysOf(group, take: 1)), GroupMark.some);
      expect(groupMark(group, const {}), GroupMark.none);
    });

    test('a tap on a part group brings every photo back', () {
      expect(groupMark(group, toggleGroup(_keysOf(group, take: 1), group)), GroupMark.all);
    });

    test('a tap on a whole group leaves it all out, and another brings it all in', () {
      final out = toggleGroup(_keysOf(group), group);

      expect(groupMark(group, out), GroupMark.none);
      expect(groupMark(group, toggleGroup(out, group)), GroupMark.all);
    });

    test('a toggle leaves the members of other groups alone', () {
      final other = _group([serverFile('elsewhere', at: const Duration(days: 3))]);
      final members = {..._keysOf(other), ..._keysOf(group)};

      expect(groupMark(other, toggleGroup(members, group)), GroupMark.all);
    });

    test('a tap on a tile leaves it out, and another puts it back', () {
      final shot = group.shots.first;
      final out = toggleShot(_keysOf(group), shot);

      expect(isShotIn(shot, out), isFalse);
      expect(isShotIn(group.shots.last, out), isTrue);
      expect(isShotIn(shot, toggleShot(out, shot)), isTrue);
    });
  });

  group('shootName', () {
    final now = DateTime(2026, 12, 21);
    DarkroomGroup at(DateTime time, {String? place}) => DarkroomGroup(
      darkroomShots([serverFile('${time.toIso8601String()}$place', at: time.difference(morning), place: place)]),
    );

    final saturday = DateTime(2026, 12, 12, 10);

    test('names one group by its place and day', () {
      expect(shootName([at(saturday, place: 'Bruny Island')], now: now), 'Bruny Island · Sat 12 Dec');
    });

    test('joins two places, counts any after that, and spans the days', () {
      final sunday = saturday.add(const Duration(days: 1));

      expect(
        shootName([at(saturday, place: 'Hobart'), at(sunday, place: 'Bruny Island')], now: now),
        'Hobart & Bruny Island · 12–13 Dec',
      );
      expect(
        shootName([
          at(saturday, place: 'A'),
          at(saturday, place: 'B'),
          at(sunday, place: 'C'),
          at(sunday, place: 'D'),
        ], now: now),
        'A, B +2 · 12–13 Dec',
      );
    });

    test('names the months of a span across them, and the year when it is not this one', () {
      expect(shootName([at(DateTime(2026, 11, 30)), at(DateTime(2026, 12, 1))], now: now), '30 Nov–1 Dec');
      expect(shootName([at(DateTime(2025, 3, 1, 12))], now: now), 'Sat 1 Mar 2025');
    });

    test('a shoot with nothing in it has the empty name', () {
      expect(shootName(const [], now: now), emptyShootName);
    });
  });

  group('sendOffer', () {
    final shots = darkroomShots([
      serverFile('downloaded', fileSize: 30, onPhone: true),
      serverFile('server-only', at: const Duration(minutes: 1), fileSize: 25),
      phoneFile('phone-only', at: const Duration(minutes: 2)),
    ]);

    test('offers nothing for an empty shoot', () {
      expect(sendOffer(const [], const {}), isA<NothingToSend>());
    });

    test('offers every shot, with the originals to download and their size, before any has gone', () {
      final offer = sendOffer(shots, const {}) as SendFresh;

      expect(_ids(offer.shots), _ids(shots));
      expect(offer.isNew, isFalse);
      expect(offer.downloads, 1);
      expect(offer.bytes, 55);
    });

    test('offers only the new shots once some have gone', () {
      final offer = sendOffer(shots, shots.first.keys) as SendFresh;

      expect(_ids(offer.shots), _ids(shots.skip(1)));
      expect(offer.isNew, isTrue);
    });

    test('says all are in Lightroom once every shot has gone', () {
      final sent = {for (final shot in shots) ...shot.keys};

      expect((sendOffer(shots, sent) as AllSent).count, shots.length);
    });
  });
}
