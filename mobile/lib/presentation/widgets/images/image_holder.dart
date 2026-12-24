import 'package:flutter/painting.dart';

/// Keeps images loaded and decoded, so that a widget showing one of them has it in its first frame.
class ImageHolder {
  static final _listener = ImageStreamListener((image, _) => image.dispose(), onError: (_, _) {});

  Map<ImageProvider, ImageStream> _held = {};

  /// Holds exactly these [images], loaded in this order, and lets go of any other held before.
  void hold(Iterable<ImageProvider> images) {
    final previous = _held;
    _held = {
      for (final image in images.toSet())
        image: previous.remove(image) ?? (image.resolve(ImageConfiguration.empty)..addListener(_listener)),
    };
    for (final stream in previous.values) {
      stream.removeListener(_listener);
    }
  }

  void dispose() => hold(const []);
}
