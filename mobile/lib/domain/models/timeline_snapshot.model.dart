import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';

/// The main timeline as it last loaded: drawn on a cold start until its live queries return.
class TimelineSnapshot {
  /// Whose timeline it is and how it was grouped and stacked; a snapshot under another key is not drawn.
  final String key;
  final List<TimeBucket> buckets;

  /// The first tiles of the timeline, in its order.
  final List<BaseAsset> assets;

  const TimelineSnapshot({required this.key, required this.buckets, required this.assets});

  int get totalAssets => buckets.fold(0, (count, bucket) => count + bucket.assetCount);

  bool covers(int index, int count) => index + count <= assets.length || assets.length >= totalAssets;
}
