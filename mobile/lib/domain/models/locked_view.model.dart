import 'dart:math' as math;

import 'package:collection/collection.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';

/// What a file in the locked folder is, in the order its groups are shown.
enum LockedKind {
  photo,
  shortVideo,
  longVideo,
  gif;

  /// A video at least this long is a [longVideo].
  static const longFrom = Duration(minutes: 1);
}

enum LockedSort {
  newest,
  recentlyAdded,
  longest,
  largest,
  shuffle;

  bool get isByDate => this == newest || this == recentlyAdded;
}

enum LockedGroup { date, kind, none }

/// Which files the locked folder shows, and in what order.
class LockedView {
  /// The kinds shown; all of them when empty.
  final Set<LockedKind> kinds;
  final bool onlyFavorites;
  final LockedSort sort;
  final LockedGroup _group;

  /// Decides the order of [LockedSort.shuffle].
  final int seed;

  const LockedView({
    this.kinds = const {},
    this.onlyFavorites = false,
    this.sort = LockedSort.newest,
    this._group = LockedGroup.date,
    this.seed = 0,
  });

  /// Dates only group a list that is in date order.
  LockedGroup get group => _group == LockedGroup.date && !sort.isByDate ? LockedGroup.none : _group;

  bool get isFiltered => kinds.isNotEmpty || onlyFavorites;

  LockedView toggleKind(LockedKind kind) =>
      _copyWith(kinds: kinds.contains(kind) ? kinds.difference({kind}) : {...kinds, kind});

  LockedView toggleFavorites() => _copyWith(onlyFavorites: !onlyFavorites);

  LockedView groupedBy(LockedGroup group) => _copyWith(group: group);

  /// Sorted by [sort]; choosing [LockedSort.shuffle] again gives another order.
  LockedView sortedBy(LockedSort sort) =>
      _copyWith(sort: sort, seed: sort == LockedSort.shuffle ? math.Random().nextInt(1 << 31) : seed);

  LockedView _copyWith({
    Set<LockedKind>? kinds,
    bool? onlyFavorites,
    LockedSort? sort,
    LockedGroup? group,
    int? seed,
  }) => LockedView(
    kinds: kinds ?? this.kinds,
    onlyFavorites: onlyFavorites ?? this.onlyFavorites,
    sort: sort ?? this.sort,
    group: group ?? _group,
    seed: seed ?? this.seed,
  );

  @override
  bool operator ==(Object other) =>
      other is LockedView &&
      const SetEquality<LockedKind>().equals(other.kinds, kinds) &&
      other.onlyFavorites == onlyFavorites &&
      other.sort == sort &&
      other._group == _group &&
      other.seed == seed;

  @override
  int get hashCode => Object.hash(const SetEquality<LockedKind>().hash(kinds), onlyFavorites, sort, _group, seed);
}

/// The files of one [kind] in the locked folder.
class LockedKindBucket extends Bucket {
  final LockedKind kind;

  const LockedKindBucket({required this.kind, required super.assetCount});

  @override
  bool operator ==(covariant Bucket other) => other is LockedKindBucket && super == other && kind == other.kind;

  @override
  int get hashCode => Object.hash(assetCount, kind);
}
