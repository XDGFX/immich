import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/enums.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/services/contact_birthday.service.dart';
import 'package:immich_mobile/presentation/widgets/people/person_contact_link.dart';
import 'package:immich_mobile/presentation/widgets/people/person_contact_picker.widget.dart';
import 'package:immich_mobile/providers/infrastructure/contact_birthday.provider.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:mocktail/mocktail.dart';

import '../../../widget_tester_extensions.dart';

class _MockService extends Mock implements ContactBirthdayService {}

void main() {
  const person = Person(id: 'robin-id', name: 'Robin Vale');
  final robin = (reference: 'robin', name: 'Robin J. Vale', birthday: DateTime(1990, 5, 1));
  final casey = (reference: 'casey', name: 'Casey Marsh', birthday: DateTime(1985, 2, 3));
  final conflict = (personId: person.id, typed: DateTime(1991, 1, 1), contact: robin);
  late _MockService service;

  setUpAll(() async {
    await initializeDateFormatting();
    registerFallbackValue(robin);
    registerFallbackValue(conflict);
  });

  setUp(() {
    service = _MockService();
    when(service.requestAccess).thenAnswer((_) async => DevicePermissionStatus.granted);
    when(service.contacts).thenAnswer((_) async => [casey, robin]);
    when(
      () => service.link(any(), any(), overwrite: any(named: 'overwrite')),
    ).thenAnswer((call) async => null);
    when(() => service.keepTyped(any())).thenAnswer((_) async {});
    when(() => service.takeContact(any())).thenAnswer((_) async {});
  });

  Future<void> open(WidgetTester tester, Future<void> Function(BuildContext, WidgetRef, Person) flow) async {
    await tester.pumpConsumerWidget(
      Consumer(
        builder: (context, ref, _) =>
            TextButton(onPressed: () => flow(context, ref, person), child: const Text('start')),
      ),
      overrides: [contactBirthdayServiceProvider.overrideWithValue(service)],
    );
    await tester.tap(find.text('start'));
    await tester.pumpAndSettle();
  }

  void verifyRan(Function() call, {required bool ran}) => ran ? verify(call).called(1) : verifyNever(call);

  Finder dialogButton(int index) =>
      find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextButton)).at(index);

  Future<void> letToastEnd(WidgetTester tester) => tester.pump(const Duration(seconds: 5));

  testWidgets('suggests the contacts whose name matches above the rest, and links the one picked', (tester) async {
    await open(tester, linkContact);

    expect(tester.getTopLeft(find.text(robin.name)).dy, lessThan(tester.getTopLeft(find.text(casey.name)).dy));

    await tester.tap(find.text(robin.name));
    await tester.pumpAndSettle();

    verify(() => service.link(person.id, robin)).called(1);
    await letToastEnd(tester);
  });

  testWidgets('searching narrows the contacts', (tester) async {
    await open(tester, linkContact);

    await tester.enterText(find.byType(TextField), 'casey');
    await tester.pumpAndSettle();

    expect(find.text(casey.name), findsOneWidget);
    expect(find.text(robin.name), findsNothing);
  });

  testWidgets('reads no contacts when refused', (tester) async {
    when(service.requestAccess).thenAnswer((_) async => DevicePermissionStatus.denied);

    await open(tester, linkContact);

    verifyNever(service.contacts);
    expect(find.byType(PersonContactPicker), findsNothing);
    await letToastEnd(tester);
  });

  testWidgets('offers the settings when refused for good', (tester) async {
    when(service.requestAccess).thenAnswer((_) async => DevicePermissionStatus.permanentlyDenied);

    await open(tester, linkContact);

    verifyNever(service.contacts);
    expect(find.byType(AlertDialog), findsOneWidget);
  });

  for (final (answer, overwrites) in [(0, false), (1, true)]) {
    testWidgets('a birth date typed by hand is ${overwrites ? '' : 'not '}replaced on answer $answer', (tester) async {
      when(() => service.link(any(), any())).thenAnswer((_) async => conflict);
      when(() => service.link(any(), any(), overwrite: true)).thenAnswer((_) async => null);
      await open(tester, linkContact);
      await tester.tap(find.text(robin.name));
      await tester.pumpAndSettle();

      verifyNever(() => service.link(any(), any(), overwrite: true));
      await tester.tap(dialogButton(answer));
      await tester.pumpAndSettle();

      verifyRan(() => service.link(person.id, robin, overwrite: true), ran: overwrites);
      await letToastEnd(tester);
    });
  }

  for (final (answer, name) in [(0, 'keeps'), (1, 'replaces'), (null, 'later asks again about')]) {
    testWidgets('a changed contact $name the typed birth date', (tester) async {
      when(() => service.sync(person.id)).thenAnswer((_) async => conflict);
      await open(tester, followLinkedContact);

      await (answer == null
          ? tester.tapAt(const Offset(2, 2))
          : tester.tap(dialogButton(answer)));
      await tester.pumpAndSettle();

      verifyRan(() => service.keepTyped(conflict), ran: answer == 0);
      verifyRan(() => service.takeContact(conflict), ran: answer == 1);
    });
  }
}
