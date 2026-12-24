import 'dart:async';

import 'package:fake_async/fake_async.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/utils/refresh_on_change.dart';

void main() {
  late StreamController<void> changes;
  late int fetches;
  late StreamSubscription<int> subscription;

  setUp(() => changes = StreamController.broadcast());

  tearDown(() => changes.close());

  void start(FakeAsync async) {
    fetches = 0;
    subscription = refreshOnChange(changes: changes.stream, fetch: () async => ++fetches).listen((_) {});
    async.flushMicrotasks();
  }

  test('fetches at once, and again at once for a change after a quiet spell', () {
    fakeAsync((async) {
      start(async);
      expect(fetches, 1);

      async.elapse(kRefreshSpacing);
      changes.add(null);
      async.flushMicrotasks();
      expect(fetches, 2);
      unawaited(subscription.cancel());
    });
  });

  test('makes one refresh of a burst, and none without a change', () {
    fakeAsync((async) {
      start(async);
      for (var i = 0; i < 20; i++) {
        changes.add(null);
        async.elapse(kRefreshSpacing ~/ 40);
      }
      expect(fetches, 1);

      async.elapse(kRefreshSpacing * 5);
      expect(fetches, 2);
      unawaited(subscription.cancel());
    });
  });

  test('holds changes while paused', () {
    fakeAsync((async) {
      start(async);
      async.elapse(kRefreshSpacing);
      subscription.pause();
      changes
        ..add(null)
        ..add(null);
      async.elapse(kRefreshSpacing * 3);
      expect(fetches, 1);

      subscription.resume();
      async.flushMicrotasks();
      expect(fetches, 2);
      unawaited(subscription.cancel());
    });
  });
}
