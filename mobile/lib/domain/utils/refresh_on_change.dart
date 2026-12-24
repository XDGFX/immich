import 'dart:async';

/// At most one refresh starts this soon after the last, so a sync that commits batch after batch does not requery for
/// each. A change after a quiet spell, such as the user's own edit, refreshes at once.
const Duration kRefreshSpacing = Duration(seconds: 1);

/// [fetch]'s result, and again after each of [changes]. Changes that arrive during a fetch, within [spacing] of the last
/// one or while the listener is paused become a single refresh afterwards.
Stream<T> refreshOnChange<T>({
  required Stream<Object?> changes,
  required Future<T> Function() fetch,
  Duration spacing = kRefreshSpacing,
}) => Stream.multi((controller) {
  var changed = true;
  var fetching = false;
  Timer? spacer;

  Future<void> refresh() async {
    if (!changed || fetching || spacer != null || controller.isPaused || controller.isClosed) {
      return;
    }
    changed = false;
    fetching = true;
    try {
      final result = await fetch();
      if (!controller.isClosed) {
        controller.add(result);
      }
    } catch (error, stack) {
      if (!controller.isClosed) {
        controller.addError(error, stack);
      }
    }
    fetching = false;
    if (controller.isClosed) {
      return;
    }
    spacer = Timer(spacing, () {
      spacer = null;
      unawaited(refresh());
    });
  }

  final subscription = changes.listen((_) {
    changed = true;
    unawaited(refresh());
  }, onError: controller.addError);
  controller
    ..onResume = () {
      unawaited(refresh());
    }
    ..onCancel = () {
      spacer?.cancel();
      unawaited(controller.close());
      return subscription.cancel();
    };
  unawaited(refresh());
});
