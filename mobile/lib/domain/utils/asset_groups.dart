import 'package:collection/collection.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';

/// Photos taken at most this long before or after a group's best-ranked photo are the same burst.
const burstGap = Duration(minutes: 1);

/// Ranked photos gathered into groups, each shown as one tile: its best-ranked photo.
class AssetGroups {
  static const empty = AssetGroups._([], [], {});

  /// The best-ranked photo of each group, best first.
  final List<BaseAsset> covers;

  /// Every photo: each group's own, best first, before those of the next group.
  final List<BaseAsset> all;

  final Map<String, _Group> _groupOf;

  const AssetGroups._(this.covers, this.all, this._groupOf);

  factory AssetGroups._of(Iterable<List<BaseAsset>> groups) {
    final covers = <BaseAsset>[];
    final all = <BaseAsset>[];
    final groupOf = <String, _Group>{};
    for (final assets in groups) {
      final group = _Group(assets, start: all.length);
      covers.add(group.cover);
      all.addAll(group.assets);
      for (final asset in group.assets) {
        groupOf[asset.id] = group;
      }
    }
    return AssetGroups._(covers, all, groupOf);
  }

  /// Each photo in a group of its own.
  factory AssetGroups.ungrouped(List<BaseAsset> ranked) => AssetGroups._of([
    for (final asset in ranked) [asset],
  ]);

  /// Groups [ranked], best first, by stack and by capture time.
  ///
  /// Time is measured from a group's best-ranked photo, not from its latest member, so a long run of photos doesn't
  /// chain into one group, and photos ranked after [ranked] never change how these are grouped.
  factory AssetGroups.byShot(List<BaseAsset> ranked) {
    final groups = <List<BaseAsset>>[];
    final byStack = <String, List<BaseAsset>>{};
    final byTime = <int, List<BaseAsset>>{};
    int timeOf(BaseAsset asset) => asset.createdAt.millisecondsSinceEpoch;
    final gapMs = burstGap.inMilliseconds;

    // A group's best-ranked photo is never within the gap of another's, so a slot holds one group at most.
    int slotOf(int time) => (time / gapMs).floor();

    List<BaseAsset>? nearest(int time) {
      final slot = slotOf(time);
      return [slot - 1, slot, slot + 1]
          .map((slot) => byTime[slot])
          .nonNulls
          .where((group) => (timeOf(group.first) - time).abs() <= gapMs)
          .sortedBy<num>((group) => (timeOf(group.first) - time).abs())
          .firstOrNull;
    }

    for (final asset in ranked) {
      final stackId = asset is RemoteAsset ? asset.stackId : null;
      final time = timeOf(asset);
      var group = byStack[stackId] ?? nearest(time);
      if (group == null) {
        group = byTime[slotOf(time)] = [asset];
        groups.add(group);
      } else {
        group.add(asset);
      }
      if (stackId != null) {
        byStack[stackId] = group;
      }
    }
    return AssetGroups._of(groups);
  }

  /// These groups without the photos in [ids]. A group that loses its cover stays in place, showing its next best.
  AssetGroups without(Set<String> ids) => ids.isEmpty
      ? this
      : AssetGroups._of(
          _groupOf.values
              .toSet()
              .map((group) => group.assets.whereNot((asset) => ids.contains(asset.id)).toList())
              .where((assets) => assets.isNotEmpty),
        );

  /// How many photos the tile showing [asset] stands for.
  int sizeOf(BaseAsset asset) => _groupOf[asset.id]?.assets.length ?? 1;

  /// The photo on the tile that stands for [asset].
  BaseAsset coverOf(BaseAsset asset) => _groupOf[asset.id]?.cover ?? asset;

  /// Where the group of [asset] starts in [all].
  int? startOf(BaseAsset asset) => _groupOf[asset.id]?.start;

  bool showsSameTilesAs(AssetGroups other) =>
      identical(this, other) ||
      (const ListEquality<BaseAsset>(IdentityEquality()).equals(all, other.all) &&
          const ListEquality<BaseAsset>(IdentityEquality()).equals(covers, other.covers));
}

class _Group {
  final List<BaseAsset> assets;
  final int start;

  const _Group(this.assets, {required this.start});

  BaseAsset get cover => assets.first;
}
