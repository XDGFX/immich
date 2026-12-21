import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/models/timeline_snapshot.model.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline_snapshot.repository.dart';

final _local = LocalAsset(
  id: 'local-1',
  remoteId: 'remote-9',
  cloudId: 'cloud-1',
  name: 'PXL_20261220_013000123.jpg',
  checksum: 'local-checksum',
  type: AssetType.video,
  createdAt: DateTime(2026, 12, 20, 1, 30),
  updatedAt: DateTime.utc(2026, 12, 21, 8),
  width: 4080,
  height: 3072,
  durationMs: 1500,
  isFavorite: true,
  orientation: 90,
  playbackStyle: AssetPlaybackStyle.livePhoto,
  adjustmentTime: DateTime.utc(2026, 12, 21, 9),
  latitude: -33.5,
  longitude: 151.25,
  software: 'Adobe Lightroom',
  isEdited: true,
);

final _remote = RemoteAsset(
  id: 'remote-1',
  localId: 'local-7',
  name: 'IMG_0001.dng',
  ownerId: 'owner-1',
  checksum: 'remote-checksum',
  type: AssetType.image,
  createdAt: DateTime.utc(2026, 12, 19, 22),
  updatedAt: DateTime.utc(2026, 12, 20),
  uploadedAt: DateTime.utc(2026, 12, 20, 1),
  width: 6000,
  height: 4000,
  durationMs: 0,
  isFavorite: true,
  thumbHash: 'thumb-hash',
  visibility: AssetVisibility.archive,
  livePhotoVideoId: 'video-1',
  stackId: 'stack-1',
  isEdited: true,
  deletedAt: DateTime.utc(2026, 12, 21),
  software: 'Adobe Lightroom 9.4.3 (Android)',
);

List<Object?> _fields(BaseAsset asset) => [
  asset.runtimeType,
  asset.name,
  asset.checksum,
  asset.type,
  asset.createdAt,
  asset.createdAt.isUtc,
  asset.updatedAt,
  asset.width,
  asset.height,
  asset.durationMs,
  asset.isFavorite,
  asset.isEdited,
  ...switch (asset) {
    LocalAsset() => [
      asset.id,
      asset.remoteAssetId,
      asset.cloudId,
      asset.orientation,
      asset.playbackStyle,
      asset.adjustmentTime,
      asset.latitude,
      asset.longitude,
      asset.software,
    ],
    RemoteAsset() => [
      asset.id,
      asset.localAssetId,
      asset.ownerId,
      asset.uploadedAt,
      asset.thumbHash,
      asset.visibility,
      asset.livePhotoVideoId,
      asset.stackId,
      asset.deletedAt,
      asset.software,
    ],
  },
];

void main() {
  late Directory directory;
  late TimelineSnapshotRepository sut;

  setUp(() async {
    directory = await Directory.systemTemp.createTemp('timeline_snapshot_test');
    sut = TimelineSnapshotRepository(directory: () async => directory);
  });

  tearDown(() => directory.delete(recursive: true));

  test('reads back every field of the snapshot it wrote', () async {
    final snapshot = TimelineSnapshot(
      key: 'user|true|false',
      buckets: [
        TimeBucket(date: DateTime(2026, 12, 20), assetCount: 1),
        TimeBucket(date: DateTime(2026, 12, 19), assetCount: 1),
      ],
      assets: [_local, _remote],
    );

    await sut.write(snapshot);
    final read = (await sut.read())!;

    expect(read.key, snapshot.key);
    expect(read.buckets, snapshot.buckets);
    expect(read.assets.map(_fields), snapshot.assets.map(_fields));
  });

  test('reads nothing once the snapshot is deleted', () async {
    await sut.write(const TimelineSnapshot(key: 'user', buckets: [], assets: []));

    await sut.delete();

    expect(await sut.read(), isNull);
  });
}
