import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/utils/device_copy.dart';

const _name = 'PXL_20250101_120000000.RAW-02.ORIGINAL.dng';
final _taken = DateTime.utc(2025, 1, 1, 12, 0, 0, 250);

final _onServer = RemoteAsset(
  id: 'remote',
  name: _name,
  ownerId: 'owner',
  checksum: 'server-checksum',
  type: AssetType.image,
  createdAt: _taken,
  updatedAt: _taken,
  isEdited: false,
);

LocalAsset _onPhone(String id, {DateTime? taken, String? checksum, AssetType type = AssetType.image}) => LocalAsset(
  id: id,
  name: _name,
  checksum: checksum,
  type: type,
  createdAt: taken ?? DateTime.utc(2025, 1, 1, 12),
  updatedAt: _taken,
  playbackStyle: AssetPlaybackStyle.image,
  isEdited: false,
);

void main() {
  test('the one file of that name, taken at that time, is the copy', () {
    final file = _onPhone('file');

    expect(deviceCopyByName(_onServer, [file]), file);
  });

  test('two files of that name are no copy, even when one fits', () {
    final files = [_onPhone('camera'), _onPhone('elsewhere', taken: DateTime.utc(2024))];

    expect(deviceCopyByName(_onServer, files), isNull);
  });

  test('no file of that name is no copy', () {
    expect(deviceCopyByName(_onServer, const []), isNull);
  });

  test('a file taken at another time is no copy', () {
    final justInside = _onPhone('inside', taken: _taken.add(deviceCopyTimeTolerance));
    final justOutside = _onPhone('outside', taken: _taken.add(deviceCopyTimeTolerance + const Duration(seconds: 1)));
    final earlier = _onPhone('earlier', taken: _taken.subtract(deviceCopyTimeTolerance + const Duration(seconds: 1)));

    expect(deviceCopyByName(_onServer, [justInside]), justInside);
    expect(deviceCopyByName(_onServer, [justOutside]), isNull);
    expect(deviceCopyByName(_onServer, [earlier]), isNull);
  });

  test('a file hashed to another checksum is no copy', () {
    expect(deviceCopyByName(_onServer, [_onPhone('edited', checksum: 'other-checksum')]), isNull);
  });

  test('a file of another type is no copy', () {
    expect(deviceCopyByName(_onServer, [_onPhone('clip', type: AssetType.video)]), isNull);
  });
}
