import 'package:immich_mobile/domain/models/asset_edit.model.dart';
import 'package:openapi/api.dart' show RotateParameters;

/// [edits] with the finished picture turned a further 90 degrees. The server allows one rotation per asset, so an
/// existing one is changed in place, and dropped once it comes full circle.
List<AssetEdit> rotateEdits(List<AssetEdit> edits, {required bool clockwise}) {
  final turn = clockwise ? 90 : -90;
  final index = edits.indexWhere((edit) => edit is RotateEdit);
  if (index == -1) {
    return [...edits, RotateEdit(RotateParameters(angle: turn % 360))];
  }

  // Turning a mirrored picture one way is turning it the other way before the mirror.
  final mirrorsAfter = edits.skip(index + 1).whereType<MirrorEdit>().length;
  final angle = ((edits[index] as RotateEdit).parameters.angle + (mirrorsAfter.isOdd ? -turn : turn)) % 360;
  return [...edits.take(index), if (angle != 0) RotateEdit(RotateParameters(angle: angle)), ...edits.skip(index + 1)];
}
