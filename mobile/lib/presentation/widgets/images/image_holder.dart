import 'package:flutter/painting.dart';

/// Keeps images loaded and decoded, so that a widget showing one of them has it in its first frame.
class ImageHolder {
  static final _listener = ImageStreamListener((image, _) => image.dispose(), onError: (_, _) {});

  Map<ImageProvider, ImageStream> _held = {};

  /// Holds exactly these [images], loaded in this order, and lets go of any other held before.
  void hold(Iterable<ImageProvider> images) {
    final previous = _held;
    _held = {for (final image in images.toSet()) image: previous.remove(image) ?? _load(image)};
    for (final stream in previous.values) {
      stream.removeListener(_listener);
    }
  }

  static ImageStream _load(ImageProvider image) {
    final stream = image.resolve(ImageConfiguration.empty)..addListener(_listener);
    // An image that starts from its thumbnail is only in the size-limited part of the cache. Asking again marks it live,
    // so it can be found for as long as it is held.
    final status = PaintingBinding.instance.imageCache.statusForKey(image);
    if (status.keepAlive && !status.live) {
      image.resolve(ImageConfiguration.empty);
    }
    return stream;
  }

  void dispose() => hold(const []);
}
