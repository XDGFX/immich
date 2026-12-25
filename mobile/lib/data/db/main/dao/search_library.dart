import 'dart:async';

import 'package:drift/drift.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/data/db/main/table/remote/asset.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/models/photo_library.model.dart';
import 'package:immich_mobile/domain/models/search_term.model.dart';

/// What the phone's database says of the photos a search covers.
class SearchLibraryDao {
  /// Rows to read before letting the app draw a frame.
  static const _rowsPerTurn = 2000;

  final Drift _db;
  final List<String> _userIds;

  Future<PhotoLibrary>? _library;
  Future<List<PhotoPlace>>? _places;
  late final StreamSubscription<Object?> _changes;

  /// [_userIds] are those whose photos are in the timeline.
  SearchLibraryDao(this._db, this._userIds) {
    _changes = _db
        .tableUpdates(
          TableUpdateQuery.onAllTables([
            _db.remoteAssetEntity,
            _db.remoteExifEntity,
            _db.stackEntity,
            _db.localAssetEntity,
          ]),
        )
        .listen((_) {
          _library = null;
          _places = null;
        });
  }

  Future<void> dispose() => _changes.cancel();

  /// Every town, state and country with a photo in it.
  Future<List<PhotoPlace>> getPlaces() => _places ??= _queryPlaces();

  /// Every photo, kept until one changes.
  Future<PhotoLibrary> getLibrary() => _library ??= _queryLibrary();

  /// Everyone with a name, less anyone hidden or seen only in locked photos.
  Future<List<Person>> getPeople() {
    final person = _db.personEntity;
    final seenLocked = _personIdsSeen((visibility) => visibility.equalsValue(AssetVisibility.locked));
    final seenElsewhere = _personIdsSeen((visibility) => visibility.equalsValue(AssetVisibility.locked).not());
    final query = person.select()
      ..where(
        (row) =>
            row.ownerId.isIn(_userIds) &
            row.isHidden.equals(false) &
            row.name.equals('').not() &
            (row.id.isNotInQuery(seenLocked) | row.id.isInQuery(seenElsewhere)),
      )
      ..orderBy([(row) => OrderingTerm.asc(row.name)]);
    return query.map((row) => Person(id: row.id, name: row.name)).get();
  }

  Future<Set<String>> getPhotoIdsOf(Iterable<String> personIds) async {
    final face = _db.assetFaceEntity;
    final query = face.selectOnly(distinct: true)
      ..addColumns([face.assetId])
      ..where(face.personId.isIn(personIds) & face.isVisible.equals(true) & face.deletedAt.isNull());
    return (await query.map((row) => row.read(face.assetId)!).get()).toSet();
  }

  Future<Set<String>> getPhotoIdsInAlbums() async {
    final entry = _db.remoteAlbumAssetEntity;
    final query = entry.selectOnly(distinct: true)..addColumns([entry.assetId]);
    return (await query.map((row) => row.read(entry.assetId)!).get()).toSet();
  }

  /// The photos with [ids], in the same order, without any that have gone.
  Future<List<RemoteAsset>> getAssets(List<String> ids) async {
    final query = _db.remoteAssetEntity.select()..where((row) => row.id.isIn(ids) & row.deletedAt.isNull());
    final byId = {for (final asset in await query.map((row) => row.toDto()).get()) asset.id: asset};
    return [for (final id in ids) ?byId[id]];
  }

  JoinedSelectStatement<HasResultSet, dynamic> _personIdsSeen(
    Expression<bool> Function(GeneratedColumnWithTypeConverter<AssetVisibility, int> visibility) isIn,
  ) {
    final (face, asset) = (_db.assetFaceEntity, _db.remoteAssetEntity);
    return face.selectOnly().join([innerJoin(asset, asset.id.equalsExp(face.assetId), useColumns: false)])
      ..addColumns([face.personId])
      ..where(face.personId.isNotNull() & isIn(asset.visibility));
  }

  Expression<bool> get _isInLibrary =>
      _db.remoteAssetEntity.ownerId.isIn(_userIds) &
      _db.remoteAssetEntity.deletedAt.isNull() &
      _db.remoteAssetEntity.visibility.isInValues([AssetVisibility.timeline, AssetVisibility.archive]);

  Future<List<PhotoPlace>> _queryPlaces() {
    final (asset, exif) = (_db.remoteAssetEntity, _db.remoteExifEntity);
    final query =
        exif.selectOnly(distinct: true).join([innerJoin(asset, asset.id.equalsExp(exif.assetId), useColumns: false)])
          ..addColumns([exif.city, exif.state, exif.country])
          ..where(_isInLibrary & exif.country.isNotNull());
    return query
        .map(
          (row) => PhotoPlace(city: row.read(exif.city), state: row.read(exif.state), country: row.read(exif.country)),
        )
        .get();
  }

  Future<PhotoLibrary> _queryLibrary() async {
    final (asset, exif, stack) = (_db.remoteAssetEntity, _db.remoteExifEntity, _db.stackEntity);
    // Until the server has read what wrote a file, the phone's copy says.
    final local = _db.alias(_db.localAssetEntity, 'copy');
    final software = coalesce([
      asset.software,
      subqueryExpression<String>(
        local.selectOnly()
          ..addColumns([local.software])
          ..where(local.checksum.equalsExp(asset.checksum) & local.software.equals('').not())
          ..limit(1),
      ),
    ]);
    final query =
        asset.selectOnly().join([
            leftOuterJoin(exif, exif.assetId.equalsExp(asset.id), useColumns: false),
            leftOuterJoin(stack, stack.id.equalsExp(asset.stackId), useColumns: false),
          ])
          ..addColumns([
            asset.id,
            asset.ownerId,
            asset.name,
            asset.isEdited,
            software,
            asset.createdAt,
            asset.localDateTime,
            asset.type,
            asset.visibility,
            asset.isFavorite,
            stack.primaryAssetId,
            exif.city,
            exif.state,
            exif.country,
            exif.latitude,
            exif.longitude,
            exif.make,
            exif.model,
            exif.rating,
          ])
          ..where(_isInLibrary);

    final photos = <LibraryPhoto>[];
    for (final row in await query.get()) {
      final id = row.read(asset.id)!;
      final createdAt = row.read(asset.createdAt)!;
      final cover = row.read(stack.primaryAssetId);
      final place = PhotoPlace(
        city: row.read(exif.city),
        state: row.read(exif.state),
        country: row.read(exif.country),
        latitude: row.read(exif.latitude),
        longitude: row.read(exif.longitude),
      );
      photos.add(
        LibraryPhoto(
          id: id,
          ownerId: row.read(asset.ownerId)!,
          createdAt: createdAt,
          localTime: (row.read(asset.localDateTime) ?? createdAt).toUtc(),
          name: row.read(asset.name)!,
          software: row.read(software),
          isEdited: row.read(asset.isEdited)!,
          type: row.readWithConverter(asset.type)!,
          visibility: row.readWithConverter(asset.visibility)!,
          isFavorite: row.read(asset.isFavorite)!,
          isStackCover: cover == null || cover == id,
          place: place.country != null || (place.latitude != null && place.longitude != null) ? place : null,
          make: row.read(exif.make),
          model: row.read(exif.model),
          rating: row.read(exif.rating),
        ),
      );
      if (photos.length % _rowsPerTurn == 0) {
        await Future<void>.delayed(Duration.zero);
      }
    }
    return PhotoLibrary(photos);
  }
}
