import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/infrastructure/repositories/screen_privacy.repository.dart';
import 'package:immich_mobile/platform/screen_privacy_api.g.dart';

class _RecordingApi extends ScreenPrivacyApi {
  final calls = <bool>[];

  @override
  Future<void> setPrivate(bool isPrivate) async => calls.add(isPrivate);
}

void main() {
  final binding = TestWidgetsFlutterBinding.ensureInitialized();
  late _RecordingApi api;
  late ScreenPrivacyRepository sut;

  void appGoes(List<AppLifecycleState> states) => states.forEach(binding.handleAppLifecycleStateChanged);

  setUp(() {
    appGoes([.resumed]);
    api = _RecordingApi();
    sut = ScreenPrivacyRepository(api);
  });

  tearDown(() => appGoes([.resumed]));

  test('clears at once when released with the app on screen', () {
    sut.hold('page');
    sut.release('page');

    expect(api.calls, [true, false]);
  });

  test('stays private until every holder has let go', () {
    sut.hold('page');
    sut.hold('another page');
    sut.release('page');
    expect(api.calls, [true]);

    sut.release('another page');
    expect(api.calls, [true, false]);
  });

  test('released in the background, stays private until the app is back', () {
    sut.hold('page');
    appGoes([.inactive, .hidden, .paused]);
    sut.release('page');
    expect(api.calls, [true]);

    appGoes([.hidden, .inactive, .resumed]);
    expect(api.calls, [true, false]);
  });

  test('held again before the app is back, stays private', () {
    sut.hold('page');
    appGoes([.inactive, .hidden, .paused]);
    sut.release('page');
    sut.hold('reopened page');
    appGoes([.hidden, .inactive, .resumed]);

    expect(api.calls, isNot(contains(false)));
  });
}
