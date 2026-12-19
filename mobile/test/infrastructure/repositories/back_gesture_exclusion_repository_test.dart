import 'dart:ui';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/infrastructure/repositories/back_gesture_exclusion.repository.dart';
import 'package:immich_mobile/platform/system_gesture_api.g.dart';

class _RecordingApi extends SystemGestureApi {
  final List<Rect?> calls = [];

  @override
  Future<void> setBackGestureExclusion(int left, int top, int right, int bottom) async =>
      calls.add(Rect.fromLTRB(left.toDouble(), top.toDouble(), right.toDouble(), bottom.toDouble()));

  @override
  Future<void> clearBackGestureExclusion() async => calls.add(null);
}

void main() {
  late _RecordingApi api;
  late BackGestureExclusionRepository sut;

  setUp(() {
    api = _RecordingApi();
    sut = BackGestureExclusionRepository(api);
  });

  test('widens the rectangle to whole pixels', () {
    sut.exclude(Object(), const Rect.fromLTRB(10.4, 20.6, 30.2, 40.0));

    expect(api.calls, [const Rect.fromLTRB(10, 20, 31, 40)]);
  });

  test('tells the platform once about a rectangle that has not moved a pixel', () {
    final owner = Object();
    sut.exclude(owner, const Rect.fromLTRB(10, 20, 30, 40));
    sut.exclude(owner, const Rect.fromLTRB(10.2, 20.2, 29.8, 39.8));

    expect(api.calls, hasLength(1));
  });

  test('only the owner of the exclusion clears it', () {
    final first = Object();
    final second = Object();
    sut.exclude(first, const Rect.fromLTRB(0, 0, 10, 10));
    sut.exclude(second, const Rect.fromLTRB(0, 50, 10, 60));

    sut.release(first);
    expect(api.calls.last, const Rect.fromLTRB(0, 50, 10, 60));

    sut.release(second);
    expect(api.calls.last, isNull);
  });
}
