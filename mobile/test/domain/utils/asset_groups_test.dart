import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/utils/asset_groups.dart';

void main() {
  final noon = DateTime.utc(2026, 1, 1, 12);

  RemoteAsset photo(String id, {Duration at = Duration.zero, String? stackId}) => RemoteAsset(
    id: id,
    name: '$id.jpg',
    ownerId: 'owner',
    checksum: id,
    type: AssetType.image,
    createdAt: noon.add(at),
    updatedAt: noon,
    stackId: stackId,
    isEdited: false,
  );

  List<String> ids(List<BaseAsset> assets) => assets.map((asset) => asset.id).toList();

  test('photos with no close neighbour each keep a tile, in rank order', () {
    final groups = AssetGroups.byShot([photo('a', at: burstGap * 10), photo('b'), photo('c', at: burstGap * 5)]);

    expect(ids(groups.covers), ['a', 'b', 'c']);
    expect(groups.covers.map(groups.sizeOf), [1, 1, 1]);
  });

  test('a burst is one tile showing its best-ranked photo, at that photo\'s rank', () {
    final far = photo('far', at: burstGap * 10);
    final best = photo('best', at: burstGap ~/ 2);
    final groups = AssetGroups.byShot([far, best, photo('late', at: burstGap), photo('early')]);

    expect(ids(groups.covers), ['far', 'best']);
    expect(groups.sizeOf(best), 3);
    expect(ids(groups.all), ['far', 'best', 'late', 'early']);
    expect(groups.startOf(best), 1);
    expect(groups.coverOf(groups.all.last), best);
  });

  test('the gap is inclusive and measured from the best-ranked photo, so a long run does not chain', () {
    final groups = AssetGroups.byShot([
      photo('first'),
      photo('at-gap', at: burstGap),
      photo('past-gap', at: burstGap + const Duration(milliseconds: 1)),
    ]);

    expect(ids(groups.covers), ['first', 'past-gap']);
  });

  test('a photo between two bursts joins the nearer one', () {
    final near = photo('near', at: burstGap * 1.5);
    final groups = AssetGroups.byShot([photo('far'), near, photo('between', at: burstGap * 0.8)]);

    expect(groups.sizeOf(near), 2);
  });

  test('a stack is one tile however far apart its photos were taken', () {
    final best = photo('best', stackId: 'stack');
    final groups = AssetGroups.byShot([
      best,
      photo('other', at: burstGap * 10, stackId: 'other-stack'),
      photo('export', at: burstGap * 10, stackId: 'stack'),
    ]);

    expect(ids(groups.covers), ['best', 'other']);
    expect(groups.sizeOf(best), 2);
  });

  test('a stack follows its best-ranked photo into a burst', () {
    final groups = AssetGroups.byShot([
      photo('burst'),
      photo('stacked', at: burstGap ~/ 2, stackId: 'stack'),
      photo('export', at: burstGap * 10, stackId: 'stack'),
    ]);

    expect(ids(groups.covers), ['burst']);
  });

  test('photos either side of 1970 group by how far apart they are', () {
    RemoteAsset old(String id, Duration at) => photo(id, at: DateTime.utc(1970).add(at).difference(noon));
    final groups = AssetGroups.byShot([
      old('before', burstGap * -0.9),
      old('after', burstGap * 0.9),
      old('beside-before', burstGap * -0.8),
    ]);

    expect(ids(groups.covers), ['before', 'after']);
    expect(groups.sizeOf(groups.covers.first), 2);
  });

  test('losing its cover leaves the rest of a group together and in place', () {
    final groups = AssetGroups.byShot([
      photo('best'),
      photo('other', at: burstGap * 10),
      photo('gone', at: burstGap * 20),
      photo('early', at: burstGap * -1),
      photo('late', at: burstGap),
    ]).without({'best', 'gone'});

    expect(ids(groups.covers), ['early', 'other']);
    expect(ids(groups.all), ['early', 'late', 'other']);
  });

  test('ungrouped keeps a tile for every photo, stacked or side by side', () {
    final groups = AssetGroups.ungrouped([photo('a', stackId: 'stack'), photo('b', stackId: 'stack'), photo('c')]);

    expect(ids(groups.covers), ['a', 'b', 'c']);
  });
}
