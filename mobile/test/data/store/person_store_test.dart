import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/server/person.dart';
import 'package:immich_mobile/data/store.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:mocktail/mocktail.dart';

import '../../medium/repository_context.dart';

class _MockPersonApi extends Mock implements PersonApiRepository {}

void main() {
  late MediumRepositoryContext ctx;
  late _MockPersonApi api;
  late ProviderContainer container;

  setUp(() {
    ctx = MediumRepositoryContext();
    api = _MockPersonApi();
    container = ProviderContainer(
      overrides: [
        driftProvider.overrideWithValue(ctx.db),
        personApiRepositoryProvider.overrideWithValue(api),
        // No stored preferences: the default minimum face count applies
        Store.userMetadata.preferences().overrideWith((ref) => Stream.value(null)),
      ],
    );
    addTearDown(container.dispose);
    addTearDown(ctx.dispose);
  });

  Future<Person?> byId(String personId) => container.read(Store.people.byId(personId).future);

  test('forAsset serves the people on the asset', () async {
    final user = await ctx.newUser();
    final asset = await ctx.newRemoteAsset(ownerId: user.id);
    final person = await ctx.newPerson(ownerId: user.id);
    await ctx.newFace(assetId: asset.id, personId: person.id);

    final people = await container.read(Store.people.forAsset(asset.id).future);

    expect(people.map((p) => p.id), [person.id]);
  });

  test('all serves named people, hiding unnamed ones lacking the face count', () async {
    final user = await ctx.newUser();
    final asset = await ctx.newRemoteAsset(ownerId: user.id);
    final named = await ctx.newPerson(ownerId: user.id, name: 'Alice');
    final unnamed = await ctx.newPerson(ownerId: user.id, name: '');

    await ctx.newFace(assetId: asset.id, personId: named.id);
    await ctx.newFace(assetId: asset.id, personId: unnamed.id);

    final people = await container.read(Store.people.all().future);

    expect(people.map((p) => p.id), [named.id]);
  });

  test('forAsset re-emits when a person is renamed', () async {
    final user = await ctx.newUser();
    final asset = await ctx.newRemoteAsset(ownerId: user.id);
    final person = await ctx.newPerson(ownerId: user.id, name: 'Old');
    await ctx.newFace(assetId: asset.id, personId: person.id);

    when(() => api.update(person.id, name: 'New')).thenAnswer((_) async => Person(id: person.id, name: 'New'));

    final renamed = Completer<void>();

    final provider = Store.people.forAsset(asset.id);
    container.listen(provider, (_, next) {
      if (next.valueOrNull?.single.name == 'New' && !renamed.isCompleted) {
        renamed.complete();
      }
    });
    await container.read(provider.future);

    await container.read(Store.people).updateName(person.id, 'New');

    await expectLater(renamed.future, completes);
  });

  test('forAsset does not push updates unnecessarily', () async {
    final user = await ctx.newUser();
    final asset = await ctx.newRemoteAsset(ownerId: user.id);
    final person = await ctx.newPerson(ownerId: user.id, name: 'Old');
    await ctx.newFace(assetId: asset.id, personId: person.id);

    var emissions = 0;

    final provider = Store.people.forAsset(asset.id);
    container.listen(provider, (_, _) => emissions += 1);
    await container.read(provider.future);

    await ctx.newPerson(ownerId: user.id, name: 'Unrelated');

    await pumpEventQueue();
    // Only should have received the first, loaded event
    expect(emissions, 1);
  });

  test('updateName pushes to the server, then saves locally', () async {
    final user = await ctx.newUser();
    final person = await ctx.newPerson(ownerId: user.id, name: 'Old');

    when(() => api.update(person.id, name: 'New')).thenAnswer((_) async => Person(id: person.id, name: 'New'));

    await container.read(Store.people).updateName(person.id, 'New');

    verify(() => api.update(person.id, name: 'New')).called(1);
    expect((await byId(person.id))?.name, 'New');
  });

  test('updateName leaves the DB untouched when the server rejects', () async {
    final user = await ctx.newUser();
    final person = await ctx.newPerson(ownerId: user.id, name: 'Old');
    when(() => api.update(person.id, name: 'New')).thenThrow(Exception('rejected'));

    await expectLater(container.read(Store.people).updateName(person.id, 'New'), throwsException);

    expect((await byId(person.id))?.name, 'Old');
  });

  test('updateHidden takes a person off their photos and the people list, and puts them back', () async {
    final user = await ctx.newUser();
    final asset = await ctx.newRemoteAsset(ownerId: user.id);
    final person = await ctx.newPerson(ownerId: user.id, name: 'Alex');
    await ctx.newFace(assetId: asset.id, personId: person.id);
    when(
      () => api.update(person.id, isHidden: any(named: 'isHidden')),
    ).thenAnswer((_) async => Person(id: person.id, name: person.name));

    Future<List<String>> shown() async => [
      for (final people in [
        await ctx.db.peopleDatabaseRepository.watchPeopleForAsset(asset.id).first,
        await ctx.db.peopleDatabaseRepository.getAll(),
      ])
        ...people.map((p) => p.id),
    ];

    await container.read(Store.people).updateHidden(person.id, isHidden: true);
    verify(() => api.update(person.id, isHidden: true)).called(1);
    expect(await shown(), isEmpty);

    await container.read(Store.people).updateHidden(person.id, isHidden: false);
    verify(() => api.update(person.id, isHidden: false)).called(1);
    expect(await shown(), [person.id, person.id]);
  });

  test('updateHidden leaves the DB untouched when the server rejects', () async {
    final user = await ctx.newUser();
    final person = await ctx.newPerson(ownerId: user.id, name: 'Alex');
    final asset = await ctx.newRemoteAsset(ownerId: user.id);
    await ctx.newFace(assetId: asset.id, personId: person.id);
    when(() => api.update(person.id, isHidden: true)).thenThrow(Exception('rejected'));

    await expectLater(container.read(Store.people).updateHidden(person.id, isHidden: true), throwsException);

    expect(await ctx.db.peopleDatabaseRepository.getAll(), hasLength(1));
  });

  test('updateHiddenAll saves only the people the server changed', () async {
    final user = await ctx.newUser();
    final hide = await ctx.newPerson(ownerId: user.id);
    final show = await ctx.newPerson(ownerId: user.id, isHidden: true);
    final refused = await ctx.newPerson(ownerId: user.id);
    final changes = {hide.id: true, show.id: false, refused.id: true};
    when(() => api.updateHidden(changes)).thenAnswer((_) async => [hide.id, show.id]);

    expect(await container.read(Store.people).updateHiddenAll(changes), 2);

    expect((await byId(hide.id))?.isHidden, isTrue);
    expect((await byId(show.id))?.isHidden, isFalse);
    expect((await byId(refused.id))?.isHidden, isFalse);
  });

  test('merge keeps the first person and removes those the server merged into them', () async {
    final user = await ctx.newUser();
    final kept = await ctx.newPerson(ownerId: user.id, name: 'Alex');
    final merged = await ctx.newPerson(ownerId: user.id, name: 'Alex');
    final refused = await ctx.newPerson(ownerId: user.id);
    when(() => api.merge([kept.id, merged.id, refused.id])).thenAnswer((_) async => [merged.id]);

    final count = await container.read(Store.people).merge(kept.id, [merged.id, refused.id]);

    expect(count, 1);
    expect(await byId(kept.id), isNotNull);
    expect(await byId(merged.id), isNull);
    expect(await byId(refused.id), isNotNull);
  });

  test('merge leaves the DB untouched when the server rejects', () async {
    final user = await ctx.newUser();
    final kept = await ctx.newPerson(ownerId: user.id);
    final other = await ctx.newPerson(ownerId: user.id);
    when(() => api.merge(any())).thenThrow(Exception('rejected'));

    await expectLater(container.read(Store.people).merge(kept.id, [other.id]), throwsException);

    expect(await byId(other.id), isNotNull);
  });

  test('updateBirthday pushes to the server, then saves locally', () async {
    final user = await ctx.newUser();
    final person = await ctx.newPerson(ownerId: user.id);
    final birthday = DateTime.utc(1990, 4, 2);

    when(
      () => api.update(person.id, birthday: birthday),
    ).thenAnswer((_) async => Person(id: person.id, name: person.name, birthDate: birthday));

    await container.read(Store.people).updateBirthday(person.id, birthday);

    verify(() => api.update(person.id, birthday: birthday)).called(1);
    expect((await byId(person.id))?.birthDate, birthday);
  });

  test('updateFeaturePhoto asks the server to use a face from the given asset', () async {
    final user = await ctx.newUser();
    final person = await ctx.newPerson(ownerId: user.id);
    final asset = await ctx.newRemoteAsset(ownerId: user.id);

    when(
      () => api.update(person.id, featureFaceAssetId: asset.id),
    ).thenAnswer((_) async => Person(id: person.id, name: person.name));

    await container.read(Store.people).updateFeaturePhoto(person.id, asset.id);

    verify(() => api.update(person.id, featureFaceAssetId: asset.id)).called(1);
  });
}
