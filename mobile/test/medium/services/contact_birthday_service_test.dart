import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/enums.dart';
import 'package:immich_mobile/data/server/person.dart';
import 'package:immich_mobile/data/store.dart';
import 'package:immich_mobile/domain/models/birthday_contact.model.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/services/contact_birthday.service.dart';
import 'package:immich_mobile/infrastructure/repositories/contact.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/contact_link.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/personal_settings.repository.dart';
import 'package:immich_mobile/platform/contacts_api.g.dart';
import 'package:immich_mobile/providers/infrastructure/contact_birthday.provider.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/repositories/permission.repository.dart';
import 'package:mocktail/mocktail.dart';

import '../repository_context.dart';

class _MockPersonApi extends Mock implements PersonApiRepository {}

class _MockContactsApi extends Mock implements ContactsApi {}

class _MockPermissions extends Mock implements DevicePermissionRepository {}

void main() {
  late MediumRepositoryContext ctx;
  late _MockPersonApi personApi;
  late _MockContactsApi contactsApi;
  late _MockPermissions permissions;
  late ProviderContainer container;
  late ContactBirthdayService sut;

  const reference = 'content://contacts/lookup/robin/7';
  const personId = 'robin-id';

  /// The server's people, by id.
  late Map<String, DateTime?> birthDates;

  void phoneHolds(List<String> birthdays, {String name = 'Robin Vale', String as = reference}) {
    final contact = PhoneContact(reference: as, name: name, birthdays: birthdays);
    when(() => contactsApi.birthdayContact(reference)).thenAnswer((_) async => contact);
    when(contactsApi.birthdayContacts).thenAnswer((_) async => [contact]);
  }

  Future<BirthdayContact> onlyContact() async => (await sut.contacts()).single;

  Future<ContactLink?> savedLink() => ContactLinkRepository(ctx.db).get(personId);

  setUpAll(() {
    registerFallbackValue(DateTime(2000));
    registerFallbackValue(DevicePermission.contacts);
  });

  setUp(() async {
    ctx = MediumRepositoryContext();
    personApi = _MockPersonApi();
    contactsApi = _MockContactsApi();
    permissions = _MockPermissions();
    birthDates = {personId: null};
    when(() => permissions.getStatus(any())).thenAnswer((_) async => DevicePermissionStatus.granted);
    when(() => personApi.get(any())).thenAnswer((call) async {
      final id = call.positionalArguments.single as String;
      return Person(id: id, name: 'Robin', birthDate: birthDates[id]);
    });
    when(
      () => personApi.update(
        any(),
        birthday: any(named: 'birthday'),
      ),
    ).thenAnswer((call) async {
      final id = call.positionalArguments.single as String;
      birthDates[id] = call.namedArguments[#birthday] as DateTime;
      return Person(id: id, name: 'Robin', birthDate: birthDates[id]);
    });

    final user = await ctx.newUser();
    await ctx.newPerson(id: personId, ownerId: user.id, name: 'Robin');
    await PersonalSettingsRepository.ensureInitialized(ctx.db);
    container = ProviderContainer(
      overrides: [
        driftProvider.overrideWithValue(ctx.db),
        personApiRepositoryProvider.overrideWithValue(personApi),
        contactRepositoryProvider.overrideWithValue(ContactRepository(contactsApi, permissions)),
      ],
    );
    sut = container.read(contactBirthdayServiceProvider);
    phoneHolds(['1990-05-01']);
  });

  tearDown(() async {
    container.dispose();
    PersonalSettingsRepository.reset();
    await ctx.dispose();
  });

  test('offers contacts by their first full birthday, and leaves out those without one', () async {
    when(contactsApi.birthdayContacts).thenAnswer(
      (_) async => [
        PhoneContact(reference: 'a', name: 'Robin', birthdays: ['--05-01', '1990-05-01']),
        PhoneContact(reference: 'b', name: 'Casey', birthdays: ['--06-02']),
      ],
    );

    expect(await sut.contacts(), [(reference: 'a', name: 'Robin', birthday: DateTime(1990, 5, 1))]);
  });

  group('linking', () {
    test('sets the birth date on the server and the phone, and keeps the link', () async {
      final contact = await onlyContact();

      expect(await sut.link(personId, contact), isNull);

      expect(birthDates[personId], DateTime(1990, 5, 1));
      final onPhone = await container.read(Store.people.byId(personId).future);
      expect(onPhone!.birthDate!.isSameDate(DateTime(1990, 5, 1)), isTrue);
      expect(await savedLink(), (personId: personId, contact: contact));
    });

    test('hands back a different birth date instead of overwriting it, and links nothing', () async {
      birthDates[personId] = DateTime(1991, 1, 1);
      final contact = await onlyContact();

      final conflict = await sut.link(personId, contact);

      expect(conflict, (personId: personId, typed: DateTime(1991, 1, 1), contact: contact));
      expect(birthDates[personId], DateTime(1991, 1, 1));
      expect(await savedLink(), isNull);
    });

    test('overwrites once told to', () async {
      birthDates[personId] = DateTime(1991, 1, 1);

      expect(await sut.link(personId, await onlyContact(), overwrite: true), isNull);

      expect(birthDates[personId], DateTime(1990, 5, 1));
      expect(await savedLink(), isNotNull);
    });

    test('keeps no link when the server refuses the birth date', () async {
      when(
        () => personApi.update(
          any(),
          birthday: any(named: 'birthday'),
        ),
      ).thenThrow(Exception('offline'));

      await expectLater(sut.link(personId, await onlyContact()), throwsException);

      expect(await savedLink(), isNull);
    });
  });

  group('once linked', () {
    setUp(() async => sut.link(personId, await onlyContact()));

    test('a changed contact updates the birth date, name and reference', () async {
      phoneHolds(['1990-05-02'], name: 'Robin Marsh', as: 'content://contacts/lookup/robin/9');

      await sut.syncAll();

      expect(birthDates[personId], DateTime(1990, 5, 2));
      expect((await savedLink())!.contact, (
        reference: 'content://contacts/lookup/robin/9',
        name: 'Robin Marsh',
        birthday: DateTime(1990, 5, 2),
      ));
    });

    test('an unchanged contact leaves a birth date typed since alone, without asking', () async {
      birthDates[personId] = DateTime(1991, 1, 1);

      expect(await sut.sync(personId), isNull);

      expect(birthDates[personId], DateTime(1991, 1, 1));
    });

    test('a changed contact asks before replacing a birth date typed since, until answered', () async {
      birthDates[personId] = DateTime(1991, 1, 1);
      phoneHolds(['1990-05-02']);

      await sut.syncAll();
      final conflict = await sut.sync(personId);

      expect(birthDates[personId], DateTime(1991, 1, 1));
      expect(conflict?.typed, DateTime(1991, 1, 1));
      expect(conflict?.contact.birthday, DateTime(1990, 5, 2));

      await sut.keepTyped(conflict!);

      expect(await sut.sync(personId), isNull);
      expect(birthDates[personId], DateTime(1991, 1, 1));
    });

    test('taking the contact birthday over a typed one lets later changes through', () async {
      birthDates[personId] = DateTime(1991, 1, 1);
      phoneHolds(['1990-05-02']);
      await sut.takeContact((await sut.sync(personId))!);
      expect(birthDates[personId], DateTime(1990, 5, 2));

      phoneHolds(['1990-05-03']);
      await sut.syncAll();

      expect(birthDates[personId], DateTime(1990, 5, 3));
    });

    for (final (what, change) in [
      ('loses its year', () => phoneHolds(['--05-02'])),
      ('is deleted', () => when(() => contactsApi.birthdayContact(reference)).thenAnswer((_) async => null)),
    ]) {
      test('a contact that $what changes nothing and stays linked', () async {
        change();

        await sut.syncAll();

        expect(birthDates[personId], DateTime(1990, 5, 1));
        expect(await savedLink(), isNotNull);
      });
    }

    test('unlinking stops updates and keeps the birth date', () async {
      await sut.unlink(personId);
      phoneHolds(['1990-05-02']);

      await sut.syncAll();

      expect(await savedLink(), isNull);
      expect(birthDates[personId], DateTime(1990, 5, 1));
    });

    test('unlinking while an update is under way does not bring the link back', () async {
      phoneHolds(['1990-05-02']);
      when(
        () => personApi.update(
          any(),
          birthday: any(named: 'birthday'),
        ),
      ).thenAnswer((_) async {
        await sut.unlink(personId);
        return const Person(id: personId, name: 'Robin');
      });

      await sut.syncAll();

      expect(await savedLink(), isNull);
    });

    test('an update the server refuses is tried again, and does not hold up another person', () async {
      const otherId = 'casey-id';
      birthDates[otherId] = null;
      await sut.link(otherId, await onlyContact());
      phoneHolds(['1990-05-02']);
      when(() => personApi.get(personId)).thenThrow(Exception('offline'));

      await sut.syncAll();
      expect(birthDates[personId], DateTime(1990, 5, 1));
      expect(birthDates[otherId], DateTime(1990, 5, 2));

      when(
        () => personApi.get(personId),
      ).thenAnswer((_) async => Person(id: personId, name: 'Robin', birthDate: birthDates[personId]));
      await sut.syncAll();
      expect(birthDates[personId], DateTime(1990, 5, 2));
    });

    test('nothing is read or asked for without the contacts permission', () async {
      phoneHolds(['1990-05-02']);
      clearInteractions(contactsApi);
      when(() => permissions.getStatus(any())).thenAnswer((_) async => DevicePermissionStatus.denied);

      await sut.syncAll();

      verifyNever(() => contactsApi.birthdayContact(any()));
      verifyNever(() => permissions.request(any()));
      expect(birthDates[personId], DateTime(1990, 5, 1));
    });

    test('nothing updates while the setting is off, and the link waits for it', () async {
      phoneHolds(['1990-05-02']);
      await PersonalSettingsRepository.maybeInstance!.write(.birthdaysFromContacts, false);

      await sut.syncAll();
      expect(await sut.sync(personId), isNull);
      expect(birthDates[personId], DateTime(1990, 5, 1));

      await PersonalSettingsRepository.maybeInstance!.write(.birthdaysFromContacts, true);
      await sut.syncAll();
      expect(birthDates[personId], DateTime(1990, 5, 2));
    });
  });
}
