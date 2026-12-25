enum GroupAssetsBy { day, month, auto, none }

enum HeaderType { none, month, day, monthAndDay, title }

enum SortAssetsBy { taken, uploaded }

class Bucket {
  final int assetCount;

  const Bucket({required this.assetCount});

  /// The thumbhash of the tile at [index] of this bucket, when it is known before the tile's asset is loaded.
  String? thumbHashAt(int index) => null;

  @override
  bool operator ==(covariant Bucket other) {
    return assetCount == other.assetCount;
  }

  @override
  int get hashCode => assetCount.hashCode;
}

/// A bucket under a heading of its own rather than a date.
class TitledBucket extends Bucket {
  final String title;

  const TitledBucket({required this.title, required super.assetCount});

  @override
  bool operator ==(covariant Bucket other) => other is TitledBucket && super == other && title == other.title;

  @override
  int get hashCode => Object.hash(super.hashCode, title);
}

class TimeBucket extends Bucket {
  final DateTime date;

  const TimeBucket({required this.date, required super.assetCount});

  @override
  bool operator ==(covariant TimeBucket other) {
    return super == other && date == other.date;
  }

  @override
  int get hashCode => super.hashCode ^ date.hashCode;
}

/// A bucket of the main timeline, which also knows each of its tiles before their assets are loaded.
class TileBucket extends TimeBucket {
  /// The tiles as mergedTiles lists them, split only when one is asked for: most buckets are never scrolled to.
  final String _lines;
  late final List<TileRef> tiles = [for (final line in _lines.split('\n')) TileRef.parse(line)];

  TileBucket({required super.date, required super.assetCount, required this._lines});

  @override
  String? thumbHashAt(int index) => tiles[index].thumbHash;
}

/// One tile of the main timeline: a file on the server, or one only on the phone.
class TileRef {
  final String id;
  final bool onServer;
  final String? thumbHash;

  const TileRef({required this.id, required this.onServer, this.thumbHash});

  factory TileRef.parse(String line) {
    final idEnd = line.lastIndexOf(':');
    return TileRef(
      id: line.substring(1, idEnd),
      onServer: line.startsWith('r'),
      thumbHash: idEnd + 1 == line.length ? null : line.substring(idEnd + 1),
    );
  }

  bool isSameTile(TileRef other) => id == other.id && onServer == other.onServer;
}
