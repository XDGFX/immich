import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/server/person.dart';
import 'package:immich_mobile/data/store.dart';
import 'package:immich_mobile/domain/models/birthday_contact.model.dart';
import 'package:immich_mobile/domain/services/contact_birthday.service.dart';
import 'package:immich_mobile/infrastructure/repositories/contact.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/contact_link.repository.dart';
import 'package:immich_mobile/platform/contacts_api.g.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/repositories/permission.repository.dart';

final contactRepositoryProvider = Provider(
  (ref) => ContactRepository(ContactsApi(), ref.watch(permissionRepositoryProvider)),
);

final _contactLinkRepositoryProvider = Provider((ref) => ContactLinkRepository(ref.watch(driftProvider)));

final contactBirthdayServiceProvider = Provider(
  (ref) => ContactBirthdayService(
    ref.watch(contactRepositoryProvider),
    ref.watch(_contactLinkRepositoryProvider),
    ref.watch(personApiRepositoryProvider),
    ref.watch(Store.people),
  ),
);

/// The contact a person is linked to, if any.
final contactLinkProvider = StreamProvider.autoDispose.family<ContactLink?, String>(
  (ref, personId) => ref.watch(_contactLinkRepositoryProvider).watch(personId),
);
