import 'package:pigeon/pigeon.dart';

@ConfigurePigeon(
  PigeonOptions(
    dartOut: 'lib/platform/contacts_api.g.dart',
    kotlinOut: 'android/app/src/main/kotlin/app/alextran/immich/contacts/Contacts.g.kt',
    kotlinOptions: KotlinOptions(package: 'app.alextran.immich.contacts'),
    dartOptions: DartOptions(),
    dartPackageName: 'immich_mobile',
  ),
)
class PhoneContact {
  /// Android's lookup URI, which still finds the contact after it is edited or joined with another.
  final String reference;
  final String name;

  /// Each birthday the contact holds, as the phone stores it, which may have no year.
  final List<String> birthdays;

  const PhoneContact({required this.reference, required this.name, required this.birthdays});
}

@HostApi()
abstract class ContactsApi {
  /// The contacts that hold any birthday. Needs the contacts permission.
  @TaskQueue(type: TaskQueueType.serialBackgroundThread)
  List<PhoneContact> birthdayContacts();

  /// The contact [reference] points to, or null when it is gone or holds no birthday. Needs the contacts permission.
  @TaskQueue(type: TaskQueueType.serialBackgroundThread)
  PhoneContact? birthdayContact(String reference);
}
