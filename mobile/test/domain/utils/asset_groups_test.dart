import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/utils/asset_groups.dart';

void main() {
  final noon = DateTime.utc(2026, 1, 1, 12);

  RemoteAsset photo(String id, {String? stackId}) => RemoteAsset(
    id: id,
    name: '$id.jpg',
    ownerId: 'owner',
    checksum: id,
    type: AssetType.image,
    createdAt: noon,
    updatedAt: noon,
    stackId: stackId,
    isEdited: false,
  );

  List<String> ids(List<BaseAsset> assets) => assets.map((asset) => asset.id).toList();

  test('photos in no stack each keep a tile, even taken at the same moment', () {
    final groups = AssetGroups.byStack([photo('a'), photo('b'), photo('c')]);

    expect(ids(groups.covers), ['a', 'b', 'c']);
    expect(groups.covers.map(groups.sizeOf), [1, 1, 1]);
  });

  test('a stack is one tile showing its best-ranked photo, at that photo\'s rank', () {
    final best = photo('best', stackId: 'stack');
    final groups = AssetGroups.byStack([
      photo('first', stackId: 'first-stack'),
      best,
      photo('between'),
      photo('raw', stackId: 'stack'),
      photo('export', stackId: 'stack'),
    ]);

    expect(ids(groups.covers), ['first', 'best', 'between']);
    expect(groups.sizeOf(best), 3);
    expect(ids(groups.all), ['first', 'best', 'raw', 'export', 'between']);
    expect(groups.startOf(best), 1);
    expect(groups.coverOf(groups.all[3]), best);
  });

  test('losing its cover leaves the rest of a group together and in place', () {
    final groups = AssetGroups.byStack([
      photo('best', stackId: 'stack'),
      photo('other'),
      photo('gone'),
      photo('raw', stackId: 'stack'),
      photo('export', stackId: 'stack'),
    ]).without({'best', 'gone'});

    expect(ids(groups.covers), ['raw', 'other']);
    expect(ids(groups.all), ['raw', 'export', 'other']);
  });

  test('ungrouped keeps a tile for every photo, stacked or side by side', () {
    final groups = AssetGroups.ungrouped([photo('a', stackId: 'stack'), photo('b', stackId: 'stack'), photo('c')]);

    expect(ids(groups.covers), ['a', 'b', 'c']);
  });
}
