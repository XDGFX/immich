import 'dart:convert';
import 'dart:io';

import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/models/timeline_snapshot.model.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

/// Keeps the main timeline's snapshot in a file beside the database.
class TimelineSnapshotRepository {
  static const _format = 1;
  static const _fileName = 'timeline_snapshot.json';

  final Future<Directory> Function() _directory;

  const TimelineSnapshotRepository({this._directory = getApplicationDocumentsDirectory});

  Future<File> get _file async => File(p.join((await _directory()).path, _fileName));

  Future<TimelineSnapshot?> read() async {
    final file = await _file;
    if (!file.existsSync()) {
      return null;
    }
    final json = jsonDecode(await file.readAsString());
    if (json is! Map<String, dynamic> || json['format'] != _format) {
      return null;
    }
    return TimelineSnapshot(
      key: json['key'] as String,
      buckets: [
        for (final bucket in json['buckets'] as List)
          TimeBucket(date: DateTime.parse(bucket[0] as String), assetCount: bucket[1] as int),
      ],
      assets: [for (final asset in json['assets'] as List) _decodeAsset(asset as Map<String, dynamic>)],
    );
  }

  Future<void> write(TimelineSnapshot snapshot) async {
    final file = await _file;
    final partial = File('${file.path}.partial');
    await partial.writeAsString(
      jsonEncode({
        'format': _format,
        'key': snapshot.key,
        'buckets': [
          for (final bucket in snapshot.buckets) [bucket.date.toIso8601String(), bucket.assetCount],
        ],
        'assets': [for (final asset in snapshot.assets) _encodeAsset(asset)],
      }),
      flush: true,
    );
    await partial.rename(file.path);
  }

  Future<void> delete() async {
    final file = await _file;
    if (file.existsSync()) {
      await file.delete();
    }
  }

  static Map<String, Object?> _encodeAsset(BaseAsset asset) => {
    'name': asset.name,
    'checksum': asset.checksum,
    'type': asset.type.name,
    'createdAt': asset.createdAt.toIso8601String(),
    'updatedAt': asset.updatedAt.toIso8601String(),
    'width': asset.width,
    'height': asset.height,
    'durationMs': asset.durationMs,
    'isFavorite': asset.isFavorite,
    'isEdited': asset.isEdited,
    ...switch (asset) {
      LocalAsset() => {
        'local': asset.id,
        'remoteId': asset.remoteAssetId,
        'cloudId': asset.cloudId,
        'orientation': asset.orientation,
        'playbackStyle': asset.playbackStyle.name,
        'adjustmentTime': asset.adjustmentTime?.toIso8601String(),
        'latitude': asset.latitude,
        'longitude': asset.longitude,
        'software': asset.software,
      },
      RemoteAsset() => {
        'remote': asset.id,
        'localId': asset.localAssetId,
        'ownerId': asset.ownerId,
        'uploadedAt': asset.uploadedAt?.toIso8601String(),
        'thumbHash': asset.thumbHash,
        'visibility': asset.visibility.name,
        'livePhotoVideoId': asset.livePhotoVideoId,
        'stackId': asset.stackId,
        'deletedAt': asset.deletedAt?.toIso8601String(),
        'software': asset.software,
      },
    },
  };

  static BaseAsset _decodeAsset(Map<String, dynamic> json) {
    final name = json['name'] as String;
    final checksum = json['checksum'] as String?;
    final type = AssetType.values.byName(json['type'] as String);
    final createdAt = DateTime.parse(json['createdAt'] as String);
    final updatedAt = DateTime.parse(json['updatedAt'] as String);
    final width = json['width'] as int?;
    final height = json['height'] as int?;
    final durationMs = json['durationMs'] as int?;
    final isFavorite = json['isFavorite'] as bool;
    final isEdited = json['isEdited'] as bool;

    final localId = json['local'] as String?;
    if (localId != null) {
      return LocalAsset(
        id: localId,
        remoteId: json['remoteId'] as String?,
        cloudId: json['cloudId'] as String?,
        name: name,
        checksum: checksum,
        type: type,
        createdAt: createdAt,
        updatedAt: updatedAt,
        width: width,
        height: height,
        durationMs: durationMs,
        isFavorite: isFavorite,
        orientation: json['orientation'] as int,
        playbackStyle: AssetPlaybackStyle.values.byName(json['playbackStyle'] as String),
        adjustmentTime: _dateOrNull(json['adjustmentTime']),
        latitude: (json['latitude'] as num?)?.toDouble(),
        longitude: (json['longitude'] as num?)?.toDouble(),
        software: json['software'] as String?,
        isEdited: isEdited,
      );
    }
    return RemoteAsset(
      id: json['remote'] as String,
      localId: json['localId'] as String?,
      name: name,
      ownerId: json['ownerId'] as String,
      checksum: checksum,
      type: type,
      createdAt: createdAt,
      updatedAt: updatedAt,
      uploadedAt: _dateOrNull(json['uploadedAt']),
      width: width,
      height: height,
      durationMs: durationMs,
      isFavorite: isFavorite,
      thumbHash: json['thumbHash'] as String?,
      visibility: AssetVisibility.values.byName(json['visibility'] as String),
      livePhotoVideoId: json['livePhotoVideoId'] as String?,
      stackId: json['stackId'] as String?,
      isEdited: isEdited,
      deletedAt: _dateOrNull(json['deletedAt']),
      software: json['software'] as String?,
    );
  }

  static DateTime? _dateOrNull(Object? value) => value == null ? null : DateTime.parse(value as String);
}
