import 'package:drift/drift.dart' hide isNotNull, isNull;
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/dao/search_library.dart';
import 'package:immich_mobile/data/db/main/table/remote/exif.drift.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';

import '../repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;
  late SearchLibraryDao sut;
  late String ownerId;
  final noon = DateTime.utc(2026, 3, 14, 12);

  setUp(() async {
    ctx = MediumRepositoryContext();
    ownerId = (await ctx.newUser()).id;
    sut = SearchLibraryDao(ctx.db, [ownerId]);
  });

  tearDown(() async {
    await sut.dispose();
    await ctx.dispose();
  });

  Future<String> newPhoto({
    String? owner,
    AssetVisibility? visibility,
    DateTime? deletedAt,
    DateTime? local,
    String? city,
    String? country,
    double? latitude,
  }) async {
    final asset = await ctx.newRemoteAsset(
      ownerId: owner ?? ownerId,
      createdAt: noon,
      localDateTime: local,
      visibility: visibility,
      deletedAt: deletedAt,
    );
    await ctx.db
        .into(ctx.db.remoteExifEntity)
        .insert(
          RemoteExifEntityCompanion.insert(
            assetId: asset.id,
            city: Value(city),
            country: Value(country),
            latitude: Value(latitude),
            longitude: Value(latitude),
          ),
        );
    return asset.id;
  }

  test("holds the timeline and the archive of its users, and nothing locked, trashed or anyone else's", () async {
    final shown = await newPhoto();
    final archived = await newPhoto(visibility: AssetVisibility.archive);
    await newPhoto(visibility: AssetVisibility.locked);
    await newPhoto(deletedAt: noon);
    await newPhoto(owner: (await ctx.newUser()).id);

    final library = await sut.getLibrary();

    expect({for (final photo in library.photos) photo.id}, {shown, archived});
  });

  test("what wrote a photo comes from the server, or the phone's copy until the server has read it", () async {
    final read = await ctx.newRemoteAsset(ownerId: ownerId, checksum: 'read', software: 'Adobe Lightroom');
    await ctx.newLocalAsset(checksum: 'read', software: 'Snapseed');
    final unread = await ctx.newRemoteAsset(ownerId: ownerId, checksum: 'unread', name: 'IMG_1.jpg');
    await ctx.newLocalAsset(checksum: 'unread', software: 'Snapseed');
    final elsewhere = await ctx.newRemoteAsset(ownerId: ownerId, checksum: 'elsewhere');

    final library = await sut.getLibrary();

    expect(library[read.id]!.software, 'Adobe Lightroom');
    expect(library[unread.id]!.software, 'Snapseed');
    expect(library[unread.id]!.name, 'IMG_1.jpg');
    expect(library[elsewhere.id]!.software, isNull);
  });

  test("a photo keeps its own clock's time, and has a place if its file says anything of where it was", () async {
    final local = DateTime.utc(2026, 3, 14, 23, 30);
    final inTown = await newPhoto(local: local, city: 'Paris', country: 'France');
    final atSea = await newPhoto(latitude: -20);
    final nowhere = await newPhoto();

    final library = await sut.getLibrary();

    expect(library[inTown]!.localTime, local);
    expect(library[inTown]!.place!.city, 'Paris');
    expect(library[atSea]!.place!.latitude, -20);
    expect(library[nowhere]!.place, isNull);
  });

  test('the library is read again after a photo arrives', () async {
    await newPhoto(city: 'Paris', country: 'France');
    expect((await sut.getLibrary()).photos, hasLength(1));
    expect(await sut.getPlaces(), hasLength(1));

    await newPhoto(city: 'Nice', country: 'France');
    await pumpEventQueue();

    expect((await sut.getLibrary()).photos, hasLength(2));
    expect((await sut.getPlaces()).map((place) => place.city), unorderedEquals(['Paris', 'Nice']));
  });

  test('people are those with a name who are not hidden', () async {
    await ctx.newPerson(ownerId: ownerId, name: 'Rose');
    await ctx.newPerson(ownerId: ownerId, name: '');
    await ctx.newPerson(ownerId: ownerId, name: 'Ada', isHidden: true);

    expect((await sut.getPeople()).map((person) => person.name), ['Rose']);
  });

  test('someone seen only in locked photos is not among the people', () async {
    final (shown, archived, locked) = (
      await newPhoto(),
      await newPhoto(visibility: AssetVisibility.archive),
      await newPhoto(visibility: AssetVisibility.locked),
    );
    Future<void> seen(String name, List<String> photos) async {
      final person = await ctx.newPerson(ownerId: ownerId, name: name);
      for (final photo in photos) {
        await ctx.newFace(assetId: photo, personId: person.id);
      }
    }

    await seen('Archived', [archived, locked]);
    await seen('Both', [shown, locked]);
    await seen('Locked', [locked]);
    await seen('Nowhere', []);

    expect((await sut.getPeople()).map((person) => person.name), ['Archived', 'Both', 'Nowhere']);
  });

  test('photos come back in the order asked for, without any that have gone', () async {
    final (first, second) = (await newPhoto(), await newPhoto());
    final gone = await newPhoto(deletedAt: noon);

    expect((await sut.getAssets([second, gone, first])).map((asset) => asset.id), [second, first]);
  });
}
