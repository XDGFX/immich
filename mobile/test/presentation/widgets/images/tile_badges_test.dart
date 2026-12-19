import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/presentation/widgets/images/tile_badges.widget.dart';

const _shot = 'PXL_20250101_120000000';

RemoteAsset _remote(
  String name, {
  String? stackId,
  bool stackHasRaw = false,
  String? livePhotoVideoId,
  AssetType type = AssetType.image,
  bool isFavorite = false,
}) => RemoteAsset(
  id: 'asset',
  name: name,
  ownerId: 'owner',
  checksum: 'checksum',
  type: type,
  createdAt: DateTime(2025),
  updatedAt: DateTime(2025),
  stackId: stackId,
  stackHasRaw: stackHasRaw,
  livePhotoVideoId: livePhotoVideoId,
  isFavorite: isFavorite,
  isEdited: false,
);

LocalAsset _local(String name, {bool isFavorite = false}) => LocalAsset(
  id: 'asset',
  name: name,
  type: AssetType.image,
  createdAt: DateTime(2025),
  updatedAt: DateTime(2025),
  playbackStyle: AssetPlaybackStyle.image,
  isFavorite: isFavorite,
  isEdited: false,
);

int _rows(BaseAsset asset, TileBadges badges) =>
    (asset.isVideo || asset.isMotionPhoto || asset.isAnimatedImage ? 1 : 0) +
    (badges.stack || badges.raw ? 1 : 0) +
    (badges.kind == null ? 0 : 1);

void main() {
  test('the camera JPEG on top of a stack that holds its RAW shows RAW with the stack', () {
    final asset = _remote('$_shot.RAW-01.COVER.jpg', stackId: 'stack', stackHasRaw: true);

    expect(tileBadges(asset, showStackIndicator: true), (stack: true, raw: true, kind: null));
  });

  test('a stack without a RAW shows only the stack', () {
    final asset = _remote('IMG_0001.jpg', stackId: 'stack');

    expect(tileBadges(asset, showStackIndicator: true), (stack: true, raw: false, kind: null));
  });

  test('a favourite Lightroom export on top of its stack shows RAW and edited', () {
    final asset = _remote('$_shot.RAW-02.ORIGINAL (1).jpg', stackId: 'stack', stackHasRaw: true, isFavorite: true);

    expect(tileBadges(asset, showStackIndicator: true), (stack: true, raw: true, kind: TileKind.edited));
  });

  test('a RAW file on its own shows RAW, on the device and on the server', () {
    const badges = (stack: false, raw: true, kind: null);

    expect(tileBadges(_local('$_shot.RAW-02.ORIGINAL.dng'), showStackIndicator: true), badges);
    expect(tileBadges(_remote('$_shot.RAW-02.ORIGINAL.dng'), showStackIndicator: true), badges);
  });

  test('each camera mode has its own badge', () {
    final kinds = {
      '$_shot.PANO.jpg': TileKind.panorama,
      '$_shot.LONG_EXPOSURE-01.COVER.jpg': TileKind.longExposure,
      '$_shot.NIGHT.jpg': TileKind.night,
      '$_shot.PORTRAIT.jpg': TileKind.portrait,
    };

    for (final MapEntry(key: name, value: kind) in kinds.entries) {
      expect(tileBadges(_local(name), showStackIndicator: true).kind, kind, reason: name);
    }
  });

  test('a favourite export of a night shot shows edited, not night', () {
    final asset = _local('$_shot.NIGHT.RAW-02.ORIGINAL.jpg', isFavorite: true);

    expect(tileBadges(asset, showStackIndicator: true).kind, TileKind.edited);
  });

  test('a file named like an export that is not a favourite shows its camera mode, if any', () {
    final plain = _remote('$_shot.RAW-02.ORIGINAL.jpg');
    final night = _local('$_shot.NIGHT.RAW-02.ORIGINAL.jpg');

    expect(tileBadges(plain, showStackIndicator: true).kind, isNull);
    expect(tileBadges(night, showStackIndicator: true).kind, TileKind.night);
  });

  test('a favourite that is not named like an export is not edited', () {
    final asset = _local('$_shot.NIGHT.jpg', isFavorite: true);

    expect(tileBadges(asset, showStackIndicator: true).kind, TileKind.night);
  });

  test('the column never grows past its row limit, dropping the mode first', () {
    final still = _remote('$_shot.NIGHT.RAW-01.COVER.jpg', stackId: 'stack', stackHasRaw: true);
    final motion = _remote(
      '$_shot.NIGHT.RAW-01.COVER.jpg',
      stackId: 'stack',
      stackHasRaw: true,
      livePhotoVideoId: 'video',
    );

    final stillBadges = tileBadges(still, showStackIndicator: true);
    final motionBadges = tileBadges(motion, showStackIndicator: true);

    expect(stillBadges, (stack: true, raw: true, kind: TileKind.night));
    expect(motionBadges, (stack: true, raw: true, kind: null));
    expect(_rows(still, stillBadges), maxTileBadgeRows);
    expect(_rows(motion, motionBadges), maxTileBadgeRows);
  });

  test('a motion photo outside a stack keeps its mode', () {
    final asset = _remote('$_shot.PORTRAIT.jpg', livePhotoVideoId: 'video');

    expect(tileBadges(asset, showStackIndicator: true), (stack: false, raw: false, kind: TileKind.portrait));
  });

  test('a video shows only what stock shows', () {
    final asset = _remote('$_shot.NIGHT.mp4', type: AssetType.video, stackId: 'stack', stackHasRaw: true);

    expect(tileBadges(asset, showStackIndicator: true), (stack: true, raw: false, kind: null));
  });

  test('the stack icon stays hidden where the timeline hides it', () {
    final asset = _remote('IMG_0001.jpg', stackId: 'stack');

    expect(tileBadges(asset, showStackIndicator: false).stack, isFalse);
  });
}
