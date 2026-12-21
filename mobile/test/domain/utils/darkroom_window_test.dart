import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/darkroom.model.dart';
import 'package:immich_mobile/domain/utils/darkroom.dart';
import 'package:immich_mobile/domain/utils/darkroom_window.dart';

import 'darkroom_fixtures.dart';

final _apart = darkroomGroupGap * 2;

List<String> _fileIds(DarkroomWindow window) => [for (final file in window.files) file.asset.id]..sort();

void main() {
  final opened = DarkroomWindow([serverFile('opened', at: _apart * 2)]);

  group('withOlder', () {
    test('leaves a full batch\'s farthest group for the next batch, which may run on past it', () {
      final batch = [serverFile('partial', at: Duration.zero), serverFile('whole', at: _apart)];

      final window = opened.withOlder(batch, isFull: true);

      expect(_fileIds(window), ['opened', 'whole']);
      expect(window.oldest, batch.last.takenAt);
      expect(window.reachedStart, isFalse);
    });

    test('keeps a full batch that is one group, so the window still grows', () {
      final batch = [serverFile('a', at: Duration.zero), serverFile('b', at: const Duration(minutes: 1))];

      expect(_fileIds(opened.withOlder(batch, isFull: true)), ['a', 'b', 'opened']);
    });

    test('keeps all of a batch that is not full, which reaches the start', () {
      final window = opened.withOlder([
        serverFile('first', at: Duration.zero),
        serverFile('second', at: _apart),
      ], isFull: false);

      expect(_fileIds(window), ['first', 'opened', 'second']);
      expect(window.reachedStart, isTrue);
    });
  });

  group('withNewer', () {
    test('leaves a full batch\'s farthest group for the next batch', () {
      final batch = [serverFile('whole', at: _apart * 3), serverFile('partial', at: _apart * 4)];

      final window = opened.withNewer(batch, isFull: true);

      expect(_fileIds(window), ['opened', 'whole']);
      expect(window.reachedEnd, isFalse);
    });

    test('keeps all of a batch that is not full, which reaches the end', () {
      final window = opened.withNewer([serverFile('last', at: _apart * 3)], isFull: false);

      expect(_fileIds(window), ['last', 'opened']);
      expect(window.reachedEnd, isTrue);
    });
  });

  test('finds the shot holding any key of a file', () {
    final window = DarkroomWindow([
      serverFile('raw', name: 'P1000123.RW2', stackId: 'stack'),
      serverFile('edit', stackId: 'stack', software: lightroom),
    ]);
    final edit = window.files.last.asset;

    expect(window.shotOf(darkroomKeys(edit))?.original.asset.id, 'raw');
  });
}
