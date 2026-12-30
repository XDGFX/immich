import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/dao/person.dart';

import '../repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;
  late PeopleDatabaseRepository sut;

  setUp(() {
    ctx = MediumRepositoryContext();
    sut = PeopleDatabaseRepository(ctx.db);
  });

  tearDown(() async {
    await ctx.dispose();
  });

  group('watchPeopleForAsset', () {
    test('does not duplicate a person with multiple face records on the same asset', () async {
      // Regression check for #20585: a join on asset_face_entity returned one row
      // per face, so a person appeared twice in the asset details panel when the
      // same face was on the asset more than once (e.g., metadata import + ML)
      final user = await ctx.newUser();
      final asset = await ctx.newRemoteAsset(ownerId: user.id);

      final person = await ctx.newPerson(ownerId: user.id);
      await ctx.newFace(assetId: asset.id, personId: person.id);
      await ctx.newFace(assetId: asset.id, personId: person.id);

      final people = await sut.watchPeopleForAsset(asset.id).first;

      expect(people, hasLength(1));
      expect(people.single.id, person.id);
    });

    test('returns all distinct people of an asset', () async {
      final user = await ctx.newUser();
      final asset = await ctx.newRemoteAsset(ownerId: user.id);

      final person1 = await ctx.newPerson(ownerId: user.id);
      final person2 = await ctx.newPerson(ownerId: user.id);
      await ctx.newFace(assetId: asset.id, personId: person1.id);
      await ctx.newFace(assetId: asset.id, personId: person2.id);

      final people = await sut.watchPeopleForAsset(asset.id).first;

      expect(people, hasLength(2));
      expect(people.map((person) => person.id), containsAll([person1.id, person2.id]));
    });

    test('does not return hidden people', () async {
      final user = await ctx.newUser();
      final asset = await ctx.newRemoteAsset(ownerId: user.id);

      final hidden = await ctx.newPerson(ownerId: user.id, isHidden: true);
      await ctx.newFace(assetId: asset.id, personId: hidden.id);

      final people = await sut.watchPeopleForAsset(asset.id).first;

      expect(people, isEmpty);
    });

    test('does not return people from other assets', () async {
      final user = await ctx.newUser();
      final asset = await ctx.newRemoteAsset(ownerId: user.id);
      final otherAsset = await ctx.newRemoteAsset(ownerId: user.id);

      final person = await ctx.newPerson(ownerId: user.id);
      await ctx.newFace(assetId: otherAsset.id, personId: person.id);

      final people = await sut.watchPeopleForAsset(asset.id).first;

      expect(people, isEmpty);
    });
  });

  group('merge', () {
    test('leaves one person holding the faces of everyone merged into them', () async {
      final user = await ctx.newUser();
      final kept = await ctx.newPerson(ownerId: user.id, name: 'Alex');
      final first = await ctx.newPerson(ownerId: user.id, name: 'Alex');
      final second = await ctx.newPerson(ownerId: user.id);
      for (final person in [kept, first, second]) {
        await ctx.newFace(
          assetId: (await ctx.newRemoteAsset(ownerId: user.id)).id,
          personId: person.id,
        );
      }

      await sut.merge(kept.id, [first.id, second.id]);

      final people = await sut.watchAll(minFaces: 1).first;
      expect(people.map((person) => person.id), [kept.id]);
      expect(await sut.watchPerson(first.id).first, isNull);
    });

    test('shows the kept person on every photo the merged people were on', () async {
      final user = await ctx.newUser();
      final asset = await ctx.newRemoteAsset(ownerId: user.id);
      final kept = await ctx.newPerson(ownerId: user.id);
      final merged = await ctx.newPerson(ownerId: user.id);
      await ctx.newFace(assetId: asset.id, personId: merged.id);

      await sut.merge(kept.id, [merged.id]);

      final people = await sut.watchPeopleForAsset(asset.id).first;
      expect(people.map((person) => person.id), [kept.id]);
    });
  });

  test('watchAllWithHidden adds hidden people however few faces they have, and no other rarely seen ones', () async {
    final user = await ctx.newUser();
    final asset = await ctx.newRemoteAsset(ownerId: user.id);
    final named = await ctx.newPerson(ownerId: user.id, name: 'Alex');
    final hidden = await ctx.newPerson(ownerId: user.id, name: '', isHidden: true);
    final rare = await ctx.newPerson(ownerId: user.id, name: '');
    for (final person in [named, hidden, rare]) {
      await ctx.newFace(assetId: asset.id, personId: person.id);
    }

    final people = await sut.watchAllWithHidden(minFaces: 3).first;

    expect({for (final person in people) person.id: person.isHidden}, {named.id: false, hidden.id: true});
  });
}
