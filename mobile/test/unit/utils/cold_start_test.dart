import 'dart:async';

import 'package:fake_async/fake_async.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/utils/cold_start.dart';

void main() {
  late int deferred;
  late int allowed;

  setUp(() {
    deferred = 0;
    allowed = 0;
  });

  ColdStart create() => ColdStart(
    deferFirstFrame: () => deferred++,
    allowFirstFrame: () => allowed++,
    timeout: const Duration(seconds: 2),
  );

  bool isReleased(ColdStart sut, FakeAsync async) {
    var released = false;
    unawaited(sut.released.then((_) => released = true));
    async.flushMicrotasks();
    return released;
  }

  test('a held splash is let go once the main timeline is shown, and work waiting on it goes ahead', () {
    fakeAsync((async) {
      final sut = create();
      sut.holdSplash();
      expect((deferred, allowed), (1, 0));
      expect(isReleased(sut, async), isFalse);

      sut.timelineShown();
      sut.timelineShown();

      expect((deferred, allowed), (1, 1));
      expect(isReleased(sut, async), isTrue);
    });
  });

  test('a held splash is let go after the timeout when the timeline never shows', () {
    fakeAsync((async) {
      final sut = create();
      sut.holdSplash();

      async.elapse(sut.timeout - const Duration(milliseconds: 1));
      expect((allowed, isReleased(sut, async)), (0, false));

      async.elapse(const Duration(milliseconds: 1));
      expect((allowed, isReleased(sut, async)), (1, true));

      sut.timelineShown();
      expect(allowed, 1);
    });
  });

  test('skipping releases at once without touching the first frame, and a later hold does nothing', () {
    fakeAsync((async) {
      final sut = create();
      sut.skip('signed out');
      sut.holdSplash();

      expect((deferred, allowed), (0, 0));
      expect(isReleased(sut, async), isTrue);
      expect(sut.isHoldingSplash, isFalse);
    });
  });
}
