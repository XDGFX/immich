import 'package:collection/collection.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/search_term.model.dart';
import 'package:immich_mobile/domain/utils/made_by.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';

/// What the phone knows of a photo on the server, as far as a search needs it.
class LibraryPhoto {
  final String id;
  final String ownerId;
  final DateTime createdAt;

  /// The time on the clock where it was taken, in UTC.
  final DateTime localTime;
  final String name;

  /// What wrote the file, if it or the phone's copy says.
  final String? software;

  /// Whether it was edited in Immich.
  final bool isEdited;
  final AssetType type;
  final AssetVisibility visibility;
  final bool isFavorite;

  /// Whether it stands for its stack, or is in none.
  final bool isStackCover;

  /// Null if its file has no location.
  final PhotoPlace? place;
  final String? make;
  final String? model;
  final int? rating;

  const LibraryPhoto({
    required this.id,
    required this.ownerId,
    required this.createdAt,
    required this.localTime,
    this.name = '',
    this.software,
    this.isEdited = false,
    this.type = AssetType.image,
    this.visibility = AssetVisibility.timeline,
    this.isFavorite = false,
    this.isStackCover = true,
    this.place,
    this.make,
    this.model,
    this.rating,
  });

  /// Whether a camera wrote it, rather than a messaging app or a screenshot.
  bool get isFromCamera => (make?.isNotEmpty ?? false) || (model?.isNotEmpty ?? false);

  CameraMode? get cameraMode => type == AssetType.image ? classifyPhotoName(name).cameraMode : null;

  /// Whether the viewer labels it as edited.
  bool get isAnEdit => type == AssetType.image && (isEdited || isAppEdit(name: name, software: software));
}

enum Whereabouts { there, probablyThere, unknown, elsewhere }

/// Every photo in the timeline and the archive, with where those without a location were probably taken.
class PhotoLibrary {
  /// The longest time between the photos either side of one without a location for them to say where it was taken:
  /// docs/research/2026-12-24-typed-search.md.
  static const maxGuessGap = Duration(days: 7);

  /// Newest first, and a stack's cover before the rest of it.
  final List<LibraryPhoto> photos;
  final Map<String, LibraryPhoto> _byId;

  /// The nearest photos with a location before and after each without one, by the same owner.
  final Map<String, ({LibraryPhoto? before, LibraryPhoto? after})> _neighbours;

  const PhotoLibrary._(this.photos, this._byId, this._neighbours);

  factory PhotoLibrary(Iterable<LibraryPhoto> photos) {
    final sorted = photos.sorted((a, b) {
      final byTime = b.createdAt.compareTo(a.createdAt);
      return byTime != 0 ? byTime : (b.isStackCover ? 1 : 0) - (a.isStackCover ? 1 : 0);
    });
    return PhotoLibrary._(sorted, {for (final photo in sorted) photo.id: photo}, _neighboursIn(sorted));
  }

  LibraryPhoto? operator [](String id) => _byId[id];

  Iterable<PhotoPlace> get places => photos.map((photo) => photo.place).nonNulls;

  int get firstYear => photos.map((photo) => photo.localTime.year).minOrNull ?? DateTime.now().year;

  int get lastYear => photos.map((photo) => photo.localTime.year).maxOrNull ?? DateTime.now().year;

  /// Whether [photo] was taken in the southern hemisphere, judged by the nearest photo in time if it can't say.
  bool isSouthern(LibraryPhoto photo) {
    final own = photo.place?.latitude;
    if (own != null) {
      return own < 0;
    }
    final (:before, :after) = _neighbours[photo.id] ?? (before: null, after: null);
    final nearest =
        before == null ||
            (after != null &&
                after.createdAt.difference(photo.createdAt) < photo.createdAt.difference(before.createdAt))
        ? after
        : before;
    return (nearest?.place?.latitude ?? 0) < 0;
  }

  /// Where [photo] was taken, relative to the place whose photos are [there].
  Whereabouts whereaboutsOf(LibraryPhoto photo, Set<String> there) {
    if (photo.place != null) {
      return there.contains(photo.id) ? Whereabouts.there : Whereabouts.elsewhere;
    }
    final (:before, :after) = _neighbours[photo.id] ?? (before: null, after: null);
    if (!photo.isFromCamera ||
        before == null ||
        after == null ||
        after.createdAt.difference(before.createdAt) > maxGuessGap) {
      return Whereabouts.unknown;
    }
    return switch ((there.contains(before.id), there.contains(after.id))) {
      (true, true) => Whereabouts.probablyThere,
      (false, false) => Whereabouts.elsewhere,
      _ => Whereabouts.unknown,
    };
  }

  static Map<String, ({LibraryPhoto? before, LibraryPhoto? after})> _neighboursIn(List<LibraryPhoto> newestFirst) {
    final neighbours = <String, ({LibraryPhoto? before, LibraryPhoto? after})>{};
    final after = <String, LibraryPhoto>{};
    final waiting = <String, List<LibraryPhoto>>{};
    for (final photo in newestFirst) {
      final owner = photo.ownerId;
      if (photo.place == null) {
        (waiting[owner] ??= []).add(photo);
        continue;
      }
      for (final unlocated in waiting.remove(owner) ?? const <LibraryPhoto>[]) {
        neighbours[unlocated.id] = (before: photo, after: after[owner]);
      }
      after[owner] = photo;
    }
    for (final MapEntry(key: owner, value: oldest) in waiting.entries) {
      for (final unlocated in oldest) {
        neighbours[unlocated.id] = (before: null, after: after[owner]);
      }
    }
    return neighbours;
  }
}
