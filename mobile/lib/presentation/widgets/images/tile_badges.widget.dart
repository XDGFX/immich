import 'package:flutter/material.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/utils/photo_name.dart';

enum TileKind {
  edited(Icons.tune_rounded),
  panorama(Icons.panorama_horizontal_rounded),
  longExposure(Icons.shutter_speed_rounded),
  night(Icons.nightlight_rounded),
  portrait(Icons.portrait_rounded);

  const TileKind(this.icon);

  final IconData icon;
}

/// What a tile's top-right column shows under the stock video, motion photo and animation row.
/// [raw] shares a row with [stack]; [kind] has a row of its own.
typedef TileBadges = ({bool stack, bool raw, TileKind? kind});

/// The column's rows that fit above the storage icon in the bottom corner at six tiles per row.
const maxTileBadgeRows = 2;

TileBadges tileBadges(BaseAsset asset, {required bool showStackIndicator}) {
  final stack = showStackIndicator && asset is RemoteAsset && asset.stackId != null;
  if (asset.isVideo) {
    return (stack: stack, raw: false, kind: null);
  }

  final name = classifyPhotoName(asset.name);
  final raw = name.isRaw || (asset is RemoteAsset && asset.stackHasRaw);
  // Other files carry the same name as a Lightroom export; the owner's exports are favourites.
  final kind = name.isLightroomExport && asset.isFavorite
      ? TileKind.edited
      : switch (name.cameraMode) {
          CameraMode.panorama => TileKind.panorama,
          CameraMode.longExposure => TileKind.longExposure,
          CameraMode.night => TileKind.night,
          CameraMode.portrait => TileKind.portrait,
          null => null,
        };
  final rowsAbove = (asset.isMotionPhoto || asset.isAnimatedImage ? 1 : 0) + (stack || raw ? 1 : 0);
  return (stack: stack, raw: raw, kind: rowsAbove < maxTileBadgeRows ? kind : null);
}

const rawBadgeLabel = 'RAW';

/// [rawBadgeLabel] beside the stack icon, laid out like the stock video duration beside its play icon.
class RawStackBadge extends StatelessWidget {
  final bool raw;
  final Widget? stackIcon;

  const RawStackBadge({super.key, required this.raw, this.stackIcon});

  @override
  Widget build(BuildContext context) {
    return Row(
      spacing: 3,
      mainAxisSize: MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.end,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (raw)
          const Text(
            rawBadgeLabel,
            style: TextStyle(
              color: Colors.white,
              fontSize: 12,
              fontWeight: FontWeight.bold,
              shadows: [Shadow(blurRadius: 5.0, color: Color.fromRGBO(0, 0, 0, 0.6))],
            ),
          ),
        ?stackIcon,
      ],
    );
  }
}
