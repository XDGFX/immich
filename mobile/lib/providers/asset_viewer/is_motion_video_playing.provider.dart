import 'dart:async';

import 'package:hooks_riverpod/hooks_riverpod.dart';

/// Whether to display the video part of a motion photo
final isPlayingMotionVideoProvider = StateNotifierProvider<IsPlayingMotionVideo, bool>((ref) {
  return IsPlayingMotionVideo();
});

class IsPlayingMotionVideo extends StateNotifier<bool> {
  IsPlayingMotionVideo() : super(false);

  static const automaticPlayLimit = Duration(seconds: 10);

  bool _muted = false;
  Timer? _automaticPlayTimer;

  bool get playing => state;

  /// Whether the play in progress started by itself, which makes it silent.
  bool get muted => _muted;

  set playing(bool value) {
    _endAutomaticPlay();
    state = value;
  }

  void toggle() {
    _endAutomaticPlay();
    state = !state;
  }

  /// A motion photo coming on screen plays once by itself unless [playsByItself] is false; anything else stops the
  /// play in progress.
  void onShown({required bool isMotionPhoto, bool playsByItself = true}) {
    playing = isMotionPhoto && playsByItself;
    if (playing) {
      _muted = true;
      // A clip that cannot be fetched never ends, and the photo would not come to rest on the still.
      _automaticPlayTimer = Timer(automaticPlayLimit, () => playing = false);
    }
  }

  void _endAutomaticPlay() {
    _muted = false;
    _automaticPlayTimer?.cancel();
    _automaticPlayTimer = null;
  }

  @override
  void dispose() {
    _automaticPlayTimer?.cancel();
    super.dispose();
  }
}
