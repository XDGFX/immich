import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset_edit.model.dart';
import 'package:immich_mobile/domain/utils/rotate_edits.dart';
import 'package:openapi/api.dart' show CropParameters, MirrorAxis, MirrorParameters, RotateParameters;

void main() {
  final crop = CropEdit(CropParameters(x: 0, y: 0, width: 10, height: 20));
  final mirror = MirrorEdit(MirrorParameters(axis: MirrorAxis.horizontal));
  RotateEdit rotate(int angle) => RotateEdit(RotateParameters(angle: angle));

  List<int> angles(List<AssetEdit> edits) => [
    for (final edit in edits)
      if (edit is RotateEdit) edit.parameters.angle,
  ];

  test('an unedited photo is turned either way', () {
    expect(angles(rotateEdits([], clockwise: true)), [90]);
    expect(angles(rotateEdits([], clockwise: false)), [270]);
  });

  test('a turn adds to the last one', () {
    expect(angles(rotateEdits([rotate(90)], clockwise: true)), [180]);
    expect(angles(rotateEdits([rotate(180)], clockwise: false)), [90]);
  });

  test('coming full circle leaves no rotation', () {
    expect(rotateEdits([rotate(270)], clockwise: true), isEmpty);
    expect(rotateEdits([rotate(90)], clockwise: false), isEmpty);
  });

  test('the crop stays first and the other edits are kept', () {
    final edits = rotateEdits([crop, mirror], clockwise: true);

    expect(edits.take(2), [crop, mirror]);
    expect(angles(edits), [90]);
  });

  test('a rotation applied before a mirror turns the other way', () {
    expect(angles(rotateEdits([rotate(90), mirror], clockwise: true)), isEmpty);
    expect(angles(rotateEdits([mirror, rotate(90)], clockwise: true)), [180]);
  });
}
